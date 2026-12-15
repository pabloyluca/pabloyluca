import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PreparationGuide } from "../components/ops/PreparationGuide";
import type { CheckoutInput, Unit } from "../lib/contracts";
import { db } from "../lib/db";
import { canCustomizePizza, NOCCIOLA_ID, pizzaMode } from "../lib/dolci";
import {
  adminData, applyPayment, checkout, expireReservations, getMenu, kitchenData, mutate, queueDailySummary,
} from "../lib/domain";
import { quote } from "../lib/domain/commerce";

process.env.COMMERCE_MODE = "sandbox";
process.env.PABLO_DATA_DIR = "memory://";
before(async () => {
  await mutate("settings.save", {open: true, directEnabled: true, pickup: true}, "OWNER");
});
after(async () => (await db()).close());

const line = { productId: NOCCIOLA_ID, quantity: 1, removed: [], note: "" };
const order: CheckoutInput = { name: "QA local", phone: "9985550101", mode: "pickup", items: [line] };
const guide = (unit: Unit) => renderToStaticMarkup(createElement(PreparationGuide, { unit }));

test("La Nocciola · el bloqueo manual precede a la reserva en todos los canales", async () => {
  const d = await db();
  const initial = await adminData();
  const product = initial.products.find(p => p.id === NOCCIOLA_ID)!;
  assert.equal(product.available, false);
  assert.equal(product.archived, false);
  assert.equal(product.price, 14900);
  assert.equal(product.sizeCm, 25);
  assert.equal(product.isNew, true);
  assert.equal(pizzaMode(product), "Dolce");
  assert.equal(canCustomizePizza(product), false);
  assert.equal(pizzaMode(initial.products.find(p => p.name === "Pepperoni")!), "Salata");
  const unavailable = /ya no está disponible/;
  await assert.rejects(checkout(order, randomUUID()), unavailable);
  await assert.rejects(checkout(order, randomUUID(), "whatsapp"), unavailable);
  await assert.rejects(quote(d, order, null, "marketplace"), unavailable);
  const sale = {requestId: randomUUID(), method: "cash", items: [line], expectedSubtotal: 14900, collected: 14900};
  await assert.rejects(mutate("pos.charge", sale, "ADMIN"), unavailable);
  await assert.rejects(mutate("pos.charge", {
    ...sale, method: "platform_external", external: {platform: "rappi", folio: "qa-149", gross: 14900},
  }, "ADMIN"), unavailable);
  assert.deepEqual(await d.query("select id from orders"), []);
  assert.deepEqual(await d.query("select order_id from inventory_reservations"), []);
  assert.deepEqual((await adminData()).movements, initial.movements);
  assert.equal((await kitchenData()).orders.length, 0);
});

test("La Nocciola · reposición, autorización manual, receta fija y ciclo habitual del KDS", async () => {
  const initial = await adminData();
  const product = initial.products.find(p => p.id === NOCCIOLA_ID)!;
  const recipe = initial.recipes.find(r => r.productId === product.id)!;
  assert.equal(recipe.items.length, 5);
  assert.equal(recipe.cost, null);
  const stock = (state: typeof initial, id: string) => state.ingredients.find(i => i.id === id)!.stock;
  const sweets = recipe.items.filter(item => item.category === "toppings");
  assert.deepEqual(Object.fromEntries(sweets.map(item =>
    [initial.ingredients.find(i => i.id === item.ingredientId)!.name, item.quantity])),
    { Nutella: 60, "Avellanas tostadas": 15, "Azúcar glass": 5 });
  for (const {ingredientId, quantity} of sweets) {
    assert.equal(stock(initial, ingredientId), 0);
    assert.equal(initial.ingredients.find(i => i.id === ingredientId)!.unitCost, null);
    // Únicamente en la base efímera de esta prueba.
    await mutate("movement.create", { ingredientId, quantity, type: "adjustment", reason: "QA en memoria" }, "ADMIN");
  }
  const available = async () => (await getMenu()).products.find(p => p.id === product.id)!.available;
  assert.equal(await available(), false);
  await mutate("settings.save", {open: false}, "OWNER");
  await expireReservations();
  await queueDailySummary();
  await mutate("settings.save", {open: true}, "OWNER");
  assert.equal(await available(), false);
  await assert.rejects(checkout(order, randomUUID()), /ya no está disponible/);
  await mutate("product.save", { ...product, available: true, confirmStock: true }, "ADMIN");
  assert.equal(await available(), true);
  for (const change of [{cheese: "vegan" as const}, {removed: ["Nutella"]}]) {
    await assert.rejects(checkout({...order, items: [{...line, ...change}]}, randomUUID()), /personalización/);
  }
  await assert.rejects(checkout({...order, items: [{...line, mia: {name:"Personalizada", toppings:[]}}]}, randomUUID()), /personalización/);
  const pending = await checkout(order, randomUUID());
  assert.equal(pending.total, 14900);
  assert.equal(await available(), false);
  await applyPayment({
    eventId: randomUUID(), paymentId: "sandbox-" + pending.id, orderId: pending.id,
    status: "approved", amount: pending.total, currency: "MXN", updatedAt: new Date().toISOString(),
  });
  const readUnit = async () => (await kitchenData()).orders.find(o => o.id === pending.id)!.units[0];
  const queued = await readUnit();
  assert.equal(queued.productId, product.id);
  assert.equal(guide({...queued, productId: initial.products[0].id}), "");
  assert.match(guide(queued), /Extender la masa artesanal.*Hornear la base sin salsa ni queso/);
  await mutate("order.accept", {id: pending.id}, "KITCHEN");
  await mutate("unit.start", {id: queued.id}, "KITCHEN");
  const baking = await readUnit();
  assert.equal(Date.parse(baking.endsAt!) - Date.parse(baking.startedAt!), initial.settings.ovenMinutes * 60000);
  assert.match(guide(baking), /Después del horno.*Aplicar la Nutella.*avellanas tostadas trituradas.*azúcar glass.*Cortar y empacar/);
  await mutate("unit.ready", {id: queued.id}, "KITCHEN");
  const ready = await readUnit();
  for (const unit of [queued, baking, ready]) {
    assert.match(guide(unit), /trigo, avellanas, leche y soya.*confirmar.*etiquetas/);
  }
  const final = await adminData();
  assert.equal(final.dough[0].remaining, initial.dough[0].remaining - 1);
  for (const {ingredientId} of sweets) assert.equal(stock(final, ingredientId), 0);
  const box = recipe.items.find(item => item.category === "empaque")!.ingredientId;
  assert.equal(stock(final, box), stock(initial, box) - 1);
});
