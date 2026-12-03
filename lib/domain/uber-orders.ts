import { signal as localSignal } from "../local-events";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db, type DB } from "../db";
import {
  acceptUber,
  markUberReady,
  fetchUberOrder,
  uberOrder,
  uberSource,
  type UberOrder,
} from "../integrations/uber-sandbox";
import {
  consumeReservations,
  expire,
  quote,
  writeOrderItems,
} from "./commerce";
import { DomainError, lock, requireState, signal } from "./common";
import { queueLabels } from "./label-jobs";

type Event = {
  event_id: string;
  event_type: string;
  order_id: string;
  store_id: string;
};
type RecordRow = { local_id: string | null; state: string; ready_at: string };
const existing = async (d: DB, id: string) =>
  (
    await d.query<RecordRow>(
      "select local_id,state,ready_at from uber_sandbox_orders where external_id=$1",
      [id],
    )
  )[0];

function mapItems(order: UberOrder) {
  return order.cart.items.map((item) => {
    const removed: string[] = [];
    let cheese: "vegan" | undefined;
    requireState(
      z.uuid().safeParse(item.id).success,
      "Producto externo sin equivalencia: " + item.title,
    );
    for (const group of item.selected_modifier_groups ?? []) {
      for (const option of group.selected_items ?? []) {
        requireState(
          !option.selected_modifier_groups?.length && option.quantity === 1,
          "Modificador compuesto o cantidad sin equivalencia.",
        );
        if (group.id === "cheese" && option.id === "vegan" && !cheese)
          cheese = "vegan";
        else if (group.id === "remove" && option.id.startsWith("remove:"))
          removed.push(option.id.slice(7));
        else
          throw new DomainError(
            "Modificador sin equivalencia: " + option.title,
          );
      }
      for (const option of group.removed_items ?? []) {
        requireState(
          group.id === "ingredients" &&
            option.id.startsWith("ingredient:") &&
            !option.selected_modifier_groups?.length,
          "Ingrediente sin equivalencia.",
        );
        removed.push(option.id.slice(11));
      }
    }
    return {
      productId: item.id,
      quantity: item.quantity,
      removed,
      cheese,
      note: item.special_instructions ?? "",
    };
  });
}
async function reserve(d: DB, order: UberOrder, source: "fixture" | "api") {
  await lock(d);
  const row = await existing(d, order.id);
  if (row) return row;
  requireState(
    order.current_state === "CREATED",
    "El pedido ya no admite aceptación.",
  );
  const items = mapItems(order);
  await expire(d);
  const mode = order.type === "PICK_UP" ? "pickup" : "delivery";
  const q = await quote(d, { items, mode }, null, "marketplace");
  const [channel] = await d.query<{ product_prices: Record<string, number> }>(
    "select product_prices from sales_channels where id='uber'",
  );
  const prices = q.lines.map(({ x, p, supplement }, i) => {
    const expected = channel?.product_prices[p.id];
    requireState(
      Number.isSafeInteger(expected) && expected + supplement > 0,
      "Falta el precio del canal.",
    );
    requireState(
      order.cart.items[i].price.total_price.amount ===
        (expected + supplement) * x.quantity,
      "El precio de Uber no coincide con el canal.",
    );
    return expected + supplement;
  });
  const total = prices.reduce(
    (sum, price, i) => sum + price * items[i].quantity,
    0,
  );
  const [local] = await d.query<{ id: string }>(
    `insert into orders(token,request_key,request_hash,status,mode,customer_name,phone,email,address,postcode,
    delivery_references,notes,subtotal,fee,discount,total,channel,payment_gateway,payment_status,expires_at)
    values($1,$2,$3,'pending',$4,'Uber Eats · SANDBOX','','','','','','',$5,0,0,$5,'uber','uber-sandbox','external_sandbox',now()+interval '11 minutes') returning id`,
    [
      randomBytes(32).toString("base64url"),
      "uber-sandbox-" + order.id,
      order.id,
      mode,
      total,
    ],
  );
  await writeOrderItems(d, local.id, q, prices);
  const ready =
    order.estimated_ready_for_pickup_at ||
    new Date(Date.now() + q.s.ovenMinutes * 60000).toISOString();
  const [saved] = await d.query<RecordRow>(
    `insert into uber_sandbox_orders(external_id,store_id,local_id,display_id,source,state,ready_at)
    values($1,$2,$3,$4,$5,'reserved',$6) returning local_id,state,ready_at`,
    [order.id, order.store.id, local.id, order.display_id, source, ready],
  );
  return saved;
}
async function cancel(d: DB, event: Event, source: string) {
  await lock(d);
  const [row] = await d.query<RecordRow>(
    `insert into uber_sandbox_orders(external_id,store_id,source,state)
    values($1,$2,$3,'cancelled') on conflict(external_id) do update set state='cancelled',ready_sync=null returning local_id`,
    [event.order_id, event.store_id, source],
  );
  if (row.local_id) {
    await d.query(
      "update orders set status='cancelled',updated_at=now() where id=$1",
      [row.local_id],
    );
    await d.query(
      "update inventory_reservations set status='released' where order_id=$1 and status='held'",
      [row.local_id],
    );
    await d.query(
      "update order_item_units u set status='ready',finished_at=now() from order_items i where i.order_id=$1 and i.id=u.item_id and u.status='baking'",
      [row.local_id],
    );
    await d.query(
      "update sandbox_label_jobs set state='cancelled' where order_id=$1 and state in ('queued','leased')",
      [row.local_id],
    );
    await signal(d, "kitchen", "staff", "public");
  }
}
export async function processUberEvent(event: Event) {
  const source = uberSource();
  if (!source) return;
  if (
    event.store_id.toLowerCase() !==
    process.env.UBER_EATS_SANDBOX_STORE_ID?.toLowerCase()
  )
    throw Error("Tienda de pruebas desconocida.");
  const store = await db();
  if (event.event_type === "orders.cancel")
    return store.tx((d) => cancel(d, event, source));
  if (!["orders.notification", "orders.release"].includes(event.event_type))
    return;
  const prior = await existing(store, event.order_id);
  if (prior && prior.state !== "reserved") return;
  const order = uberOrder.parse(await fetchUberOrder(event.order_id));
  if (order.id !== event.order_id || order.store.id !== event.store_id)
    throw Error("El proveedor devolvió otra orden o tienda.");
  if (["CANCELED", "DENIED"].includes(order.current_state))
    return store.tx((d) => cancel(d, event, source));
  let record: RecordRow;
  try {
    record = await store.tx((d) => reserve(d, order, source));
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    await store.query(
      `insert into uber_sandbox_orders(external_id,store_id,display_id,source,state,issue)
      values($1,$2,$3,$4,'review',$5) on conflict do nothing`,
      [order.id, order.store.id, order.display_id, source, error.message],
    );
    return;
  }
  if (record.state !== "reserved" || !record.local_id) return;
  const localId = record.local_id;
  // Serialize competing deliveries around acceptance. On an ambiguous API response a retry reads current_state.
  await store.tx(async (d) => {
    await lock(d);
    const live = await existing(d, order.id);
    if (live?.state !== "reserved") return;
    const [local] = await d.query<{ active: boolean }>(
      "select status='pending' and expires_at>now() as active from orders where id=$1",
      [localId],
    );
    if (!local.active) {
      await d.query(
        "update uber_sandbox_orders set state='review',issue='Reserva vencida al confirmar con Uber' where external_id=$1",
        [order.id],
      );
      await expire(d);
      return;
    }
    if (order.current_state === "CREATED")
      await acceptUber(order.id, new Date(record.ready_at).toISOString());
    else
      requireState(
        order.current_state === "ACCEPTED",
        "Estado remoto inesperado.",
      );
    await consumeReservations(d, localId, "Uber Eats sandbox");
    await d.query(
      "update orders set status='confirmed',updated_at=now() where id=$1",
      [localId],
    );
    await d.query(
      "update uber_sandbox_orders set state='accepted',accepted_at=now() where external_id=$1",
      [order.id],
    );
    await queueLabels(d, localId, localId, true);
    await signal(d, "staff", "kitchen", "public");
  });
}
export async function drainUberEvents(limit = 12) {
  if (!uberSource()) return;
  const store = await db();
  const events = await store.query<Event>(
    `select event_id,event_type,order_id,store_id from uber_eats_sandbox_events
    where processed_at is null and store_id=$1 and available_at<=now() order by received_at limit $2`,
    [process.env.UBER_EATS_SANDBOX_STORE_ID, limit],
  );
  for (const event of events) {
    try {
      await processUberEvent(event);
      localSignal("kitchen", "staff", "public");
      await store.query(
        "update uber_eats_sandbox_events set processed_at=now(),last_error=null where event_id=$1",
        [event.event_id],
      );
    } catch (err) {
      const message =
        err instanceof z.ZodError
          ? "Formato de la orden no admitido"
          : err instanceof Error
            ? err.message.slice(0, 220)
            : "Fallo de integracion";
      await store.query(
        "update uber_eats_sandbox_events set last_error=$2,available_at=now()+interval '15 seconds' where event_id=$1",
        [event.event_id, message],
      );
    }
  }
}

export async function syncUberReady() {
  const source = uberSource();
  if (!source) return;
  const store = await db();
  const pending = await store.query<{ external_id: string }>(
    `select external_id from uber_sandbox_orders
    where store_id=$1 and source=$2 and state='accepted' and ready_sync='pendiente'
      and (sync_retry_at is null or sync_retry_at<=now()) order by accepted_at limit 10`,
    [process.env.UBER_EATS_SANDBOX_STORE_ID, source],
  );
  for (const row of pending) {
    await store.tx(async (d) => {
      const [job] = await d.query(
        `select external_id from uber_sandbox_orders where external_id=$1 and state='accepted'
        and ready_sync='pendiente' and (sync_retry_at is null or sync_retry_at<=now()) for update skip locked`,
        [row.external_id],
      );
      if (!job) return;
      try {
        const state = await markUberReady(row.external_id);
        await d.query(
          "update uber_sandbox_orders set ready_sync=$2,issue=null,sync_retry_at=null where external_id=$1",
          [row.external_id, state],
        );
        await signal(d, "kitchen", "staff");
      } catch (error) {
        const issue =
          error instanceof Error
            ? error.message.slice(0, 180)
            : "Error de sincronización";
        await d.query(
          "update uber_sandbox_orders set issue=$2,sync_retry_at=now()+interval '30 seconds' where external_id=$1",
          [row.external_id, issue],
        );
      }
    });
    localSignal("kitchen", "staff");
  }
}
