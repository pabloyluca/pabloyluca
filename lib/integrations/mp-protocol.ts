import { z } from "zod";
import { createHash } from "node:crypto";
import { HttpError } from "../errors";
import type { PaymentUpdate } from "../contracts";
import { validateSignature, SignatureError } from "./signature";
export const endpoint = "https://api.mercadopago.com";
function cents(v: unknown) {
  if (
    (typeof v !== "number" && typeof v !== "string") ||
    !/^\d+(?:\.\d{1,2})?$/.test(String(v))
  )
    throw new HttpError(422, "Importe inválido.");
  const [whole, fraction = ""] = String(v).split(".");
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(result))
    throw new HttpError(422, "Importe inválido.");
  return result;
}
export async function readVerifiedPayment(
  req: Request,
  cfg: { secret: string; collector: string; token: string; prod: boolean },
  request: typeof fetch = fetch,
): Promise<PaymentUpdate | null> {
  const url = new URL(req.url),
    id = url.searchParams.get("data.id");
  if (!id || !/^\d{1,30}$/.test(id) || url.searchParams.getAll("data.id").length !== 1)
    throw new SignatureError("recurso");
  validateSignature({
    header: req.headers.get("x-signature"),
    requestId: req.headers.get("x-request-id"),
    dataId: id,
    secret: cfg.secret,
  });
  if (
    url.searchParams.get("type") &&
    url.searchParams.get("type") !== "payment"
  )
    return null;
  return retrievePayment(id, cfg, request);
}
export async function retrievePayment(
  id: string,
  cfg: { collector: string; token: string; prod: boolean },
  request: typeof fetch = fetch,
) {
  if (!/^\d{1,30}$/.test(id)) throw new HttpError(422, "ID de pago inválido.");
  const response = await request(endpoint + "/v1/payments/" + id, {
    headers: { Authorization: "Bearer " + cfg.token },
    cache: "no-store",
    signal: AbortSignal.timeout(9000),
  });
  if (!response.ok) throw new HttpError(503, "No se pudo consultar el pago.");
  return paymentSnapshot(await response.json(), id, cfg);
}
const providerAmount = z.union([z.number(), z.string()]);
const providerId = z.union([z.number().int(), z.string()]);
const snapshotSchema = z.object({
  id: providerId,
  collector_id: providerId,
  live_mode: z.boolean(),
  external_reference: z.string(),
  status: z.string(),
  currency_id: z.string(),
  date_last_updated: z.string(),
  transaction_amount: providerAmount,
  transaction_amount_refunded: providerAmount.nullish(),
  payment_method_id: z.string().nullish(),
  date_created: z.string().nullish(),
  money_release_status: z.string().nullish(),
  money_release_date: z.string().nullish(),
  transaction_details: z
    .object({ net_received_amount: providerAmount.nullish() })
    .nullish(),
  fee_details: z
    .array(z.object({ fee_payer: z.string(), amount: providerAmount }))
    .nullish(),
  charges_details: z
    .array(
      z.object({
        type: z.string(),
        accounts: z.object({ from: z.string().nullish() }).nullish(),
        amounts: z.object({ original: providerAmount }),
      }),
    )
    .nullish(),
  three_ds_info: z
    .object({
      external_resource_url: z.string().nullish(),
      creq: z.string().nullish(),
    })
    .nullish(),
});
export function paymentSnapshot(
  raw: unknown,
  id: string,
  cfg: { collector: string; prod: boolean },
): PaymentUpdate {
  const result = snapshotSchema.safeParse(raw);
  if (!result.success) throw new HttpError(422, "Recurso de pago incompleto.");
  const p = result.data;
  if (
    String(p.id) !== id ||
    String(p.collector_id) !== cfg.collector ||
    p.live_mode !== cfg.prod
  )
    throw new HttpError(422, "Pago ajeno al comercio o entorno.");
  if (!/^[0-9a-f-]{36}$/i.test(p.external_reference || ""))
    throw new HttpError(422, "Referencia no válida.");
  const map: Record<string, PaymentUpdate["status"]> = {
    approved: "approved",
    authorized: "processing",
    in_process: "processing",
    pending: "pending",
    in_mediation: "disputed",
    rejected: "rejected",
    cancelled: "cancelled",
    refunded: "refunded",
    charged_back: "charged_back",
  };
  const status = map[p.status];
  if (!status) throw new HttpError(422, "Estado de pago desconocido.");
  const updatedAt = new Date(p.date_last_updated).toISOString(),
    refunded = ["refunded", "charged_back"].includes(status)
      ? cents(p.transaction_amount)
      : cents(p.transaction_amount_refunded ?? 0);
  const snapshot = {
    paymentId: id,
    orderId: p.external_reference,
    status,
    amount: cents(p.transaction_amount),
    currency: p.currency_id,
    refunded,
    updatedAt,
    environment: cfg.prod ? ("production" as const) : ("test" as const),
    method: p.payment_method_id ?? undefined,
    challenge:
      ["processing", "pending"].includes(status) &&
      typeof p.three_ds_info?.external_resource_url === "string" &&
      p.three_ds_info.external_resource_url.startsWith("https://") &&
      typeof p.three_ds_info.creq === "string"
        ? {
            externalResourceURL: p.three_ds_info.external_resource_url,
            creq: p.three_ds_info.creq,
          }
        : undefined,
    net:
      p.transaction_details?.net_received_amount == null
        ? undefined
        : Math.sign(Number(p.transaction_details.net_received_amount)) *
          cents(
            String(p.transaction_details.net_received_amount).replace(/^-/, ""),
          ),
    taxes: Array.isArray(p.charges_details)
      ? p.charges_details
          .filter((c) => c.type === "tax" && c.accounts?.from === "collector")
          .reduce((n, c) => n + cents(c.amounts.original), 0)
      : undefined,
    creditedAt:
      p.money_release_status === "released" && p.money_release_date
        ? new Date(p.money_release_date).toISOString()
        : undefined,
    providerCreatedAt: p.date_created
      ? new Date(p.date_created).toISOString()
      : undefined,
    fee: Array.isArray(p.fee_details)
      ? p.fee_details
          .filter((f) => f.fee_payer === "collector")
          .reduce((sum, f) => sum + cents(f.amount), 0)
      : Array.isArray(p.charges_details)
        ? p.charges_details
            .filter((c) => c.type === "fee" && c.accounts?.from === "collector")
            .reduce((n, c) => n + cents(c.amounts.original), 0)
        : undefined,
  };
  const { challenge, ...ledger } = snapshot;
  const revision = createHash("sha256")
    .update(JSON.stringify(ledger))
    .digest("hex")
    .slice(0, 24);
  return { ...snapshot, eventId: ["mp", id, updatedAt, revision].join("/") };
}
