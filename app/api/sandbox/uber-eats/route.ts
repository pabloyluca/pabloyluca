import { after } from "next/server";
import { drainUberEvents } from "@/lib/domain/uber-orders";
import { uberSource } from "@/lib/integrations/uber-sandbox";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { api, HttpError, rawBody } from "@/lib/http";

const orderEvents = new Set([
  "orders.notification",
  "orders.scheduled.notification",
  "orders.release",
  "orders.cancel",
  "orders.failure",
]);
const envelope = z.object({ event_type: z.string().min(1) });
const orderEvent = envelope.extend({
  event_id: z.uuid(),
  event_time: z.number().int().nonnegative(),
  meta: z.object({ resource_id: z.uuid(), user_id: z.uuid() }),
});

function sandboxEnabled() {
  const mode = process.env.COMMERCE_MODE;
  return mode === "sandbox" || mode === "online-sandbox";
}

// Comprueba la URL durante el alta, antes de que Uber asigne la tienda.
export function HEAD() {
  return new Response(null, {
    status: sandboxEnabled() ? 200 : 404,
    headers: { "Cache-Control": "no-store" },
  });
}

export const POST = api(async (req) => {
  if (!sandboxEnabled())
    throw new HttpError(404, "Receptor de pruebas inactivo.");
  const secret = process.env.UBER_EATS_SANDBOX_CLIENT_SECRET;
  if (!secret)
    throw new HttpError(503, "Falta configurar la firma de pruebas.");
  if (req.headers.get("x-environment") !== "sandbox")
    throw new HttpError(403, "Entorno no admitido.");
  const signature = req.headers.get("x-uber-signature") ?? "";
  if (!/^[0-9a-f]{64}$/.test(signature))
    throw new HttpError(401, "Firma inválida.");
  const bytes = await rawBody(req);
  const expected = createHmac("sha256", secret).update(bytes).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex")))
    throw new HttpError(401, "Firma inválida.");

  const storeId = process.env.UBER_EATS_SANDBOX_STORE_ID;
  if (!storeId)
    throw new HttpError(503, "Falta configurar la tienda de prueba.");

  let payload: unknown;
  try {
    payload = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new HttpError(400, "Formato inválido.");
  }
  if (orderEvents.has(envelope.parse(payload).event_type)) {
    const event = orderEvent.parse(payload);
    if (event.meta.user_id.toLowerCase() !== storeId.toLowerCase())
      throw new HttpError(403, "Tienda de pruebas desconocida.");
    const d = await db();
    await d.query(
      `insert into uber_eats_sandbox_events
        (event_id, event_type, store_id, order_id, event_time)
       values ($1, $2, $3, $4, $5) on conflict (event_id) do nothing`,
      [event.event_id, event.event_type, event.meta.user_id,
        event.meta.resource_id, event.event_time],
    );
    if (uberSource()) after(() => drainUberEvents());
  }
  return new Response(null, { status: 200 });
});
