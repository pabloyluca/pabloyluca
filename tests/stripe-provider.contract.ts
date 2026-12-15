import { after, before, mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { db } from "../lib/db";
import { checkout, kitchenData, mutate, tracking } from "../lib/domain";
import { checkAccount, clientFor, publicMethods, stripeAccess, stripeConfig, stripeRelease } from "../lib/integrations/stripe-config";
import { lookupIntent, paymentFromEvent, submitWallet, syncIntent } from "../lib/integrations/stripe-payments";
import { verifyWebhook } from "../lib/integrations/stripe-protocol";

// Valores efímeros exclusivamente para el contrato. Ninguna solicitud sale del proceso de test.
const id = () => randomUUID().replaceAll("-", "");
const now = () => Math.floor(Date.now() / 1000);
Object.assign(process.env, {
  COMMERCE_MODE: "sandbox", PABLO_DATA_DIR: "memory://", MP_CHECKOUT_FLOW: "bricks",
  ENABLE_REAL_PAYMENTS: "false", ENABLE_STRIPE_LIVE: "false", APP_URL: "https://pizzeria.test",
  STRIPE_TEST_PUBLIC_KEY: "pk_test_" + id(), STRIPE_TEST_SECRET_KEY: "rk_test_" + id(),
  STRIPE_TEST_WEBHOOK_SECRET: "whsec_" + id(), STRIPE_TEST_ACCOUNT_ID: "acct_" + id(),
});
delete process.env.MP_ENVIRONMENT;
delete process.env.DATABASE_URL;
const cfg = stripeConfig(true);
const client = clientFor(cfg);
const flags = { express: true, brick: true, apple_pay: true, google_pay: true, link: true };
const account = {
  id: cfg.account, country: "MX", default_currency: "mxn", charges_enabled: true,
  payouts_enabled: true, capabilities: { card_payments: "active" },
};
const domain = {
  domain_name: cfg.domain, enabled: true, livemode: false, apple_pay: { status: "active" },
  google_pay: { status: "active" }, link: { status: "active" },
};
const method = (name: string) => name === "link"
  ? { type: "link" } : { type: "card", card: { wallet: { type: name } } };
const order = () => checkout({
  name: "Prueba local", phone: "9985550101", mode: "pickup",
  items: [{ productId: "00000000-0000-4000-8001-000000000002", quantity: 1, removed: [], note: "" }],
}, randomUUID());

// El SDK real serializa la petición, deserializa la respuesta y valida las firmas.
// Sólo se reemplaza el transporte Node, antes de invocar la primera operación del proveedor.
const creates: { params: URLSearchParams; key: string | null }[] = [];
const cancels: (string | null)[] = [];
let nextStatus = "processing";
let disputeStatus = "needs_response";
let loseResponse = false;
let indexed = true;
const buildIntent = (p: URLSearchParams) => {
  const pi = "pi_" + id(), amount = Number(p.get("amount"));
  const metadata = {
    pl_order: p.get("metadata[pl_order]"), pl_attempt: p.get("metadata[pl_attempt]"),
    pl_method: p.get("metadata[pl_method]")!,
  };
  return {
    id: pi, created: now(), status: nextStatus, currency: "mxn", livemode: false,
    amount, amount_received: amount, metadata,
    latest_charge: {
      id: "ch_" + id(), payment_intent: pi, livemode: false, captured: true, paid: true, currency: "mxn",
      payment_method_details: method(metadata.pl_method), amount_captured: amount, amount_refunded: 0,
      disputed: false, balance_transaction: null as null | {
        amount: number; net: number; fee: number; currency: string; status: string; available_on: number;
      },
    },
  };
};
const intents = new Map<string, ReturnType<typeof buildIntent>>();
const transport = Stripe.createFetchHttpClient(async (input, options) => {
  const { host, pathname, searchParams } = new URL(String(input));
  assert.equal(host, "api.stripe.com");
  const path = pathname.slice("/v1/".length);
  const [, pi] = path.split("/");
  const key = new Headers(options?.headers).get("idempotency-key");
  if (options?.method === "POST") {
    if (path === "payment_intents") {
      const params = new URLSearchParams(String(options.body));
      creates.push({ params, key });
      const intent = buildIntent(params);
      intents.set(intent.id, intent);
      if (loseResponse) {
        loseResponse = false;
        return Response.json({ error: { type: "api_error", message: "Respuesta interrumpida" } }, {
          status: 503, headers: { "Stripe-Should-Retry": "false" },
        });
      }
      return Response.json(intent);
    }
    if (path === "payment_intents/" + pi + "/cancel") {
      cancels.push(key);
      const intent = intents.get(pi)!;
      intent.status = "canceled";
      return Response.json(intent);
    }
  } else if (options?.method === "GET") {
    if (path === "account") return Response.json(account);
    if (path === "payment_method_domains") {
      assert.equal(searchParams.get("domain_name"), cfg.domain);
      return Response.json({ data: [domain] });
    }
    if (path.startsWith("confirmation_tokens/")) {
      return Response.json({
        id: pi, livemode: false, expires_at: now() + 60,
        payment_method_preview: method(pi.slice("ctoken_".length)),
      });
    }
    if (path === "payment_intents/search") {
      const data = [...intents.values()].filter(item =>
        searchParams.get("query") === "metadata['pl_attempt']:'" + item.metadata.pl_attempt + "'",
      );
      assert.equal(data.length, 1);
      return Response.json({ data: indexed ? data : [], has_more: false });
    }
    if (path.startsWith("payment_intents/")) {
      assert.ok([...searchParams.values()].includes("latest_charge.balance_transaction"));
      return Response.json(intents.get(pi));
    }
    if (path === "disputes") {
      const charge = searchParams.get("charge");
      const intent = [...intents.values()].find(item => item.latest_charge.id === charge)!;
      return Response.json({ data: [{
        id: "dp_local", charge, livemode: false, status: disputeStatus, amount: intent.amount,
      }] });
    }
  }
  assert.fail("Solicitud Stripe inesperada en el transporte local: " + pathname);
});

before(async () => {
  mock.method(Object.getPrototypeOf(Stripe.createNodeHttpClient()), "makeRequest", transport.makeRequest.bind(transport));
  await mutate("settings.save", { open: true, pickup: true, directEnabled: true, limitDough: true }, "OWNER");
  await (await db()).query("update checkout_flags set express=true, apple_pay=true, google_pay=true, link=true");
});
after(async () => {
  mock.restoreAll();
  await (await db()).close();
});

test("Stripe SDK · cuenta MX, dominio, ambiente y métodos efectivos", async () => {
  domain.link.status = "inactive";
  assert.deepEqual((await checkAccount(cfg)).methods, ["apple_pay", "google_pay"]);
  domain.link.status = "active";
  domain.livemode = true;
  assert.deepEqual((await checkAccount(cfg)).methods, []);
  domain.livemode = false;
  domain.domain_name = "otro.test";
  assert.equal((await checkAccount(cfg)).verified, false);
  domain.domain_name = cfg.domain;
  account.payouts_enabled = false;
  assert.equal((await checkAccount(cfg)).connected, false);
  account.payouts_enabled = true;
  assert.equal((await publicMethods(flags, "https://otro.test")).stripe, null);
  assert.equal((await publicMethods({ ...flags, express: false }, cfg.origin)).stripe, null);
  assert.deepEqual(await publicMethods({ ...flags, link: false }, cfg.origin), {
    brick: true, stripe: { publicKey: cfg.publicKey, apple_pay: true, google_pay: true, link: false },
  });
});

test("el piloto caduca, comprueba el usuario y sólo habilita Apple Pay", async () => {
  const staffId = randomUUID();
  const user = async () => ({ role: "OWNER" as const, id: staffId });
  const future = new Date(Date.now()+60000).toISOString().split(".")[0]+"Z";
  const setting = "pilot:"+staffId+":";
  try {
    for (const expiry of ["", "invalid", "2000-01-01T00:00:00Z", "2100-02-31T00:00:00Z"]) {
      process.env.ENABLE_STRIPE_LIVE = setting + expiry;
      assert.equal(stripeRelease().mode, "off");
      assert.throws(() => stripeConfig(true));
      assert.equal(stripeConfig().live, false); // Las notificaciones siguen habilitadas.
    }
    process.env.ENABLE_STRIPE_LIVE = setting + future;
    assert.equal((await publicMethods(flags,cfg.origin)).stripe, null);
    assert.equal(await stripeAccess(async () => { throw Error(); }), false);
    assert.equal(await stripeAccess(async () => ({ role:"KITCHEN", id:staffId })), false);
    assert.equal(await stripeAccess(async () => ({ role:"ADMIN", id:randomUUID() })), false);
    assert.equal(await stripeAccess(async () => ({ role:"ADMIN", id:staffId })), true);
    assert.equal(await stripeAccess(user,"google_pay"), false);
    assert.equal(await stripeAccess(user,"link"), false);
    assert.deepEqual(await publicMethods(flags,cfg.origin,user), {
      brick:true, stripe:{ publicKey:cfg.publicKey, apple_pay:true, google_pay:false, link:false },
    });
    assert.equal((await publicMethods({...flags,apple_pay:false},cfg.origin,user)).stripe,null);
  } finally { process.env.ENABLE_STRIPE_LIVE = "false"; }
});

test("rechaza TEST en producción, LIVE en Preview y mezclas de claves", () => {
  const saved = { ...process.env };
  try {
    process.env.VERCEL_ENV = "production";
    assert.throws(() => stripeConfig());
    process.env.VERCEL_ENV = "preview";
    process.env.STRIPE_TEST_PUBLIC_KEY = "pk_live_" + id();
    assert.throws(() => stripeConfig());
    Object.assign(process.env, {
      COMMERCE_MODE:"catalog-cms", STRIPE_LIVE_ACCOUNT_ID:"acct_"+id(),
      STRIPE_LIVE_PUBLIC_KEY:"pk_live_"+id(), STRIPE_LIVE_SECRET_KEY:"rk_live_"+id(),
      STRIPE_LIVE_WEBHOOK_SECRET:"whsec_"+id(), ENABLE_REAL_PAYMENTS:"true",
    });
    assert.throws(() => stripeConfig());
    process.env.VERCEL_ENV = "production";
    assert.throws(() => stripeConfig(true));
    assert.equal(stripeConfig().live, true);
    process.env.ENABLE_STRIPE_LIVE = "pilot:"+randomUUID()+":2099-11-10T12:00:00Z";
    assert.equal(stripeConfig(true).domain,"www.pabloyluca.com");
    process.env.STRIPE_LIVE_SECRET_KEY = "rk_test_"+id();
    assert.throws(() => stripeConfig());
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env,saved);
  }
});

function signed(payload: string, timestamp = now()) {
  return client.webhooks.generateTestHeaderString({ payload, timestamp, secret: cfg.signing });
}
function decode(payload: string, header: string) {
  return verifyWebhook(client, Buffer.from(payload), header, cfg.signing, false);
}
const message = (pi: string, type = "payment_intent.succeeded", live = false) => JSON.stringify({
  id: "evt_" + id(), object: "event", livemode: live, type,
  data: { object: type.startsWith("payment_intent.") ? { id: pi } : { payment_intent: pi } },
});

test("Stripe SDK · firma, cuerpo original, antigüedad y ambiente del webhook", () => {
  const body = message("pi_local");
  const header = signed(body);
  assert.equal(paymentFromEvent(decode(body, header)), "pi_local");
  assert.throws(() => decode(body + " ", header), /Firma/);
  assert.throws(() => decode(body, "t=0,v1=0"), /Firma/);
  assert.throws(() => decode(body, signed(body, now() - 360)), /Firma/);
  assert.throws(() => decode(body, signed(body, now() + 360)), /Firma/);
  const live = message("pi_local", "payment_intent.succeeded", true);
  assert.throws(() => decode(live, signed(live)), /Firma/);
});

async function notification(body: string) {
  const pi = paymentFromEvent(decode(body, signed(body)));
  assert.ok(pi);
  return syncIntent(client, cfg, pi);
}
const totals = async (orderId: string) => (await (await db()).query(
  `select (select count(*)::int from finance_sales where order_id=$1) sales,
    (select count(*)::int from inventory_movements where order_id=$1) movements,
    (select count(*)::int from sandbox_label_jobs where order_id=$1 and original) labels`,
  [orderId],
))[0];

test("Stripe SDK y PGlite · doble envío, confirmación externa, comisión diferida y devolución", async () => {
  const o = await order();
  await assert.rejects(submitWallet(o.token, "link", "ctoken_apple_pay", cfg.origin), /coincide/);
  await assert.rejects(submitWallet(o.token, "apple_pay", "ctoken_apple_pay", "https://otro.test"), /Origen/);
  const submit = () => submitWallet(o.token, "apple_pay", "ctoken_apple_pay", cfg.origin);
  const prior = creates.length;
  await Promise.all([submit(), submit()]);
  assert.equal(creates.length, prior + 1);
  const { params, key } = creates[prior];
  assert.equal(key, "pl.express." + params.get("metadata[pl_attempt]"));
  assert.equal(Number(params.get("amount")), o.total);
  assert.equal(params.get("currency"), "mxn");
  assert.equal(params.get("confirm"), "true");
  assert.equal(params.get("metadata[pl_order]"), o.id);
  const pi = [...intents.values()].find(i => i.metadata.pl_order === o.id)!;
  const success = message(pi.id);
  // El tipo de evento anuncia éxito, pero el recurso autenticado aún está en proceso.
  assert.equal((await notification(success))?.status, "pending");
  assert.deepEqual(await totals(o.id), { sales: 0, movements: 0, labels: 0 });
  pi.status = "succeeded";
  const paid = message(pi.id);
  await Promise.all([notification(paid), notification(paid)]);
  const effects = await totals(o.id);
  assert.equal(effects.sales, 1);
  assert.equal(effects.labels, 1);
  assert.ok(Number(effects.movements) > 0);
  assert.equal((await kitchenData()).orders.find(row => row.id === o.id)?.units.length, 1);
  const read = async () => (await (await db()).query(
    "select provider,method,fee,net,refunded from payments where id=$1", [pi.id],
  ))[0];
  const base = { provider: "stripe", method: "apple_pay", refunded: 0 };
  assert.deepEqual(await read(), { ...base, fee: null, net: null });
  const charge = pi.latest_charge;
  const fees = { fee: 800, net: o.total - 800 };
  charge.balance_transaction = { ...fees, amount: o.total, currency: "mxn", status: "available", available_on: now() };
  assert.equal((await notification(message(pi.id, "charge.updated")))?.status, "approved");
  assert.deepEqual(await read(), { ...base, ...fees });
  charge.amount_refunded = 700;
  await notification(message(pi.id, "refund.updated"));
  assert.equal((await read()).refunded, 700);
  charge.amount_refunded = o.total;
  await notification(message(pi.id, "charge.refunded"));
  await notification(paid);
  assert.deepEqual(await read(), { ...base, ...fees, refunded: o.total });
  assert.equal((await tracking(o.token))?.paymentStatus, "refunded");
  assert.deepEqual(await totals(o.id), effects);
  assert.equal((await kitchenData()).orders.some(row => row.id === o.id), false);
});

test("Stripe SDK y PGlite · disputa y contracargo asociados al cargo original", async () => {
  const o = await order();
  nextStatus = "succeeded";
  assert.equal((await submitWallet(o.token, "google_pay", "ctoken_google_pay", cfg.origin)).status, "approved");
  const pi = [...intents.values()].find(i => i.metadata.pl_order === o.id)!;
  const effects = await totals(o.id);
  pi.latest_charge.disputed = true;
  assert.equal((await notification(message(pi.id, "charge.dispute.created")))?.status, "review");
  assert.equal((await tracking(o.token))?.paymentStatus, "disputed");
  // Una lectura retrasada repite exactamente el recurso inicial ya contabilizado.
  pi.latest_charge.disputed = false;
  assert.equal((await notification(message(pi.id)))?.status, "review");
  assert.equal((await tracking(o.token))?.paymentStatus, "disputed");
  pi.latest_charge.disputed = true;
  disputeStatus = "lost";
  await notification(message(pi.id, "charge.dispute.closed"));
  assert.equal((await tracking(o.token))?.paymentStatus, "charged_back");
  assert.deepEqual(await totals(o.id), effects);
});

test("Stripe SDK y PGlite · reintento firmado tras lecturas fuera de orden, sin doble venta", async () => {
  const d = await db(), o = await order();
  nextStatus = "processing";
  assert.equal((await submitWallet(o.token, "apple_pay", "ctoken_apple_pay", cfg.origin)).status, "pending");
  const pi = [...intents.values()].find(i => i.metadata.pl_order === o.id)!;
  const paid = message(pi.id);
  pi.status = "succeeded";
  // Adelantar la lectura guardada reproduce el desfase sin temporizadores ni red.
  await d.query("update payments set updated_at=now()+interval '1 minute' where id=$1", [pi.id]);
  await assert.rejects(notification(paid), { status: 503 });
  assert.deepEqual(await totals(o.id), { sales: 0, movements: 0, labels: 0 });
  assert.equal((await tracking(o.token))?.paymentStatus, "processing");
  await d.query("update payments set updated_at=now()-interval '1 minute' where id=$1", [pi.id]);
  assert.equal((await notification(paid))?.status, "approved");
  const effects = await totals(o.id);
  assert.equal(effects.sales, 1);
  assert.equal(effects.labels, 1);
  assert.ok(Number(effects.movements) > 0);
  assert.equal((await notification(paid))?.status, "approved");
  assert.deepEqual(await totals(o.id), effects);
});

test("Stripe SDK y PGlite · rechazo y cancelación confirmada liberan la alternativa de tarjeta", async () => {
  const o = await order();
  nextStatus = "requires_payment_method";
  assert.equal((await submitWallet(o.token, "link", "ctoken_link", cfg.origin)).status, "failed");
  assert.deepEqual(cancels, ["pl.cancel." + creates.at(-1)!.params.get("metadata[pl_attempt]")]);
  assert.equal((await lookupIntent(o.token)).status, "failed");
  assert.equal((await tracking(o.token))?.paymentStatus, "pending");
  await (await db()).query("insert into mp_attempts(order_id) values($1)", [o.id]);
  assert.deepEqual(await totals(o.id), { sales: 0, movements: 0, labels: 0 });
});

test("Stripe SDK y PGlite · respuesta perdida y búsqueda aún vacía preservan el cobro único", async () => {
  const o = await order();
  const prior = creates.length;
  nextStatus = "succeeded";
  loseResponse = true;
  indexed = false;
  const submit = () => submitWallet(o.token, "link", "ctoken_link", cfg.origin);
  assert.equal((await submit()).status, "pending");
  assert.equal((await submit()).status, "pending");
  assert.equal(creates.length, prior + 1);
  assert.deepEqual(await totals(o.id), { sales: 0, movements: 0, labels: 0 });
  const d = await db();
  await assert.rejects(d.query("insert into mp_attempts(order_id) values($1)", [o.id]), /express en curso/);
  indexed = true;
  assert.equal((await lookupIntent(o.token)).status, "approved");
  const pi = [...intents.values()].find(i => i.metadata.pl_order === o.id)!;
  assert.deepEqual(await d.query("select payment_id from stripe_attempts where order_id=$1", [o.id]), [
    { payment_id: pi.id },
  ]);
  await notification(message(pi.id));
  const effects = await totals(o.id);
  assert.equal(effects.sales, 1);
  assert.equal(effects.labels, 1);
  assert.equal(creates.length, prior + 1);
});
