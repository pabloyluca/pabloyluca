import { drainUberEvents,syncUberReady } from "@/lib/domain/uber-orders";
import { createHash, timingSafeEqual } from "node:crypto";
import { api, json, HttpError } from "@/lib/http";
import { expireReservations, queueDailySummary } from "@/lib/domain";
import { deliverNotifications } from "@/lib/integrations/notifications";
import { db } from "@/lib/db";
import { reconcileAttempt } from "@/lib/integrations/mercadopago";
import { gateway, simulator } from "@/lib/integrations/mp-config";
import { signal } from "@/lib/local-events";
export const GET = api(async (req) => {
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
  await drainUberEvents();
  await syncUberReady();
  const expired = await expireReservations();
  let reconciled = 0;
  if (!simulator()) {
    const candidates = await (
      await db()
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
          await db()
        ).query(
          "update mp_attempts set error='Conciliación pendiente' where order_id=$1",
          [c.order_id],
        );
      }
    }
  }
  await queueDailySummary();
  if (expired) signal("public", "staff");
  return json({ expired, reconciled, ...(await deliverNotifications()) });
});
