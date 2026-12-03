import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { db } from "../lib/db";
import { adminData, applyPayment, checkout, kitchenData, mutate } from "../lib/domain";

process.env.COMMERCE_MODE = "sandbox";
process.env.PABLO_DATA_DIR = "memory://";
after(async () => (await db()).close());

test("WEB y POS comparten la última masa y concilian los reintentos por canal", async () => {
  const d = await db();
  const state = await adminData();
  const pizza = state.products.find(p => p.name === "Pepperoni")!;
  const line = { productId: pizza.id, quantity: 1, removed: [], note: "" };
  await mutate("settings.save", { open: true, limitDough: true, directEnabled: true }, "OWNER");
  assert.equal(state.dough.length, 1);
  await d.query("update dough_batches set remaining=2 where id=$1", [state.dough[0].id]);

  const order = await checkout({
    name: "Cliente QA", phone: "9985550100", mode: "pickup", items: [line],
  }, randomUUID());
  const sale = {
    requestId: randomUUID(), method: "cash", items: [line],
    expectedSubtotal: pizza.price, collected: pizza.price,
  };
  const charge = (payload: typeof sale) => mutate("pos.charge", payload, "ADMIN");
  await assert.rejects(charge({
    ...sale, items: [{ ...line, quantity: 2 }],
    expectedSubtotal: pizza.price * 2, collected: pizza.price * 2,
  }), /masa/i);
  const [first, retry] = await Promise.all([charge(sale), charge(sale)]);
  assert.deepEqual(first, retry);
  assert.deepEqual((await kitchenData()).orders.map(o => o.channel), ["pos"]);

  const approval = {
    eventId: randomUUID(), paymentId: "qa-" + order.id, orderId: order.id,
    status: "approved" as const, amount: order.total, currency: "MXN",
    updatedAt: new Date().toISOString(),
  };
  await applyPayment(approval);
  await applyPayment({ ...approval, eventId: randomUUID() });
  assert.deepEqual((await kitchenData()).orders.map(o => o.channel).sort(), ["pos", "store"]);
  assert.deepEqual(await d.query("select channel, count(*)::int as ventas from finance_sales group by channel order by channel"),
    [{ channel: "pos", ventas: 1 }, { channel: "store", ventas: 1 }]);
  const totals = await d.query(`select
    (select remaining from dough_batches where id=$1) as masa,
    (select count(*)::int from inventory_movements where batch_id=$1 and type='consumption') as consumos`, [state.dough[0].id]);
  assert.deepEqual(totals, [{ masa: 0, consumos: 2 }]);
});
