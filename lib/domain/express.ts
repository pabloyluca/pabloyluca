import { z } from "zod";
import { webDb } from "../db";
import { gateway } from "../integrations/mp-config";
import { lock, requireState, signal } from "./common";
import { renewPaymentReservation } from "./commerce";

const methodSchema = z.enum(["apple_pay", "google_pay", "link"]);
export type StripeMethod = z.infer<typeof methodSchema>;
export type StripeAttempt = {
  id: string;
  orderId: string;
  amount: number;
  environment: "test" | "production";
  paymentId: string | null;
  created: boolean;
  method: StripeMethod;
};

// La marca «creating» sobrevive a un corte de red o reinicio del servidor.
// El llamador sólo puede iniciar el POST cuando created=true. Ante una
// respuesta incierta se concilia por el UUID del intento en metadata.
export async function beginStripeAttempt(orderToken: string, rawMethod: StripeMethod): Promise<StripeAttempt> {
  const method = methodSchema.parse(rawMethod);
  const mode = gateway();
  const environment = mode === "simulator" ? "test" : mode;
  return (await webDb()).tx(async (d) => {
    await lock(d);
    const [order] = await d.query<{ id: string; total: number }>(
      `select id,total from orders where token=$1 and payment_gateway=$2
       and channel='store' and checkout_flow='bricks' and status='pending'
       and paid_at is null and expires_at>clock_timestamp() for update`,
      [orderToken, mode],
    );
    requireState(order, "La reserva venció o ya fue procesada.");
    const [prior] = await d.query<{ id: string; paymentId: string | null; method: StripeMethod }>(
      `select id,payment_id as "paymentId",method from stripe_attempts
        where order_id=$1 and status<>'cancelled'`, [order.id],
    );
    const base = { orderId: order.id, amount: order.total, environment } as const;
    if (prior) return { ...base, ...prior, created: false };

    const [conflict] = await d.query(
      `select 1 where exists(select from mp_attempts where order_id=$1)
       or exists(select from payment_preferences where order_id=$1)`, [order.id],
    );
    requireState(!conflict, "Este pedido ya tiene un pago de Mercado Pago en curso.");
    const [flags] = await d.query<Record<StripeMethod, boolean>>(
      "select apple_pay,google_pay,link from checkout_flags where singleton and express",
    );
    requireState(flags?.[method], "Este medio de pago está desactivado.");
    await renewPaymentReservation(d, order.id);
    const [attempt] = await d.query<{ id: string }>(
      "insert into stripe_attempts(order_id,environment,method,checked_at) values($1,$2,$3,now()) returning id",
      [order.id, environment, method],
    );
    await d.query("update orders set payment_status='processing',updated_at=now() where id=$1", [order.id]);
    return { ...base, id: attempt.id, paymentId: null, method, created: true };
  });
}

export async function bindStripeIntent(attemptId: string, paymentId: string) {
  requireState(/^pi_[A-Za-z0-9_]{1,96}$/.test(paymentId), "Intent inválido.", 422);
  const [row] = await (await webDb()).query(
    `update stripe_attempts set payment_id=$2,checked_at=now(),
       status=case when status='creating' then 'processing' else status end
     where id=$1 and (payment_id=$2 or (status='creating' and payment_id is null)) returning id`,
    [attemptId, paymentId],
  );
  requireState(row, "Intent ajeno al intento de pago.");
}

// Exclusivo para respuesta definitiva del proveedor sin PaymentIntent.
// No usar al cerrar la hoja de una wallet, ante un timeout ni ante HTTP 5xx.
export async function abandonUncreatedStripeAttempt(attemptId: string) {
  await (await webDb()).tx(async (d) => {
    await lock(d);
    const [attempt] = await d.query<{ order_id: string }>(
      `update stripe_attempts set status='cancelled',checked_at=now(),error='Intent sin crear'
       where id=$1 and status='creating' and payment_id is null returning order_id`,
      [attemptId],
    );
    if (!attempt) return;
    await d.query(
      "update orders set payment_status='pending',updated_at=now() where id=$1 and status='pending' and paid_at is null",
      [attempt.order_id],
    );
    await signal(d, "public", "staff");
  });
}
