import { catalogPosEnabled } from "../mode";
import type { DB } from "../db";
import { requireState } from "./common";

export async function queueLabels(
  d: DB,
  orderId: string,
  batch: string,
  original: boolean,
) {
  requireState(
    ["sandbox", "online-sandbox"].includes(process.env.COMMERCE_MODE || ""),
    "Impresión de pruebas inactiva.",
  );
  const rows = await d.query<{
    number: number;
    display_id: string;
    source: string;
    date: string;
    name: string;
    cheese: string | null;
    removed: string[];
    note: string;
  }>(
    `select o.number,x.display_id,x.source,o.created_at as date,i.name,i.cheese,i.removed,i.note
     from orders o join uber_sandbox_orders x on x.local_id=o.id join order_items i on i.order_id=o.id
     join order_item_units u on u.item_id=i.id where o.id=$1 and x.state='accepted' and o.status<>'cancelled'
     order by i.id,u.ordinal`,
    [orderId],
  );
  requireState(rows.length, "No hay cajas imprimibles para este pedido.");
  for (const [index, row] of rows.entries()) {
    const payload = {
      channel: "UBER EATS",
      environment: "SANDBOX",
      order: row.number,
      external: row.display_id,
      date: row.date,
      box: index + 1,
      boxes: rows.length,
      product: row.name,
      vegan: row.cheese,
      removed: row.removed,
      note: row.note,
    };
    await d.query(
      `insert into sandbox_label_jobs(order_id,batch,original,box,payload) values($1,$2,$3,$4,$5::jsonb) on conflict do nothing`,
      [orderId, batch, original, index + 1, JSON.stringify(payload)],
    );
  }
}

interface LabelRow {
  channel: string;
  environment: string;
  number: number;
  external: string;
  date: string | Date;
  name: string;
  quantity: number;
  cheese: string | null;
  removed: string[];
  note: string;
}

async function enqueueOriginal(d: DB, orderId: string, rows: LabelRow[]) {
  const first = rows[0];
  if (!first) return;
  const units = rows.reduce((n, row) => n + row.quantity, 0);
  const items = rows.map(({ name, quantity, cheese, removed, note }) => ({
    name, quantity, cheese, removed, note,
  }));
  const detail = items.map(item => [
    `${item.quantity} × ${item.name}`,
    item.cheese ? "queso vegano" : "",
    item.removed.length ? "sin " + item.removed.join(", ") : "",
    item.note,
  ].filter(Boolean).join(" · ")).join("\n");
  const payload = {
    environment: first.environment, channel: first.channel, order: first.number,
    external: first.external, date: first.date, box: 1, boxes: 1, units, items,
    product: units === 1 ? first.name : `${units} pizzas`,
    vegan: units === 1 ? first.cheese : null,
    removed: units === 1 ? first.removed : [],
    note: units === 1 ? first.note : detail.length <= 160 ? detail : "Consulta el detalle por pizza en la comanda.",
  };
  await d.query(
    `insert into sandbox_label_jobs(order_id,batch,original,box,payload)
     values($1,$1,true,1,$2::text::jsonb) on conflict do nothing`,
    [orderId, JSON.stringify(payload)],
  );
}

export async function queueDirectLabels(d: DB, orderId: string) {
  const rows = await d.query<LabelRow>(
    `select case o.external_platform when 'uber' then 'UBER EATS' when 'rappi' then 'RAPPI' when 'didi' then 'DIDI FOOD'
              else case when o.channel='pos' then 'VENTA DIRECTA' else 'PEDIDO DIRECTO / WEB' end end as channel,
            case when o.payment_gateway='production' or (o.channel='pos' and $2::boolean)
                 then 'PRODUCCION' else 'SANDBOX' end as environment,
            o.number,coalesce(o.external_folio,'#'||o.number) as external,coalesce(o.paid_at,o.created_at) as date,
            i.name,i.quantity,i.cheese,i.removed,i.note
     from orders o join order_items i on i.order_id=o.id where o.id=$1 and (
       (o.paid_at is not null and ((o.channel='store' and o.checkout_flow in ('bricks','pro') and o.status='confirmed' and o.payment_status='approved')
         or (o.channel='pos' and o.payment_status='manual')))
       or (o.channel='pos' and o.external_platform is not null and o.payment_status='external_pending_settlement')) order by i.id`,
    [orderId, process.env.COMMERCE_MODE === "live" || catalogPosEnabled()]);
  await enqueueOriginal(d, orderId, rows);
}

export async function reprintOrder(d: DB, orderId: string, requestId: string, allowPos: boolean) {
  requireState(orderId !== requestId, "La reimpresión necesita su propia referencia.");
  const eligible = await d.query(
    `select j.box from sandbox_label_jobs j join orders o on o.id=j.order_id
     where o.id=$1 and o.status<>'cancelled' and j.original and j.state<>'cancelled'
       and ((o.channel='uber' and o.payment_gateway='uber-sandbox')
         or (o.channel='store' and o.paid_at is not null and o.payment_status in ('approved','partial_refund'))
         or (o.channel='pos' and $2::boolean and ((o.paid_at is not null and o.payment_status='manual')
           or (o.external_platform is not null and o.payment_status='external_pending_settlement'))))`, [orderId, allowPos]);
  requireState(eligible.length, "El pedido no tiene una etiqueta disponible para reimpresión.");
  const inserted = await d.query(
    `insert into sandbox_label_jobs(order_id,batch,original,box,payload)
     select order_id,$2,false,box,payload from sandbox_label_jobs
     where order_id=$1 and original and state<>'cancelled' on conflict do nothing returning id`,
    [orderId, requestId]);
  return inserted.length > 0;
}
