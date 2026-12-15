import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../lib/db";
import type { CartLine, CheckoutInput, CheckoutResult } from "../lib/contracts";
import { applyPayment, checkout, expireReservations, getMenu, kitchenData, mutate, tracking } from "../lib/domain";
import { renewPaymentReservation } from "../lib/domain/commerce";
import { lock } from "../lib/domain/common";
import { defaultMiaConfig, miaConfigSchema, type quoteMia } from "../lib/domain/pizza-mia";
import { miaPrice, type MiaSide, type MiaTopping } from "../lib/pizza-mia";

process.env.COMMERCE_MODE = "sandbox";
process.env.PABLO_DATA_DIR = "memory://";
process.env.PIZZA_MIA_ENABLED = "true";
delete process.env.PIZZA_MIA_PREVIEW_RATES;
const productId = "00000000-0000-4000-8001-000000000001";
const topping = (key: string, side: MiaSide = "whole", quantity = 1) => ({ key, side, quantity });
const line = (...toppings: MiaTopping[]): CartLine => ({
  productId, quantity: 1, removed: [], note: "", mia: { name: "", toppings },
});
const order = (...items: CartLine[]): CheckoutInput => ({
  name: "Cliente de prueba", phone: "9985550000", mode: "pickup", items,
});
const buy = (...items: CartLine[]) => checkout(order(...items), randomUUID());
const renew = async (o: CheckoutResult) => (await db()).tx(async tx => {
  await lock(tx);
  await renewPaymentReservation(tx, o.id);
});
const expireAll = async () => {
  await (await db()).query("update orders set expires_at=now()-interval '1 minute' where status='pending'");
  await expireReservations();
};
const stock = async (code: number) => (await (await db()).query<{stock: number}>(
  "select stock::float8 stock from ingredients where id=$1", ["00000000-0000-4000-8002-" + String(code).padStart(12, "0")]))[0].stock;
const config = async (patch: Partial<ReturnType<typeof defaultMiaConfig>>) => {
  const next = { ...defaultMiaConfig(true), ...patch };
  await (await db()).query("update store_settings set value=jsonb_set(value,'{mia}',$1::text::jsonb)", [JSON.stringify(next)]);
};
type Snapshot = ReturnType<typeof quoteMia>["snapshot"];
const snapshot = async (id: string) => (await (await db()).query<{mia: Snapshot}>(
  "select mia from order_items where order_id=$1 and mia is not null", [id]))[0].mia;

before(async () => { await db(); });
after(async () => { await (await db()).close(); });

test("PIZZA MIA · bandera, cocina y contratos estrictos de Studio y compra", async () => {
  const menu = (await getMenu()).mia!;
  assert.equal(menu.productId, productId);
  assert.equal(menu.ingredients.length, 9);
  assert.doesNotMatch(JSON.stringify(menu), /grams|minMargin|cost|stock/i);
  await assert.rejects(buy(line()), /cerrada/);
  await mutate("settings.save", { open: true }, "ADMIN");
  process.env.PIZZA_MIA_ENABLED = "false";
  assert.equal((await getMenu()).mia, undefined);
  await assert.rejects(buy(line()), /no está disponible/);
  process.env.PIZZA_MIA_ENABLED = "true";
  const invalid = defaultMiaConfig(true);
  invalid.ingredients[0].grams = -10;
  assert.equal(miaConfigSchema.safeParse(invalid).success, false);
  const base = line();
  await assert.rejects(checkout({ ...order(base), expectedTotal: 1 }, randomUUID()), /total cambió/);
  await assert.rejects(buy({ ...base, mia: { ...base.mia!, price: 1 } } as CartLine));
  await assert.rejects(buy(line(topping("no-existe"))));
  await assert.rejects(buy({ ...base, productId: productId.slice(0, -1) + "2" }), /incompatible/);
  await assert.rejects(buy({ ...base, cheese: "vegan" }), /incompatible/);
  await assert.rejects(buy(line(topping("vegan", "left"))), /completa/);
  await assert.rejects(buy(line(topping("vegan"), topping("fresca"))), /no se pueden combinar/);
  await assert.rejects(buy(line(topping("olive", "left"), topping("olive"))), /repetido/);
  await assert.rejects(buy(line(topping("serrano", "whole", 2))), /cantidad de Jamón serrano/);
});

test("PIZZA MIA · admite todos los extras compatibles en pizza completa y por mitad con la configuración anterior", async () => {
  const legacy = { ...defaultMiaConfig(true), maxToppings: 5 };
  await config(legacy);
  assert.equal("maxToppings" in miaConfigSchema.parse(legacy), false);
  const menu = (await getMenu()).mia!;
  assert.equal("maxToppings" in menu, false);
  const keys = ["pepperoni", "funghi", "olive", "serrano", "salmon", "tonno", "fresca", "arugula"];
  for (const side of ["whole", "left", "right"] as const) {
    const pizza = line(...keys.map(key => topping(key, side, key === "pepperoni" ? 2 : 1)));
    const order = await buy(pizza);
    assert.equal(order.total, 15000 + 9 * (side === "whole" ? 1700 : 900));
    const recipe = await snapshot(order.id);
    assert.deepEqual(recipe.selection.toppings, pizza.mia!.toppings);
    assert.equal(recipe.items.find(i => i.name === "Arúgula")?.quantity, side === "whole" ? 15 : 7.5);
    await expireAll();
  }
  await config({});
});

test("PIZZA MIA · dos mitades y tradicional, reserva renovable, pago repetido y receta inmutable", async () => {
  const d = await db();
  const item = line(topping("serrano", "left"), topping("salmon", "right"), topping("arugula"));
  item.mia!.name = "  La <Trino>💕 ";
  item.quantity = 2;
  const input = order(item, { productId, quantity: 1, removed: [], note: "" });
  const key = randomUUID();
  const [o, retry] = await Promise.all([checkout(input, key), checkout(input, key)]);
  assert.equal(retry.id, o.id);
  assert.equal(o.total, (15000 + 900 + 900 + 1700) * 2 + 13900);
  const recipe = await snapshot(o.id);
  assert.equal(recipe.selection.name, "La Trino");
  assert.equal(recipe.sizeCm, 30);
  assert.ok(recipe.cost > 3700);
  assert.equal(recipe.items.filter(i => i.category === "masa").length, 1);
  assert.equal(recipe.items.find(i => i.side === "left")?.quantity, 25);
  assert.equal(recipe.items.find(i => i.side === "right")?.quantity, 20);
  assert.ok(recipe.version.startsWith("PL-PIZZAMIA-001/"));
  await assert.rejects(d.query("update order_items set mia=null where order_id=$1", [o.id]), /inmutable/);
  await renew(o);
  const event = { eventId: randomUUID(), paymentId: "sandbox-" + o.id, orderId: o.id,
    status: "approved" as const, amount: o.total, currency: "MXN", updatedAt: new Date().toISOString() };
  await Promise.all([applyPayment(event), applyPayment(event)]);
  await applyPayment({ ...event, eventId: randomUUID() });
  assert.equal(await stock(19), 300 - 50);
  assert.equal(await stock(6), 10000 - 40);
  assert.equal(await stock(15), 10000 - 30);
  assert.equal(await stock(9), 100 - 3);
  assert.equal((await d.query("select remaining from dough_batches"))[0].remaining, 57);
  assert.equal((await d.query("select id from finance_sales where order_id=$1", [o.id])).length, 1);
  assert.equal((await d.query("select id from sandbox_label_jobs where order_id=$1", [o.id])).length, 3);
  const products = (await tracking(o.token))!.products;
  assert.ok(products.some(p => p.name === "PIZZA MIA · La Trino"));
  assert.doesNotMatch(JSON.stringify(products), /basePrice|extraPrice|cost/);
  assert.doesNotMatch(JSON.stringify(await kitchenData()), /basePrice|extraPrice|cost/);
});

test("PIZZA MIA · piso comercial de Tonno, autorización explícita y bloqueo de margen", async () => {
  const tuna = line(topping("tonno"), topping("arugula"));
  assert.equal(miaPrice((await getMenu()).mia!, tuna.mia!), 24900);
  const o = await buy(tuna);
  assert.equal(o.total, 24900);
  assert.equal((await snapshot(o.id)).adjustment, 6500);
  await config({ allowUndercut: true });
  assert.equal((await buy(tuna)).total, 18400);
  await assert.rejects(renew(o), /total cambió/);
  await config({ minMargin: 95 });
  await assert.rejects(buy(tuna), /precios y descuentos/);
  await config({});
  await expireAll();
});

test("PIZZA MIA · sustitución, última media porción, cambio de gramaje, liberación y concurrencia", async () => {
  const d = await db();
  await d.query("update ingredients set stock=25 where name='Pepperoni'");
  const option = (await getMenu()).mia!.ingredients.find(i => i.key === "pepperoni")!;
  assert.equal(option.available, false);
  assert.equal(option.halfAvailable, true);
  await assert.rejects(buy(line(topping("pepperoni"))), /agotado/);
  const item = line(topping("vegan"), topping("pepperoni", "left"));
  const concurrent = await Promise.allSettled([buy(item), buy(item)]);
  const successes = concurrent.filter(r => r.status === "fulfilled");
  assert.equal(successes.length, 1);
  const o = successes[0].value;
  const recipe = await snapshot(o.id);
  assert.equal(recipe.items.some(i => i.name === "Mozzarella"), false);
  assert.equal(recipe.items.find(i => i.replacement === "Mozzarella")?.quantity, 113.4);
  await renew(o);
  const changed = defaultMiaConfig(true);
  changed.ingredients[0].grams = 48;
  await config(changed);
  await assert.rejects(renew(o), /desglose/);
  assert.deepEqual(await snapshot(o.id), recipe);
  await config({});
  await expireAll();
  assert.equal(await stock(3), 25);
  assert.equal((await buy(item)).total, 17600);
  await expireAll();
});

test("PIZZA MIA · el margen sobre costo completo se valida después de descuentos", async () => {
  const d = await db();
  await d.query("update recipes set complete=true where product_id=$1", [productId]);
  await d.query("insert into promotions(code,percent,enabled) values('MIA20',20,true)");
  await config({ minMargin: 70 });
  const full = await buy(line());
  assert.equal((await snapshot(full.id)).partial, false);
  await assert.rejects(checkout({ ...order(line()), promoCode:"MIA20" }, randomUUID()), /precios y descuentos/);
  await config({});
  await expireAll();
});

test("PIZZA MIA · sin mozzarella ofrece queso alternativo y respeta el inventario de masa", async () => {
  const d = await db();
  await d.query("update ingredients set stock=0 where cheese_role='base'");
  const { mia } = await getMenu();
  assert.equal(mia?.available, false);
  assert.equal(mia?.veganAvailable, true);
  await assert.rejects(buy(line()), /sustituirla/);
  const o = await buy(line(topping("vegan")));
  assert.equal(o.total, 16700);
  await expireAll();
  await d.query("update ingredients set stock=90 where cheese_role='vegan'");
  const changed = defaultMiaConfig(true);
  changed.ingredients.find(i => i.key === "vegan")!.grams = 80;
  await config(changed);
  const menu = await getMenu();
  assert.equal(menu.products.find(p => p.id === productId)?.veganAvailable, false);
  assert.equal(menu.mia?.veganAvailable, true);
  const adjusted = await buy(line(topping("vegan")));
  assert.equal((await snapshot(adjusted.id)).items.find(i => i.replacement)?.quantity, 80);
  assert.equal((await getMenu()).mia?.veganAvailable, false);
  await renew(adjusted);
  await expireAll();
  await d.query("update products set available=false where id=$1", [productId]);
  assert.equal((await getMenu()).mia?.veganAvailable, false);
  await d.query("update products set available=true where id=$1", [productId]);
  await d.query("update ingredients set stock=0 where name='Cajas'");
  assert.equal((await getMenu()).mia?.veganAvailable, false);
  await d.query("update ingredients set stock=10 where name='Cajas'");
  assert.equal((await getMenu()).mia?.veganAvailable, true);
  await d.query("update dough_batches set remaining=0");
  assert.equal((await getMenu()).mia?.veganAvailable, false);
  await assert.rejects(buy(line(topping("vegan"))), /agotada/);
});
