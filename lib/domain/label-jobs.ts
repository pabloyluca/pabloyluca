import type { DB } from "../db";
import { catalogPosEnabled } from "../mode";
import { requireState } from "./common";

export interface LabelRow {
  mia?: import("../pizza-mia").MiaPart[] | null;
  channel: string;
  environment: string;
  number: number;
  external: string | null;
  mode?: "pickup" | "delivery";
  estimated?: string | Date | null;
  customer?: string;
  phone?: string;
  address?: string;
  postcode?: string;
  zone?: string;
  references?: string;
  notes?: string;
  extras?: string[];
  date: string | Date;
  name: string;
  quantity: number;
  cheese: string | null;
  removed: string[];
  note: string;
}

export type PizzaLabel = Omit<LabelRow, "quantity"> & { version: 2; box: number; boxes: number };

export async function enqueueOriginal(d: DB, orderId: string, rows: LabelRow[]) {
  const boxes = rows.reduce((n, row) => n + row.quantity, 0);
  if (!boxes) return;
  const labels: PizzaLabel[] = [];
  for (const row of rows) {
    const { channel, environment, number, external, date, mode, name, cheese, removed, note, extras } = row;
    const direct = channel === "PEDIDO DIRECTO / WEB" || channel === "VENTA DIRECTA";
    const dispatch = direct && mode === "delivery" ? {
      address: row.address, postcode: row.postcode, zone: row.zone, references: row.references,
    } : {};
    // Los adaptadores de marketplace solo autorizan folio, modalidad y comanda.
    // No copiar objetos de la API, identificadores técnicos ni clientes ficticios.
    for (let i = 0; i < row.quantity; i++) {
      labels.push({
        version: 2, box: labels.length + 1, boxes, channel, environment, number,
        external, date, mode, name, cheese, removed, note, extras, ...dispatch,
        ...(direct && row.mia ? { mia: row.mia.filter(part => part.stage !== "box") } : {}),
        ...(direct ? { customer: row.customer, phone: row.phone, estimated: row.estimated, notes: row.notes } : {}),
      });
    }
  }
  // Una sola inserción atómica. No completar por accidente un lote histórico agrupado.
  await d.query(
    `insert into sandbox_label_jobs(order_id,batch,original,box,payload)
     select $1,$1,true,(label->>'box')::int,label from jsonb_array_elements($2::text::jsonb) label
     where not exists(select 1 from sandbox_label_jobs where order_id=$1 and original)
     on conflict do nothing`,
    [orderId, JSON.stringify(labels)],
  );
}

export async function queueUberLabel(d: DB, orderId: string) {
  requireState(["sandbox", "online-sandbox"].includes(process.env.COMMERCE_MODE || ""), "Impresión de pruebas inactiva.");
  const rows = await d.query<LabelRow>(
    `select 'UBER EATS' as channel,'SANDBOX' as environment,o.number,x.display_id as external,
            o.created_at as date,o.mode,i.name,i.quantity,i.cheese,i.removed,i.note
     from orders o join uber_sandbox_orders x on x.local_id=o.id join order_items i on i.order_id=o.id
     where o.id=$1 and x.state='accepted' and o.status<>'cancelled' order by i.id`, [orderId]);
  requireState(rows.length, "El pedido no tiene productos imprimibles.");
  await enqueueOriginal(d, orderId, rows);
}

export async function queueDirectLabels(d: DB, orderId: string) {
  const rows = await d.query<LabelRow>(
    `select case o.external_platform when 'uber' then 'UBER EATS' when 'rappi' then 'RAPPI' when 'didi' then 'DIDI FOOD'
              else case when o.channel='pos' then 'VENTA DIRECTA' else 'PEDIDO DIRECTO / WEB' end end as channel,
            case when o.payment_gateway='production' or (o.channel='pos' and $2::boolean)
                 then 'PRODUCCION' else 'SANDBOX' end as environment,
            o.number,o.external_folio as external,o.created_at as date,
            case when o.external_platform is null then o.mode end as mode,
            nullif(o.customer_name,'Mostrador') as customer,o.phone,o.address,o.postcode,
            z.name as zone,o.delivery_references as "references",o.notes,o.estimated_at as estimated,
            i.name,i.quantity,i.cheese,i.removed,i.note,i.mia->'items' as mia
     from orders o join order_items i on i.order_id=o.id left join delivery_zones z on z.id=o.zone_id where o.id=$1 and (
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
