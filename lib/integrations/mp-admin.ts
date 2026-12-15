import "server-only";
import { z } from "zod";
import { db } from "../db";
import { lock, requireState } from "../domain/common";
import { applyPayment } from "../domain/commerce";
import {
  configuration,
  gateway,
  paymentSettings,
  simulator,
} from "./mp-config";
import { providerRequest, recordPayment } from "./mercadopago";
import { retrievePayment } from "./mp-protocol";

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const settingsInput = z
  .object({
    enabled: z.boolean(),
    credit: z.boolean(),
    debit: z.boolean(),
    opens: hhmm,
    closes: hhmm,
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  })
  .strict();
export async function saveMethods(raw: unknown, actor: string) {
  const v = settingsInput.parse(raw);
  requireState(
    !v.enabled || v.credit || v.debit,
    "Selecciona un medio de pago.",
  );
  if (v.enabled && !simulator()) configuration(true);
  await (
    await db()
  ).tx(async (tx) => {
    await lock(tx);
    await tx.query(
      "update mp_settings set enabled=$1,credit=$2,debit=$3,opens=$4,closes=$5,weekdays=$6::int[] where singleton",
      [
        v.enabled,
        v.credit,
        v.debit,
        v.opens,
        v.closes,
        "{" + v.weekdays.join(",") + "}",
      ],
    );
    await tx.query(
      "insert into audit_logs(actor,action,entity) values($1,'mp.settings',$2)",
      [actor, JSON.stringify(v)],
    );
  });
}
export async function paymentDashboard() {
  const d = await db();
  let ready = true;
  try {
    if (!simulator()) configuration(true);
  } catch {
    ready = false;
  }
  const rows =
    await d.query(`select p.id,o.number,o.id as reference,o.subtotal+o.fee as gross,o.channel,o.discount,o.fee as shipping,p.amount,p.fee,p.taxes,p.net,p.refunded,p.method,
    coalesce(p.provider_created_at,p.updated_at) as date,p.credited_at as credited,
    case when p.status='approved' and p.refunded>0 then case when p.refunded=p.amount then 'refunded' else 'partial_refund' end else p.status end as status
    from payments p join orders o on o.id=p.order_id where o.payment_gateway<>'manual' and p.provider is distinct from 'stripe' order by p.updated_at desc limit 300`);
  return {
    settings: await paymentSettings(d),
    environment: simulator()
      ? "Simulador local"
      : process.env.MP_ENVIRONMENT === "production"
        ? "Producción"
        : "Pruebas",
    ready,
    rows,
    events: await d.query(
      "select received_at as date,result from mp_webhook_audit order by id desc limit 20",
    ),
    issues: await d.query(
      "select o.number,a.error from mp_attempts a join orders o on o.id=a.order_id where a.error is not null order by a.created_at desc limit 20",
    ),
    refunds: await d.query(
      "select id,payment_id,actor,amount,reason,state,created_at as date from mp_refunds order by created_at desc limit 300",
    ),
  };
}
export async function refreshTransaction(paymentId: string) {
  const d = await db();
  const [row] = await d.query<{ order_id: string; payment_gateway: string }>(
    "select order_id,payment_gateway from payments p join orders o on o.id=p.order_id where p.id=$1 and p.provider is distinct from 'stripe'",
    [paymentId],
  );
  requireState(
    row &&
      (row.payment_gateway === gateway() || row.payment_gateway === "legacy"),
    "Pago ajeno al entorno.",
  );
  if (simulator()) return;
  const event = await retrievePayment(paymentId, configuration());
  requireState(
    event.orderId === row.order_id,
    "Referencia del pago incorrecta.",
  );
  await recordPayment(event);
}
export const refundInput = z
  .object({
    id: z.uuid(),
    paymentId: z.string().max(100),
    amount: z.number().int().positive().max(100000000),
    reason: z.string().trim().min(3).max(300),
    confirmed: z.literal(true),
  })
  .strict();
export async function refundPayment(raw: unknown, actor: string) {
  const v = refundInput.parse(raw),
    d = await db();
  const local = simulator();
  requireState(!v.paymentId.startsWith("pi_"), "Gestiona el reembolso en Stripe y concilia el pago.");
  if (!local) configuration(true);
  // Consultar el recurso antes de calcular el saldo permite incorporar reembolsos externos.
  if (!local) {
    const current = await retrievePayment(v.paymentId, configuration());
    await recordPayment(current);
  }
  const intent = await d.tx(async (tx) => {
    await lock(tx);
    const [p] = await tx.query<{
      amount: number;
      refunded: number;
      order_id: string;
      status: string;
      payment_gateway: string;
      currency: string;
    }>(
      "select p.*,o.payment_gateway from payments p join orders o on o.id=p.order_id where p.id=$1 and p.provider is distinct from 'stripe' for update",
      [v.paymentId],
    );
    requireState(
      p &&
        (local
          ? p.payment_gateway === "simulator" &&
            v.paymentId.startsWith("sandbox-")
          : p.payment_gateway === gateway() || p.payment_gateway === "legacy"),
      "Transacción ajena al entorno.",
    );
    const [existing] = await tx.query<{
      payment_id: string;
      amount: number;
      state: string;
      reason: string;
      target_refunded: number;
      provider_id: string | null;
      created_at: string;
    }>("select * from mp_refunds where id=$1", [v.id]);
    if (existing) {
      requireState(
        existing.payment_id === v.paymentId &&
          existing.amount === v.amount &&
          existing.reason === v.reason,
        "La solicitud ya pertenece a otro reembolso.",
      );
      if (existing.state === "pending" && !existing.provider_id && !local)
        requireState(
          Date.now() - new Date(existing.created_at).getTime() < 24 * 3600000,
          "Solicitud antigua sin resultado. Concilia el movimiento en Mercado Pago antes de continuar.",
        );
      return {
        p,
        target: existing.target_refunded,
        send: existing.state === "pending",
        state: existing.state,
        providerId: existing.provider_id,
      };
    }
    requireState(
      p.status === "approved" && p.currency === "MXN",
      "El estado del pago impide reembolsarlo.",
    );
    const [prior] = await tx.query<{ unresolved: boolean; target: number }>(
      `select coalesce(bool_or(state='pending'),false) unresolved,
      coalesce(max(target_refunded) filter(where state='accepted'),0)::int target from mp_refunds where payment_id=$1`,
      [v.paymentId],
    );
    requireState(
      !prior.unresolved && prior.target <= p.refunded,
      "Hay un reembolso por conciliar. Revisa su resultado.",
    );
    const target = p.refunded + v.amount;
    requireState(
      target <= p.amount,
      "El importe supera el saldo reembolsable.",
    );
    await tx.query(
      "insert into mp_refunds(id,payment_id,actor,amount,reason,target_refunded) values($1,$2,$3,$4,$5,$6)",
      [v.id, v.paymentId, actor, v.amount, v.reason, target],
    );
    return { p, target, send: true, state: "pending", providerId: null };
  });
  if (!intent.send) return { state: intent.state };
  let providerId = "sim-" + v.id;
  if (local) {
    await applyPayment({
      eventId: "refund/" + v.id,
      orderId: intent.p.order_id,
      paymentId: v.paymentId,
      amount: intent.p.amount,
      currency: "MXN",
      refunded: intent.target,
      status: intent.target === intent.p.amount ? "refunded" : "approved",
      updatedAt: new Date().toISOString(),
    });
  } else {
    const path = "/v1/payments/" + v.paymentId + "/refunds";
    const response = intent.providerId
      ? await providerRequest(
          path + "/" + encodeURIComponent(intent.providerId),
        )
      : await providerRequest(
          path,
          {
            method: "POST",
            headers: { "X-Idempotency-Key": v.id },
            body: JSON.stringify({ amount: v.amount / 100 }),
          },
          true,
        );
    if (!response.ok) {
      if ([400, 422].includes(response.status))
        await d.query(
          "update mp_refunds set state='failed',updated_at=now() where id=$1 and state='pending'",
          [v.id],
        );
      throw new Error("Reembolso pendiente de revisión");
    }
    const r = await response.json();
    requireState(
      String(r.payment_id) === v.paymentId &&
        r.id &&
        Math.round(r.amount * 100) === v.amount,
      "Respuesta de reembolso pendiente de revisión.",
    );
    providerId = String(r.id);
    if (r.status && r.status !== "approved") {
      const state = ["rejected", "cancelled"].includes(r.status)
        ? "failed"
        : "pending";
      await d.query(
        "update mp_refunds set state=$2,provider_id=$3,updated_at=now() where id=$1 and state='pending'",
        [v.id, state, providerId],
      );
      return { state };
    }
  }
  await d.query(
    "update mp_refunds set state='accepted',provider_id=$2,updated_at=now() where id=$1",
    [v.id, providerId],
  );
  if (!local)
    await recordPayment(await retrievePayment(v.paymentId, configuration()));
  return { state: "accepted" };
}
