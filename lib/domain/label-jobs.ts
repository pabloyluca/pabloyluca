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

// Una caja por unidad de cocina. El índice único de originales también protege
// los reintentos de webhooks y los reinicios del trabajador.
export async function queueDirectLabels(d: DB, orderId: string) {
  await d.query(
    `
    insert into sandbox_label_jobs(order_id,batch,original,box,payload)
    select id,id,true,box,jsonb_build_object(
      'channel',channel,'environment',environment,
      'order',number,'external','#'||number,'date',paid_at,'box',box,'boxes',boxes,
      'product',name,'vegan',cheese,'removed',removed,'note',note)
    from (
      select o.id,o.number,o.paid_at,i.name,i.cheese,i.removed,i.note,
        case when o.channel='pos' then 'VENTA DIRECTA' else 'PEDIDO DIRECTO / WEB' end channel,
        case when o.payment_gateway='production' or (o.channel='pos' and $2::boolean) then 'PRODUCCION' else 'SANDBOX' end environment,
        row_number() over(order by i.id,u.ordinal)::int box,count(*) over()::int boxes
      from orders o join order_items i on i.order_id=o.id join order_item_units u on u.item_id=i.id
      where o.id=$1 and o.paid_at is not null and (
        (o.channel='store' and o.checkout_flow='pro' and o.status='confirmed' and o.payment_status='approved')
        or (o.channel='pos' and o.payment_status='manual'))
    ) boxes on conflict do nothing`,
    [orderId, process.env.COMMERCE_MODE === "live" || catalogPosEnabled()],
  );
}
