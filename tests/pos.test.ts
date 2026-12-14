import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../lib/db";
import { adminData, applyPayment, kitchenData, mutate } from "../lib/domain";
import { posMethods, type PosMethod } from "../lib/contracts";

process.env.COMMERCE_MODE = "sandbox";
process.env.PABLO_DATA_DIR = "memory://";
after(async () => (await db()).close());

test("POS liquida la cuenta una vez, conserva las recetas y separa los cuatro medios manuales", async () => {
  const d = await db();
  const actor = randomUUID();
  const charge = (body: object) => mutate("pos.charge", body, "ADMIN", actor);
  const before = await adminData();
  const pizza = before.products.find(p => p.name === "Pepperoni")!;
  const pepper = before.ingredients.find(i => i.name === "Pepperoni")!;
  const cheese = before.ingredients.find(i => i.cheeseRole === "vegan")!;
  const base = { requestId: randomUUID(), expectedSubtotal: 2 * pizza.price, collected: 2 * pizza.price,
    method: "cash", items: [{productId: pizza.id, quantity: 2, note: "", removed: []}] };
  await assert.rejects(charge(base), /cerrada/);
  await mutate("settings.save", {open: true, directEnabled: false, pickup: false}, "OWNER");
  await assert.rejects(charge({...base, expectedSubtotal: 100}), /total cambió/);
  await assert.rejects(charge({...base, items: [{...base.items[0], removed:["desconocido"]}]}), /Personalización/);
  await assert.rejects(charge({...base, items: [{...base.items[0], quantity:50}]}), /capacidad/);

  await assert.rejects(charge({...base, confirmedFee: 100}), /comisión/);
  for (const method of Object.keys(posMethods) as PosMethod[]) {
    const swap = method === "mercadopago";
    const expectedSubtotal = base.expectedSubtotal + (swap ? before.settings.veganSurcharge! * 2 : 0);
    const collected = expectedSubtotal + ({cash:0, transfer:-5300, card:750, mercadopago:-1000})[method];
    const data = {...base, ...(method === "card" ? {confirmedFee: 350} : {}), requestId: randomUUID(), method, expectedSubtotal, collected,
      items: swap ? [{...base.items[0], cheese:"vegan", removed:["Pepperoni"], note:"Bien cortada"}] : base.items};
    const [first, retry] = await Promise.all([charge(data), charge(data)]);
    assert.deepEqual(first, retry);
    const orderId = first.id as string;
    await assert.rejects(charge({...data, collected:collected-1}), /otros datos/);
    const [payment] = await d.query("select amount,status,method,fee from payments where order_id=$1", [orderId]);
    assert.deepEqual(payment, {amount:collected, status:"manual", method, fee:method === "cash" ? 0 : method === "card" ? 350 : null});
    const kitchen = (await kitchenData()).orders.find(o => o.id === orderId)!;
    assert.equal(kitchen.channel, "pos");
    assert.equal(kitchen.units.length, 2);
    for (const u of kitchen.units) {
      assert.equal(Date.parse(u.endsAt!) - Date.parse(u.startedAt!), 540000);
      if (swap) { assert.equal(u.cheese,"swap"); assert.deepEqual(u.removed,["Pepperoni"]); assert.equal(u.note,"Bien cortada"); }
    }
    const labels = await d.query("select box,payload->>'channel' as channel,payload->>'environment' as env from sandbox_label_jobs where original and order_id=$1 order by box",[orderId]);
    assert.deepEqual(labels,[1,2].map(box => ({box, channel:"VENTA DIRECTA", env:"SANDBOX"})));
    await assert.rejects(mutate("order.reprint", {id:orderId,requestId:randomUUID()}, "KITCHEN", actor), /reimpresión/);
    const reprintKey = randomUUID();
    const reprint = () => mutate("order.reprint", {id:orderId,requestId:reprintKey}, "ADMIN", actor);
    await Promise.all([reprint(),reprint()]);
    const copies = await d.query("select box,payload->>'name' as product,payload->'removed' as removed,payload->>'note' as note,payload->>'cheese' as cheese from sandbox_label_jobs where order_id=$1 and not original order by box",[orderId]);
    assert.deepEqual(copies,[1,2].map(box => ({box,product:pizza.name,cheese:swap?"swap":null,removed:swap?["Pepperoni"]:[],note:swap?"Bien cortada":""})));
    assert.equal((await d.query("select id from audit_logs where action='order.reprint' and entity=$1",[orderId])).length,1);
    const sales = await d.query<{gross:number; discount:number; units:number; cost:number}>("select gross,discount,units,cost from finance_sales where order_id=$1 and channel='pos'",[orderId]);
    assert.equal(sales.length,1);
    assert.equal(sales[0].gross-sales[0].discount,collected);
    assert.equal(sales[0].units,2);
    if (!swap) assert.equal(sales[0].cost,2*before.recipes.find(r=>r.productId===pizza.id)!.cost!);
    const [item] = await d.query("select unit_price,quantity from order_items where order_id=$1",[orderId]);
    assert.deepEqual(item,{unit_price:expectedSubtotal/2, quantity:2});
    assert.deepEqual(await d.query("select actor from audit_logs where action='pos.charge' and entity=$1",[orderId]),[{actor}]);
    assert.equal((await d.query("select 1 from mp_attempts where order_id=$1",[orderId])).length,0);
    await assert.rejects(applyPayment({orderId, eventId:randomUUID(), paymentId:randomUUID(), status:"approved", amount:collected, currency:"MXN", updatedAt:new Date().toISOString()}), /manualmente/);
  }
  const end = await adminData();
  assert.equal(end.orders.length,4);
  assert.equal(end.sales.length,4);
  assert.equal(end.ingredients.find(i=>i.id===pepper.id)!.stock, pepper.stock-300);
  assert.equal(end.ingredients.find(i=>i.id===cheese.id)!.stock, cheese.stock-226.8);
  assert.equal(end.dough[0].remaining, before.dough[0].remaining-8);
  assert.deepEqual(end.recipes,before.recipes);
  const [counts] = await d.query("select (select count(*)::int from inventory_reservations where status='consumed') reservations,(select count(*)::int from inventory_movements where type='consumption') movements");
  assert.equal(counts.reservations,counts.movements);
});
