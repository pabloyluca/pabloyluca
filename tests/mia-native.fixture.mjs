import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { webDb } from "../lib/db/index.ts";
import { applyPayment, checkout, renewPaymentReservation } from "../lib/domain/commerce.ts";
import { lock } from "../lib/domain/common.ts";
import { collectMia, miaMetrics } from "../lib/domain/mia-analytics.ts";
import { editStudio } from "../lib/domain/mia-studio.ts";
import { defaultMiaConfig } from "../lib/domain/pizza-mia.ts";

// Sólo el clúster efímero iniciado por scripts/qa-express-postgres.mjs.
// La conexión aquí siempre es un socket privado sin acceso de red.
export async function assertMiaNative(sql) {
  process.env.PIZZA_MIA_ENABLED = "true";
  const web = await webDb();
  const [{ admin, kitchen }] = await sql`select
    (select id from profiles where role='ADMIN') admin,
    (select id from profiles where role='KITCHEN') kitchen`;
  // Permisos previos del catálogo de la tienda que no instala el seed.
  // Las nuevas políticas y grants se prueban tal como vienen en los dos SQL.
  await sql.unsafe(`
    grant select on orders, order_items, finance_sales, store_settings, store_signals to pl_catalog_editor;
    grant update(value) on store_settings to pl_catalog_editor;
    grant update(version) on store_signals to pl_catalog_editor;
    create policy fixture_settings on store_settings for select to pl_catalog_editor using (singleton);
    create policy fixture_signals on store_signals for select to pl_catalog_editor
      using (topic='public' or exists (select from profiles where role in ('ADMIN','OWNER','KITCHEN')));
    create policy fixture_orders on orders for select to pl_catalog_editor
      using (exists (select from profiles where role in ('ADMIN','OWNER','KITCHEN')));
    create policy fixture_items on order_items for select to pl_catalog_editor
      using (exists (select from profiles where role in ('ADMIN','OWNER','KITCHEN')));
    create policy fixture_sales on finance_sales for select to pl_catalog_editor using (
      exists (select from profiles where role in ('ADMIN','OWNER')));
    create policy fixture_studio on audit_logs for insert to pl_catalog_editor with check (
      actor=current_setting('pl.staff_id',true) and
      exists (select from profiles where role in ('ADMIN','OWNER')));
    update dough_batches set remaining=1;
    update ingredients set stock=25 where name='Pepperoni';
  `).simple();
  const staff = (id, fn) => sql.begin(async tx => {
    await tx`set local role pl_catalog_editor`;
    await tx`select set_config('pl.staff_id',${id},true), set_config('pl.pos_settings','on',true)`;
    return fn({query: (q, values=[]) => tx.unsafe(q, values)});
  });
  const save = (actor, approved) => staff(actor, d => editStudio(d, "mia.save",
    { revision: 0, approved, config: defaultMiaConfig(true) }, actor));
  await assert.rejects(save(admin, false), /Confirma/);
  await assert.rejects(save(kitchen, true), /row-level security|permiso/);
  await save(admin, true);
  const session = randomUUID(), checkoutId = randomUUID();
  await collectMia({id:randomUUID(), session, event:"pizza_mia_viewed"});
  await collectMia({id:randomUUID(), session, event:"pizza_mia_checkout_started", checkout:checkoutId});
  await assert.rejects(web.query("select * from pizza_mia_events"), /permission denied/);
  await assert.rejects(web.query("update store_settings set value='{}'::jsonb"), /permission denied/);
  const input = {
    name:"Prueba", phone:"9985559999", mode:"pickup", expectedTotal:16800,
    items:[{productId:"00000000-0000-4000-8001-000000000001", quantity:1, removed:[], note:"",
      mia:{name:"La mía",toppings:[
        {key:"pepperoni",side:"left",quantity:1},{key:"olive",side:"right",quantity:1},
      ]}}],
  };
  const buyers = await Promise.allSettled([checkout(input, randomUUID()), checkout(input, randomUUID())]);
  if (buyers.every(b => b.status === "rejected")) throw buyers[0].reason;
  assert.equal(buyers.filter(b => b.status === "fulfilled").length, 1);
  const order = buyers.find(b => b.status === "fulfilled").value;
  await web.tx(async d => {
    await lock(d);
    await renewPaymentReservation(d, order.id);
    await d.query("insert into mp_attempts(order_id) values($1)", [order.id]);
    await d.query("insert into checkout_events(session_id,event,device,order_id) values($1,'order_created','ios',$2)", [checkoutId,order.id]);
  });
  const event = {
    eventId:randomUUID(), paymentId:"mp-local", provider:"mercadopago", environment:"production",
    status:"approved", currency:"MXN", amount:order.total, orderId:order.id, updatedAt:new Date().toISOString(),
  };
  // Una restauración de portada no debe perder el pedido autorizado en vuelo.
  await staff(admin, d => editStudio(d, "mia.restore", { revision: 1 }, admin));
  const events = await Promise.all([applyPayment(event),applyPayment(event)]);
  assert.equal(events.filter(r => r.duplicate).length,1);
  const [result] = await sql`select
    (select count(*)::int from finance_sales where order_id=${order.id}) sales,
    (select count(*)::int from sandbox_label_jobs where order_id=${order.id} and original and payload ? 'mia') labels,
    (select count(*)::int from inventory_movements where order_id=${order.id} and batch_id is not null) dough,
    (select stock::float8 from ingredients where name='Pepperoni') pepperoni`;
  assert.deepEqual(result,{sales:1, labels:1, dough:1, pepperoni:0});
  await assert.rejects(web.query("update order_items set mia=null where order_id=$1", [order.id]), /permission denied/);
  assert.equal((await staff(kitchen, d => d.query("select * from pizza_mia_funnel"))).length,0);
  const metrics = await staff(admin, miaMetrics);
  assert.equal(metrics.sessions.purchases,1);
  assert.equal(metrics.sales.find(s => s.custom)?.revenue,order.total);
  console.log("PASS · PIZZA MIA, roles Studio, eventos, dos conexiones, una masa, último pepperoni, pago simulado duplicado, venta, etiqueta y atribución");
}
