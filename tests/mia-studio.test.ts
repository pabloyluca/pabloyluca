import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { db } from "../lib/db";
import { adminData, applyPayment, checkout, getMenu, mutate } from "../lib/domain";
import { collectMia, miaMetrics } from "../lib/domain/mia-analytics";

process.env.COMMERCE_MODE = "sandbox";
process.env.PABLO_DATA_DIR = "memory://";
process.env.PIZZA_MIA_ENABLED = "true";

after(async () => { await (await db()).close(); });

test("Studio · permisos, configuración estricta, señales, concurrencia y reversión", async () => {
  const init = (await adminData()).mia!;
  const config = { ...init.config, title: "La mía", basePrice: 14000 };
  const payload = { revision: init.revision, config };
  await assert.rejects(mutate("mia.save", payload, "KITCHEN"), /Permisos/);
  await assert.rejects(mutate("settings.save", { mia: config }, "ADMIN"));
  await assert.rejects(mutate("mia.save", { ...payload, config: { ...config, baseImage: "https://example.org/imagen.webp" } }, "OWNER"));
  await assert.rejects(mutate("mia.save", { ...payload, config: { ...config, ingredients: config.ingredients.map(i => ({...i, grams: -1})) } }, "ADMIN"));
  const attempts = await Promise.allSettled([mutate("mia.save", payload, "OWNER"), mutate("mia.save", payload, "ADMIN")]);
  assert.equal(attempts.filter(r => r.status === "fulfilled").length, 1);
  await mutate("settings.save", { open: true }, "ADMIN");
  assert.equal((await getMenu()).mia!.title, "La mía");
  assert.equal((await getMenu()).mia!.basePrice, 14000);
  const revision = init.revision + 1;
  await mutate("mia.restore", { revision }, "OWNER");
  assert.equal((await getMenu()).mia, undefined);
  assert.deepEqual((await adminData()).mia!.config.ingredients, init.config.ingredients);
  process.env.PIZZA_MIA_ENABLED = "false";
  await assert.rejects(mutate("mia.save", { revision: revision + 1, config }, "ADMIN"), /habilitada/);
  process.env.PIZZA_MIA_ENABLED = "true";
  await mutate("mia.save", { revision: revision + 1, config: init.config }, "OWNER");
});

test("Métricas · sesión anónima, compra mixta confirmada una vez y atribución", async () => {
  const d = await db();
  const session = randomUUID(), checkoutId = randomUUID();
  const event = (event: string, extra = {}) => ({ id: randomUUID(), session, event, ...extra });
  await assert.rejects(collectMia(event("pizza_mia_purchase_completed")));
  await assert.rejects(collectMia(event("pizza_named", { name: "Dato del cliente" })));
  await assert.rejects(collectMia(event("ingredient_added", { ingredient: "arbitrario" })));
  const viewed = event("pizza_mia_viewed");
  await collectMia(viewed);
  await collectMia(viewed);
  for (const name of ["pizza_mia_started", "pizza_mia_added_to_cart", "pizza_mia_shared", "pizza_named", "half_and_half_enabled"])
    await collectMia(event(name));
  for (const name of ["ingredient_added", "ingredient_removed"])
    await collectMia(event(name, { ingredient: "olive" }));
  await collectMia(event("pizza_mia_checkout_started", { checkout: checkoutId }));
  const menu = (await getMenu()).mia!;
  const line = { productId: menu.productId, quantity: 1, removed: [], note: "" };
  const o = await checkout({
    name: "Prueba", phone: "9985550000", mode: "pickup",
    items: [line, { ...line, mia: { name: "", toppings: [{key: "olive", side: "left", quantity: 1}] } }],
  }, randomUUID());
  await d.query("insert into checkout_events(session_id,event,device,order_id) values($1,'order_created','ios',$2)", [checkoutId, o.id]);
  assert.equal((await miaMetrics(d)).sessions.purchases, 0);
  const payment = { eventId: randomUUID(), paymentId: "sandbox-" + o.id, orderId: o.id,
    status: "approved" as const, amount: o.total, currency: "MXN", updatedAt: new Date().toISOString() };
  await applyPayment(payment);
  await applyPayment({ ...payment, eventId: randomUUID() });
  const result = await miaMetrics(d);
  assert.deepEqual(result.sessions, { views: 1, starts: 1, carts: 1, purchases: 1, shares: 1, checkouts: 1, eligible: 0, abandoned: 0 });
  assert.equal(result.sales.length, 2);
  assert.equal(result.sales.find(row => row.custom)?.extras, menu.ingredients.find(i => i.key === "olive")!.halfPrice);
  assert.equal(result.sales.reduce((sum, row) => sum + row.revenue, 0), o.total);
  assert.deepEqual(result.favorites, [{ key: "olive", portions: 0.5 }]);
  const [count] = await d.query<{n:number}>("select count(*)::int n from pizza_mia_funnel");
  assert.equal(count.n, 10);
});

test("RLS · escritura web sin lectura, métricas privadas para responsables", async () => {
  const d = await db();
  // Reproduce el momento de instalar la migración en un clúster con roles operativos.
  const path = (await readdir("supabase/migrations")).find(f => f.endsWith("_pizza_mia_events.sql"))!;
  const migration = await readFile("supabase/migrations/" + path, "utf8");
  await d.query("create role pl_web_checkout");
  await d.query("create role pl_catalog_editor");
  await d.query("grant select on profiles,orders,order_items to pl_catalog_editor");
  await d.query("create policy test_orders on orders for select to pl_catalog_editor using (true)");
  await d.query("create policy test_items on order_items for select to pl_catalog_editor using (true)");
  await d.query("create policy test_profiles on profiles for select to pl_catalog_editor using (true)");
  await d.query(migration.slice(migration.indexOf("do $roles$")));
  const manager = randomUUID(), kitchen = randomUUID();
  await d.query("insert into profiles(id,role) values ($1,'ADMIN'),($2,'KITCHEN')", [manager,kitchen]);
  await d.query("set role pl_web_checkout");
  try {
    await collectMia({ id: randomUUID(), session: randomUUID(), event: "pizza_mia_viewed" });
    await assert.rejects(d.query("select * from pizza_mia_events"), /permission denied/);
    await assert.rejects(d.query("select * from pizza_mia_funnel"), /permission denied/);
  } finally { await d.query("reset role"); }
  await d.query("set role pl_catalog_editor");
  try {
    await d.query("select set_config('pl.staff_id', $1, false)", [kitchen]);
    assert.equal((await d.query("select * from pizza_mia_funnel")).length, 0);
    await d.query("select set_config('pl.staff_id', $1, false)", [manager]);
    assert.ok((await d.query("select * from pizza_mia_funnel")).length > 0);
    await assert.rejects(collectMia({ id: randomUUID(), session: randomUUID(), event: "pizza_named" }), /permission denied/);
  } finally { await d.query("reset role"); }
});
