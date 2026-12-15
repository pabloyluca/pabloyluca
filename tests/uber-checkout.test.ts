import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db } from "../lib/db";
import { adminData, kitchenData, mutate } from "../lib/domain";
import { processUberEvent } from "../lib/domain/uber-orders";

test("Uber Eats · la notificación repetida conserva la masa, el folio y el original sin pago web", async t => {
  const dir = await mkdtemp(join(tmpdir(), "pl-uber-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = randomUUID(), id = randomUUID();
  Object.assign(process.env, {
    COMMERCE_MODE: "sandbox", PABLO_DATA_DIR: "memory://",
    UBER_EATS_SANDBOX_STORE_ID: store, UBER_EATS_SANDBOX_SOURCE: "fixture", UBER_EATS_FIXTURE_DIR: dir,
  });
  delete process.env.VERCEL;
  delete process.env.DATABASE_URL;
  const d = await db();
  t.after(() => d.close());
  await mutate("settings.save", { open: true, delivery: true }, "OWNER");
  const before = await adminData();
  const product = before.products.find(p => p.name === "Pepperoni")!;
  const [channel] = await d.query<{amount: number}>(
    "select (product_prices->>$1::text)::integer amount from sales_channels where id='uber'", [product.id]);
  assert.ok(channel.amount > 0);
  await writeFile(join(dir, id + ".json"), JSON.stringify({
    id, store: { id: store }, type: "DELIVERY_BY_UBER", display_id: "QA-002", current_state: "CREATED",
    cart: { items: [{ id: product.id, quantity: 1, title: product.name,
      price: { total_price: { amount: channel.amount, currency_code: "MXN" } } }] },
  }));
  const event = { event_id: randomUUID(), event_type: "orders.notification", order_id: id, store_id: store };
  await processUberEvent(event);
  await processUberEvent({ ...event, event_id: randomUUID() });
  const [row] = await d.query<{state: string; local_id: string; issue: string}>(
    "select state,local_id,issue from uber_sandbox_orders where external_id=$1", [id]);
  assert.equal(row.state, "accepted", row.issue || undefined);
  assert.equal((await adminData()).dough[0].remaining, before.dough[0].remaining - 1);
  const orders = (await kitchenData()).orders.filter(o => o.uber?.code === "QA-002");
  assert.equal(orders.length, 1);
  assert.equal(orders[0].id, row.local_id);
  assert.deepEqual(await d.query("select payload->>'channel' channel from sandbox_label_jobs where order_id=$1 and original",
    [row.local_id]), [{channel: "UBER EATS"}]);
  assert.deepEqual(await d.query("select id from payments where order_id=$1", [row.local_id]), []);
});
