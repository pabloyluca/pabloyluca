import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../lib/db";
import { adminData, kitchenData, mutate } from "../lib/domain";

process.env.COMMERCE_MODE = "sandbox";
process.env.PABLO_DATA_DIR = "memory://";
after(async () => (await db()).close());

test("POS externo registra el folio una vez y mantiene la venta fuera de caja", async () => {
  const d = await db();
  const actor = randomUUID();
  const before = await adminData();
  const pizza = before.products.find(p => p.name === "Pepperoni")!;
  const order = {
    requestId: randomUUID(), expectedSubtotal: 2 * pizza.price, collected: 2 * pizza.price,
    method: "platform_external", items: [{productId: pizza.id, quantity: 2}],
    external: {platform: "rappi", folio: "  pedido-51  ", gross: 21500, commission: 4500},
  };
  const charge = (payload: object, role: "ADMIN" | "OWNER" = "ADMIN") => mutate("pos.charge", payload, role, actor);
  await mutate("settings.save", {open: true}, "OWNER");
  await assert.rejects(charge(order, "OWNER"), /Solo ADMIN/);
  await assert.rejects(charge({...order, method: "cash"}), /liquidación/);

  const first = await charge(order);
  const id = first.id as string;
  assert.deepEqual(await charge({...order, external: {...order.external, folio: "PEDIDO-51"}}), first);
  await assert.rejects(charge({...order, requestId: randomUUID()}), /ya está registrado en Rappi/);
  const sameFolio = {...order.external, platform: "didi", commission: undefined};
  assert.notEqual((await charge({...order, requestId: randomUUID(), external: sameFolio}, "OWNER")).id, id);

  const [saved] = await d.query("select paid_at,settled_payment_id,payment_status,total from orders where id=$1", [id]);
  assert.deepEqual(saved, {paid_at: null, settled_payment_id: null, payment_status: "external_pending_settlement", total: 21500});
  assert.deepEqual(await d.query("select id from payments where order_id=$1", [id]), []);
  assert.deepEqual(await d.query("select channel,gross,fee,units from finance_sales where order_id=$1", [id]),
    [{channel: "rappi", gross: 21500, fee: 4500, units: 2}]);
  const kitchen = (await kitchenData()).orders.find(o => o.id === id)!;
  assert.deepEqual(kitchen.externalPos, {platform: "rappi", folio: "PEDIDO-51"});
  assert.equal(kitchen.units.length, 2);
  for (const unit of kitchen.units)
    assert.equal(Date.parse(unit.endsAt!) - Date.parse(unit.startedAt!), 540000);
  assert.deepEqual(await d.query("select box,payload->>'channel' as channel,payload->>'external' as folio from sandbox_label_jobs where order_id=$1 and original order by box", [id]),
    [1,2].map(box => ({box, channel: "RAPPI", folio: "PEDIDO-51"})));
  assert.equal((await adminData()).dough[0].remaining, before.dough[0].remaining - 4);

  const copy = { id, requestId: randomUUID() };
  await assert.rejects(mutate("order.reprint", copy, "KITCHEN", actor), /reimpresión/);
  await mutate("order.reprint", copy, "OWNER", actor);
  await mutate("order.reprint", copy, "OWNER", actor);
  assert.deepEqual(await d.query(
    `select j.payload = original.payload as identical from sandbox_label_jobs j
      join sandbox_label_jobs original on original.order_id=j.order_id and original.box=j.box and original.original
      where j.order_id=$1 and not j.original`, [id]), [{identical:true},{identical:true}]);
  assert.equal((await adminData()).dough[0].remaining, before.dough[0].remaining - 4);

  const edit = {id, previous: 4500, commission: 4000};
  await assert.rejects(mutate("pos.externalCommission", edit, "OWNER", actor), /Solo ADMIN/);
  await mutate("pos.externalCommission", edit, "ADMIN", actor);
  await assert.rejects(mutate("pos.externalCommission", edit, "ADMIN", actor), /cambió/);
  assert.equal((await adminData()).orders.find(o => o.id === id)?.externalCommission, 4000);
});
