import { createHash } from "node:crypto";
import type Stripe from "stripe";
import type { PaymentUpdate } from "../contracts";
import type { StripeMethod } from "../domain/express";
import { requireState } from "../domain/common";
import { HttpError } from "../errors";

export function verifiedMethod(token: Stripe.ConfirmationToken, live: boolean): StripeMethod {
  const data = token.payment_method_preview;
  const method = data?.type === "link" ? "link" : data?.type === "card" && data.card?.wallet?.type;
  requireState(token.livemode === live && !token.payment_intent && !token.setup_intent &&
    !token.setup_future_usage && (!token.expires_at || token.expires_at * 1000 > Date.now()) &&
    (method === "apple_pay" || method === "google_pay" || method === "link"),
    "El medio de pago no está disponible.", 422);
  return method as StripeMethod;
}
export function verifyWebhook(client: Stripe, bytes: Buffer, signature: string | null, secret: string, live: boolean) {
  try {
    const event = client.webhooks.constructEvent(bytes, signature || "", secret, 300);
    const timestamp = Number(signature?.match(/(?:^|,)t=(\d+)/)?.[1]);
    if (!Number.isSafeInteger(timestamp) || Math.abs(Date.now()/1000 - timestamp) > 300 ||
        event.livemode !== live || event.account || !/^evt_[A-Za-z0-9_]{1,120}$/.test(event.id)) throw Error();
    return event;
  } catch {
    throw new HttpError(401, "Firma o entorno de Stripe inválido.");
  }
}
export function stripeSnapshot(pi: Stripe.PaymentIntent, method: StripeMethod, live: boolean,
    updatedAt: string, dispute?: Stripe.Dispute): PaymentUpdate {
  const charge = typeof pi.latest_charge === "object" ? pi.latest_charge : null;
  const balance = charge && typeof charge.balance_transaction === "object" ? charge.balance_transaction : null;
  requireState(pi.livemode === live && pi.metadata.pl_method === method &&
    pi.metadata.pl_order && pi.metadata.pl_attempt, "Intent ajeno al pedido o entorno.", 422);
  let status: PaymentUpdate["status"] = "processing";
  if (pi.status === "canceled") status = "cancelled";
  if (pi.status === "requires_payment_method") status = "rejected";
  if (pi.status === "succeeded") {
    const details = charge?.payment_method_details;
    const actual = details?.type === "link" ? "link" : details?.card?.wallet?.type;
    requireState(charge && charge.paid && charge.captured && charge.payment_intent === pi.id &&
      charge.livemode === live && charge.currency === pi.currency && charge.amount_captured === pi.amount_received &&
      pi.amount_received === pi.amount && actual === method, "El cargo requiere conciliación.", 422);
    status = charge.amount_refunded === pi.amount ? "refunded" : "approved";
    if (charge.disputed) {
      requireState(dispute && dispute.charge === charge.id && dispute.livemode === live, "Disputa pendiente.", 503);
      if (dispute.status === "lost" && dispute.amount === pi.amount) status = "charged_back";
      else if (!["won","warning_closed"].includes(dispute.status)) status = "disputed";
    }
  }
  const settled = balance && balance.currency === "mxn" && balance.amount === pi.amount ? balance : null;
  const snapshot = {
    orderId: pi.metadata.pl_order, attemptId: pi.metadata.pl_attempt, paymentId: pi.id, method,
    status, amount: pi.amount, currency: pi.currency.toUpperCase(),
    refunded: status === "charged_back" ? pi.amount : charge?.amount_refunded,
    fee: settled?.fee, net: settled?.net,
    providerCreatedAt: new Date(pi.created * 1000).toISOString(),
    creditedAt: settled?.status === "available" ? new Date(settled.available_on * 1000).toISOString() : undefined,
    environment: live ? "production" as const : "test" as const,
  };
  const hash = createHash("sha256").update(JSON.stringify([snapshot,dispute?.id,dispute?.status])).digest("hex");
  return { ...snapshot, provider: "stripe", updatedAt, eventId: "stripe/" + hash };
}
