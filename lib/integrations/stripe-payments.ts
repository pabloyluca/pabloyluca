import "server-only";
import Stripe from "stripe";
import { z } from "zod";
import { webDb } from "../db";
import { HttpError } from "../errors";
import { applyPayment } from "../domain/commerce";
import { requireState } from "../domain/common";
import { beginStripeAttempt, bindStripeIntent, abandonUncreatedStripeAttempt, type StripeMethod } from "../domain/express";
import { clientFor, stripeConfig, capabilities, type StripeConfig } from "./stripe-config";
import { verifiedMethod, stripeSnapshot } from "./stripe-protocol";

type Attempt = { id: string; payment_id: string | null; method: StripeMethod; order_id: string; expired: boolean };
type Result = { status: "approved" | "pending" | "action" | "failed" | "review"; clientSecret?: string };
const select = `select a.id,a.order_id,a.payment_id,a.method,o.expires_at<=now() expired
  from stripe_attempts a join orders o on o.id=a.order_id where a.environment=$1`;
const env = (cfg: StripeConfig) => cfg.live ? "production" : "test";

async function markPending(id: string) {
  await (await webDb()).query(
    "update stripe_attempts set checked_at=now(),error='Conciliación pendiente' where id=$1 and status not in ('cancelled','refunded','charged_back')",
    [id]);
}
export async function syncIntent(client: Stripe, cfg: StripeConfig, id: string, expected?: string): Promise<Result | null> {
  requireState(/^pi_[a-zA-Z0-9_]{1,96}$/.test(id), "Identificador inválido.", 400);
  const updatedAt = new Date().toISOString();
  let pi = await client.paymentIntents.retrieve(id, { expand: ["latest_charge.balance_transaction"] });
  requireState(pi.id === id && pi.livemode === cfg.live, "Entorno de pago incorrecto.", 422);
  const ref = pi.metadata.pl_attempt;
  if (!expected && !ref) return null; // Pago de otra integración de la cuenta.
  requireState(z.uuid().safeParse(ref).success && (!expected || ref === expected), "Intent desconocido.", 422);
  const d = await webDb();
  const [a] = await d.query<Attempt>(select + " and a.id=$2", [env(cfg), ref]);
  requireState(a && pi.metadata.pl_order === a.order_id && pi.metadata.pl_method === a.method &&
    (!a.payment_id || a.payment_id === pi.id), "El cobro no corresponde a este pedido.", 422);
  try {
    // Un rechazo todavía puede confirmarse. Antes de permitir otro medio,
    // cancelar en Stripe y comprobar el estado final con una nueva lectura.
    if (pi.status === "requires_payment_method" || (a.expired &&
        (pi.status === "requires_action" || pi.status === "requires_confirmation"))) {
      await client.paymentIntents.cancel(pi.id, {}, { idempotencyKey: "pl.cancel." + a.id });
      pi = await client.paymentIntents.retrieve(id, { expand: ["latest_charge.balance_transaction"] });
      requireState(pi.id === id && pi.metadata.pl_attempt === a.id && pi.metadata.pl_order === a.order_id,
        "Cancelación sin verificar.", 422);
    }
    const charge = typeof pi.latest_charge === "object" ? pi.latest_charge : null;
    const dispute = charge?.disputed ? (await client.disputes.list({ charge: charge.id, limit: 1 })).data[0] : undefined;
    const event = stripeSnapshot(pi, a.method, cfg.live, updatedAt, dispute);
    const result = await applyPayment(event);
    // Un evento duplicado puede corresponder a una aprobación anterior a una disputa.
    // Confirmar que el pedido sigue liquidado por este mismo Intent.
    const [current] = await d.query<{ status: string; settled: boolean }>(
      `update stripe_attempts a set checked_at=now(),error=null from orders o
       where a.id=$1 and o.id=a.order_id
       returning a.status, (a.payment_id=$2 and o.settled_payment_id=$2 and o.paid_at is not null
         and o.payment_status in ('approved','partial_refund') and o.status not in ('cancelled','review')) settled`,
      [ref, id]);
    if (result.status === "review" || current?.status === "disputed") return { status: "review" };
    if (event.status === "approved" && !result.stale && current?.status === "approved" && current.settled)
      return { status: "approved" };
    if (current && ["refunded","charged_back","cancelled"].includes(current.status)) return { status: "failed" };
    if (pi.status === "requires_action" && pi.client_secret && !a.expired && !result.stale && current?.status === "processing")
      return { status: "action", clientSecret: pi.client_secret };
    return { status: "pending" };
  } catch (error) { await markPending(ref); throw error; }
}
async function recover(client: Stripe, cfg: StripeConfig, a: Attempt) {
  let payment = a.payment_id;
  if (!payment) {
    // La búsqueda de Stripe es eventualmente consistente. Cero hallazgos
    // nunca es prueba de ausencia, tampoco autoriza un segundo cargo.
    const page = await client.paymentIntents.search({query: "metadata['pl_attempt']:'" + a.id + "'", limit: 2});
    if (page.data.length !== 1 || page.has_more) {
      await markPending(a.id);
      return { status: "pending" as const };
    }
    payment = page.data[0].id;
  }
  return syncIntent(client,cfg,payment,a.id);
}

export async function lookupIntent(token: string): Promise<Result> {
  const cfg = stripeConfig();
  const [a] = await (await webDb()).query<Attempt>(select +
    " and o.token=$2 and a.status<>'cancelled'", [env(cfg), token]);
  if (!a) return { status: "failed" };
  return (await recover(clientFor(cfg),cfg,a)) || { status: "pending" };
}

export async function submitWallet(token: string, method: StripeMethod, confirmation: string, origin: string): Promise<Result> {
  const cfg = stripeConfig(true);
  requireState(origin === cfg.origin, "Origen de pago incorrecto.", 403);
  const ready = await capabilities(cfg);
  requireState(ready.methods.includes(method), "Wallet no disponible.", 409);
  const client = clientFor(cfg);
  const preview = await client.confirmationTokens.retrieve(confirmation);
  requireState(preview.id === confirmation && verifiedMethod(preview,cfg.live) === method,
    "El método no coincide.",422);
  const attempt = await beginStripeAttempt(token,method);
  if (!attempt.created) return lookupIntent(token);
  let paymentId: string;
  try {
    const pi = await client.paymentIntents.create({
      amount: attempt.amount, currency: "mxn", confirmation_token: confirmation,
      confirm: true, use_stripe_sdk: true,
      allowed_payment_method_types: method === "link" ? ["link","card"] : ["card"],
      return_url: cfg.origin + "/seguimiento/" + token,
      metadata: { pl_order: attempt.orderId, pl_attempt: attempt.id, pl_method: method },
    }, { idempotencyKey: "pl.express." + attempt.id });
    paymentId = pi.id;
  } catch (error) {
    if (error instanceof Stripe.errors.StripeError && error.payment_intent?.id) {
      paymentId = error.payment_intent.id;
    } else if (error instanceof Stripe.errors.StripeInvalidRequestError &&
        error.statusCode === 400 && !error.payment_intent && !(error.raw as { payment_intent?: unknown })?.payment_intent) {
      await abandonUncreatedStripeAttempt(attempt.id);
      return { status:"failed" };
    } else {
      await markPending(attempt.id);
      return { status:"pending" };
    }
  }
  // Desde aquí el navegador no debe presentar una nueva opción de cobro.
  try {
    await bindStripeIntent(attempt.id,paymentId);
    return (await syncIntent(client,cfg,paymentId,attempt.id)) || {status:"pending"};
  } catch { await markPending(attempt.id); return {status:"pending"}; }
}

export async function reconcileStripe() {
  const d = await webDb();
  const attempts = await d.query<Attempt>(select + `
    and a.status <> 'cancelled'
    and (a.status in ('creating','processing','pending','rejected','disputed') or a.error is not null
      or (a.status='approved' and exists(select from payments p where p.id=a.payment_id and p.credited_at is null)))
    and (a.checked_at is null or a.checked_at<now()-interval '30 seconds')
    order by a.checked_at nulls first limit 10`, [process.env.COMMERCE_MODE === "live" || process.env.COMMERCE_MODE === "catalog-cms" ? "production" : "test"]);
  if (!attempts.length) return { checked: 0, pending: 0 };
  const cfg = stripeConfig(), client = clientFor(cfg);
  let pending = 0;
  for (const a of attempts) {
    try {
      const result = await recover(client,cfg,a);
      if (result?.status === "pending" || result?.status === "action") pending++;
    } catch { await markPending(a.id); pending++; }
  }
  return { checked: attempts.length, pending };
}

export function paymentFromEvent(event: Stripe.Event) {
  if (!/^(payment_intent\.|charge\.|refund\.)/.test(event.type)) return null;
  const resource = event.data.object as { id?: string; payment_intent?: string | null };
  const id = event.type.startsWith("payment_intent.") ? resource.id : resource.payment_intent;
  if (!id) return null;
  if (!/^pi_[a-zA-Z0-9_]{1,96}$/.test(id)) throw new HttpError(400,"Evento inválido.");
  return id;
}
