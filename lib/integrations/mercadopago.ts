import "server-only";
import { z } from "zod";
import { webDb as db } from "../db";
import { getOrderForPayment } from "../domain/commerce";
import { lock, requireState } from "../domain/common";
import { applyPayment, renewPaymentReservation } from "../domain/commerce";
import { HttpError } from "../errors";
import {
  configuration,
  gateway,
  paymentSettings,
  simulator,
  webCheckoutFlow,
} from "./mp-config";
import {
  endpoint,
  paymentSnapshot,
  readVerifiedPayment,
  retrievePayment,
} from "./mp-protocol";

export function checkPaymentSetup(channel: "store" | "whatsapp") {
  if (!simulator()) configuration(true, channel !== "store" || webCheckoutFlow() === "bricks");
}
export async function verifiedPayment(req: Request) {
  return readVerifiedPayment(req, configuration());
}
export { applyPayment as recordPayment };

// El panel mexicano también emite APP_USR para un vendedor de prueba.
// Antes de cualquier escritura con ese formato se comprueba su identidad oficial.
let verifiedSeller:
  | { token: string; collector: string; prod: boolean; until: number }
  | undefined;
async function sellerIdentity(cfg: ReturnType<typeof configuration>) {
  const r = await fetch(endpoint + "/users/me", {
    headers: { Authorization: "Bearer " + cfg.token },
    signal: AbortSignal.timeout(9000),
    cache: "no-store",
  });
  const data = r.ok ? await r.json() : null;
  const id = String(data?.id ?? "");
  return {
    httpStatus: r.status,
    id: /^\d{1,22}$/.test(id) ? id : null,
    mexican: data ? data.site_id === "MLM" : null,
    testUser: Array.isArray(data?.tags) ? data.tags.includes("test_user") : null,
  };
}
// Exclusivo del chequeo autenticado de administración. Devuelve metadatos, nunca las claves.
export async function paymentConnectionIdentity() {
  const cfg = configuration();
  const prefix = cfg.prod ? "MP_PROD_" : "MP_TEST_";
  const family = (key: string) => key.startsWith("TEST-") ? "TEST" : key.startsWith("APP_USR-") ? "APP_USR" : "otra";
  const seller = await sellerIdentity(cfg);
  return {
    environment: cfg.prod ? "production" : "test",
    publicKeyFamily: family(cfg.publicKey),
    accessTokenFamily: family(cfg.token),
    tokenTrimmed: process.env[prefix + "ACCESS_TOKEN"] !== cfg.token,
    publicKeyTrimmed: (process.env[prefix + "PUBLIC_KEY"] ?? "") !== cfg.publicKey,
    seller,
    collectorMatches: seller.id === null ? null : seller.id === cfg.collector,
  };
}
async function verifySellerEnvironment(cfg: ReturnType<typeof configuration>) {
  if (!cfg.prod && cfg.token.startsWith("TEST-")) return;
  if (
    verifiedSeller?.token === cfg.token &&
    verifiedSeller.collector === cfg.collector &&
    verifiedSeller.prod === cfg.prod &&
    verifiedSeller.until > Date.now()
  )
    return;
  const seller = await sellerIdentity(cfg);
  if (seller.httpStatus !== 200)
    throw new HttpError(503, "No se pudo verificar la cuenta vendedora.");
  requireState(
    seller.id === cfg.collector && seller.mexican && seller.testUser === !cfg.prod,
    "La cuenta vendedora debe coincidir con el comercio mexicano y el entorno configurados.",
    503,
  );
  verifiedSeller = {
    token: cfg.token,
    collector: cfg.collector,
    prod: cfg.prod,
    until: Date.now() + 300000,
  };
}
export async function providerRequest(
  path: string,
  init: RequestInit = {},
  write = false,
) {
  const cfg = configuration(write);
  await verifySellerEnvironment(cfg);
  return fetch(endpoint + path, {
    ...init,
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: "Bearer " + cfg.token,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
}
// Se entrega una única URL confirmada en PostgreSQL aunque dos pestañas paguen a la vez.
export async function createPaymentPreference(orderId: string) {
  const order = await getOrderForPayment(orderId);
  requireState(order, "Pedido desconocido.", 404);
  const tracking = "/seguimiento/" + order.token;
  if (order.status !== "pending") return tracking;
  if (order.flow !== "pro" || simulator()) return "/pago/" + order.token;
  const cfg = configuration(true);
  const d = await db();
  const methods = await d.tx(async (tx) => {
    await lock(tx);
    await renewPaymentReservation(tx, order.id);
    return paymentSettings(tx);
  });
  return d.tx(async (tx) => {
    const [state] = await tx.query<{
      payable: boolean;
      payment_status: string;
      environment: string;
      payment_id: string | null;
    }>(
      `select o.status='pending' and o.expires_at>clock_timestamp() as payable, o.payment_status, o.payment_gateway as environment,
        (select payment_id from mp_attempts where order_id=o.id) as payment_id
       from orders o where o.id=$1 for update`,
      [order.id],
    );
    requireState(
      state.environment === gateway(),
      "Pedido ajeno al entorno.",
      409,
    );
    if (
      !state.payable ||
      (state.payment_id &&
        !["rejected", "cancelled"].includes(state.payment_status))
    )
      return tracking;
    const [saved] = await tx.query<{ checkout_url: string }>(
      "select checkout_url from payment_preferences where order_id=$1",
      [order.id],
    );
    if (saved) return saved.checkout_url;
    const back = cfg.origin + tracking;
    const excluded = ["ticket", "atm", "bank_transfer", "prepaid_card"];
    if (!methods.credit) excluded.push("credit_card");
    if (!methods.debit) excluded.push("debit_card");
    const response = await providerRequest(
      "/checkout/preferences",
      {
        method: "POST",
        headers: { "X-Idempotency-Key": order.id },
        body: JSON.stringify({
          external_reference: order.id,
          items: [
            {
              id: order.id,
              title: "Pablo & Luca · Pedido #" + order.number,
              quantity: 1,
              currency_id: "MXN",
              unit_price: order.total / 100,
            },
          ],
          payment_methods: {
            installments: 1,
            excluded_payment_types: excluded.map((id) => ({ id })),
          },
          back_urls: { success: back, pending: back, failure: back },
          auto_return: "approved",
          notification_url:
            cfg.origin + "/api/webhooks/mercadopago?source_news=webhooks",
          expires: true,
          expiration_date_from: new Date().toISOString(),
          expiration_date_to: new Date(order.expiresAt).toISOString(),
        }),
      },
      true,
    );
    if (!response.ok)
      throw new HttpError(
        502,
        "Mercado Pago no pudo abrir el checkout. Reintenta con el mismo carrito.",
      );
    const preference = await response.json();
    const url = cfg.prod
      ? preference.init_point
      : preference.sandbox_init_point;
    requireState(
      typeof preference.id === "string" &&
        typeof url === "string" &&
        /^https:\/\/(?:[a-z0-9-]+\.)*mercadopago\.com(?:\.mx)?\//i.test(url),
      "Enlace de pago inválido.",
      502,
    );
    await tx.query(
      "insert into payment_preferences(order_id,provider_id,checkout_url) values($1,$2,$3)",
      [order.id, preference.id, url],
    );
    await tx.query("insert into mp_attempts(order_id) values($1)", [order.id]);
    return url;
  });
}

export async function accountMethods() {
  const response = await providerRequest("/v1/payment_methods");
  requireState(response.ok, "No se pudo verificar el medio de pago.", 503);
  return z
    .array(
      z.object({
        id: z.string(),
        payment_type_id: z.string(),
        status: z.string(),
      }),
    )
    .parse(await response.json());
}
export const cardForm = z.object({
  token: z.string().min(12).max(256),
  payment_method_id: z.string().regex(/^[a-zA-Z0-9_-]{1,60}$/),
  issuer_id: z.union([z.number().int(), z.string().regex(/^\d+$/)]).nullish(),
  installments: z.literal(1),
  payer: z.object({
    email: z.email().max(254),
    identification: z
      .object({
        type: z.string().max(20),
        number: z.string().max(30),
      })
      .optional(),
  }),
});
interface Attempt {
  order_id: string;
  payment_id: string | null;
  flow: string;
  error: string | null;
}
async function releaseUncreatedPayment(orderId: string) {
  await (await db()).tx(async tx => {
    await lock(tx);
    const changed = await tx.query(
      `update orders set status='cancelled',payment_status='not_created',updated_at=now()
       where id=$1 and paid_at is null and checkout_flow='bricks'
         and status in ('pending','cancelled') and payment_status<>'not_created'
         and not exists(select 1 from payments where order_id=$1 and provider is distinct from 'stripe')
       returning id`, [orderId]);
    if (changed.length)
      await tx.query("update inventory_reservations set status='released' where order_id=$1 and status='held'", [orderId]);
  });
}
export async function reconcileAttempt(orderId: string, force = false) {
  const d = await db();
  const [attempt] = await d.query<Attempt>(
    `update mp_attempts a set checked_at=now()
    from orders o where a.order_id=o.id and o.payment_gateway=$2 and o.id=$1
    and ($3 or checked_at is null or checked_at < now()-interval '10 seconds') returning a.order_id,a.payment_id,a.error,o.checkout_flow as flow`,
    [orderId, gateway(), force],
  );
  if (!attempt) return;
  let id = attempt.payment_id;
  if (!id || attempt.flow === "pro") {
    const r = await providerRequest(
      "/v1/payments/search?external_reference=" + encodeURIComponent(orderId),
    );
    if (!r.ok) throw new HttpError(503, "Conciliación pendiente.");
    const { results } = await r.json();
    if (attempt.flow === "bricks" && !id && Array.isArray(results) && !results.length &&
        /^Mercado Pago HTTP (400|401|403|422)\b/.test(attempt.error ?? "")) {
      await releaseUncreatedPayment(orderId);
    }
    for (const item of results || []) {
      const event = await retrievePayment(String(item.id), configuration());
      requireState(
        event.orderId === orderId,
        "Referencia de conciliación incorrecta.",
      );
      await applyPayment(event);
    }
    return;
  }
  const event = await retrievePayment(id, configuration());
  requireState(
    event.orderId === orderId,
    "Referencia de conciliación incorrecta.",
  );
  await applyPayment(event);
}
export async function submitCard(token: string, raw: unknown) {
  const form = cardForm.parse(raw);
  const cfg = configuration(true, true);
  const d = await db();
  const [order] = await d.query<{
    id: string;
    total: number;
    number: number;
    email: string;
    payment_gateway: string;
    expires_at: Date;
  }>(
    "select id,number,total,email,payment_gateway,expires_at from orders where token=$1 and checkout_flow='bricks'",
    [token],
  );
  requireState(
    order && order.payment_gateway === gateway(),
    "Pedido desconocido.",
    404,
  );
  const methods = await accountMethods();
  const acquired = await d.tx(async (tx) => {
    await lock(tx);
    if (
      (
        await tx.query("select 1 from mp_attempts where order_id=$1", [
          order.id,
        ])
      ).length
    )
      return false;
    requireState(
      !(
        await tx.query("select 1 from payment_preferences where order_id=$1", [
          order.id,
        ])
      ).length,
      "Este pedido ya tiene otro pago en curso.",
    );
    const [active] = await tx.query(
      "select 1 from stripe_attempts where order_id=$1 and status<>'cancelled'", [order.id],
    );
    requireState(!active, "Este pedido ya tiene un pago express en curso.");
    const [enabled] = await tx.query("select 1 from checkout_flags where singleton and brick");
    requireState(enabled, "El pago con tarjeta está desactivado.");
    const settings = await paymentSettings(tx);
    requireState(
      methods.some(m => m.id === form.payment_method_id && m.status === "active" && (
        (m.payment_type_id === "credit_card" && settings.credit) ||
        (m.payment_type_id === "debit_card" && settings.debit)
      )),
      "Este medio de pago está desactivado.",
      422,
    );
    await renewPaymentReservation(tx, order.id);
    await tx.query(
      "insert into mp_attempts(order_id,checked_at) values($1,now())",
      [order.id],
    );
    await tx.query(
      "update orders set payment_status='processing' where id=$1",
      [order.id],
    );
    return true;
  });
  if (!acquired) {
    await reconcileAttempt(order.id);
    return;
  }
  // La reserva del intento se confirma antes del POST. Un reinicio solo permite consultar el recurso.
  let failure = "Revisar respuesta del proveedor";
  try {
    const response = await providerRequest(
      "/v1/payments",
      {
        method: "POST",
        headers: { "X-Idempotency-Key": order.id },
        body: JSON.stringify({
          transaction_amount: order.total / 100,
          external_reference: order.id,
          description: "Pablo & Luca · Pedido #" + order.number,
          token: form.token,
          payment_method_id: form.payment_method_id,
          issuer_id: form.issuer_id || undefined,
          installments: 1,
          payer: {
            email: form.payer.email,
            identification: form.payer.identification?.number
              ? form.payer.identification
              : undefined,
          },
          three_d_secure_mode: "optional",
          ...(cfg.prod ? { notification_url: cfg.origin + "/api/webhooks/mercadopago?source_news=webhooks" } : {}),
        }),
      },
      true,
    );
    if (!response.ok) {
      const details = await response.json().catch(() => null);
      const code = String(details?.cause?.[0]?.code ?? "");
      failure = "Mercado Pago HTTP " + response.status + (/^[a-zA-Z0-9_-]{1,48}$/.test(code) ? " (" + code + ")" : "");
      const commonErrors = ["Unauthorized use of live credentials", "Invalid access token", "Invalid users involved", "Payer.email must be a valid email"];
      const publicReason = commonErrors.find(reason =>
        [details?.message, details?.cause?.[0]?.description].some(value =>
          typeof value === "string" && value.toLowerCase().includes(reason.toLowerCase())));
      if (publicReason) failure += " · " + publicReason;
      const requestId = response.headers.get("x-request-id");
      if (requestId && z.uuid().safeParse(requestId).success)
        failure += " · solicitud " + requestId;
      // Sólo una validación definitiva del proveedor permite liberar el intento sin pago.
      if ([400, 401, 403, 422].includes(response.status)) {
        await releaseUncreatedPayment(order.id);
      }
      throw new HttpError(502, "No se pudo completar el pago.");
    }
    const resource = await response.json();
    const id = String(resource.id);
    const event = paymentSnapshot(resource, id, cfg);
    requireState(
      event.orderId === order.id && /^\d+$/.test(id),
      "Referencia del proveedor incorrecta.",
    );
    await applyPayment(event);
  } catch {
    await d.query(
      "update mp_attempts set error=$2 where order_id=$1",
      [order.id, failure],
    );
    // La pantalla de seguimiento recupera pagos aunque se pierda la respuesta HTTP.
  }
}
