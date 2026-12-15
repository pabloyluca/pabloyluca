import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { webDb } from "../db";
import { HttpError } from "../errors";
import { expireReservations } from "../domain/commerce";
import { reconcileAttempt } from "./mercadopago";
import { gateway, simulator } from "./mp-config";
import { reconcileStripe } from "./stripe-payments";

export function authorizeCron(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new HttpError(503, "Trabajador sin configurar.");
  const hash = (x: string) => createHash("sha256").update(x).digest();
  if (
    !timingSafeEqual(
      hash(req.headers.get("authorization") || ""),
      hash("Bearer " + secret),
    )
  )
    throw new HttpError(401, "Acceso denegado.");
}

export async function paymentJobs() {
  const expired = await expireReservations();
  let reconciled = 0;
  if (!simulator()) {
    const candidates = await (
      await webDb()
    ).query<{ order_id: string }>(
      `select a.order_id from mp_attempts a join orders o on o.id=a.order_id
      where o.payment_gateway=$1 and ((a.payment_id is null and a.created_at>now()-interval '7 days') or o.payment_status in ('pending','processing','disputed') or
      exists(select 1 from payments p where p.id=a.payment_id and p.credited_at is null and p.status='approved'))
      order by a.checked_at nulls first limit 20`,
      [gateway()],
    );
    for (const c of candidates) {
      try {
        await reconcileAttempt(c.order_id, true);
        reconciled++;
      } catch {
        await (
          await webDb()
        ).query(
          "update mp_attempts set error='Conciliación pendiente' where order_id=$1",
          [c.order_id],
        );
      }
    }
  }
  const stripe = await reconcileStripe();
  return { expired, reconciled, stripe };
}
