import { after, test } from "node:test";
import assert from "node:assert/strict";
import { db } from "../lib/db";
import { NOCCIOLA_ID } from "../lib/dolci";
import { adminData, getMenu, mutate } from "../lib/domain";

process.env.COMMERCE_MODE = "sandbox";
process.env.PABLO_DATA_DIR = "memory://";
after(async () => (await db()).close());

test("CMS · la edición de fotos, descripción, precio y NUEVA preserva el bloqueo y los costos", async () => {
  const before = await adminData();
  const product = before.products.find(p => p.id === NOCCIOLA_ID)!;
  const change = { image: "/foto.webp", promoImage: "/promo.webp", price: 15000, isNew: false, description: "Prueba local" };
  await assert.rejects(mutate("product.save", { ...product, ...change }, "KITCHEN"), /Permisos/);
  await assert.rejects(mutate("product.save", { ...product, promoImage: "javascript:alert(1)" }, "ADMIN"));
  await assert.rejects(mutate("product.save", { ...product, cheeseMode: "swap" }, "ADMIN"), /sin queso/);
  await mutate("product.save", { ...product, ...change }, "OWNER");
  const menu = await getMenu();
  const edited = menu.products.find(p => p.id === NOCCIOLA_ID)!;
  assert.deepEqual(edited, { ...edited, ...change, available: false });
  const after = await adminData();
  assert.deepEqual(after.recipes, before.recipes);
  assert.deepEqual(after.products.filter(p => p.id !== NOCCIOLA_ID), before.products.filter(p => p.id !== NOCCIOLA_ID));
  await mutate("product.save", product, "ADMIN");
});

test("CMS · la activación exige existencias, masa lista, receta válida y confirmación manual", async () => {
  const d = await db();
  const initial = await adminData();
  const product = initial.products.find(p => p.id === NOCCIOLA_ID)!;
  const recipe = initial.recipes.find(r => r.productId === product.id)!;
  const activate = (confirmStock = true) => mutate("product.save", { ...product, available: true, confirmStock }, "ADMIN");
  await assert.rejects(activate(), /Faltan existencias/);
  // Toda reposición de este test ocurre en PostgreSQL efímero, sin persistencia.
  await d.query("update ingredients set stock=100 where id in (select ingredient_id from recipe_items where product_id=$1 and category='toppings')", [product.id]);
  await d.query("update dough_batches set remaining=0");
  await assert.rejects(activate(), /Masa lista/);
  await d.query("update dough_batches set remaining=1");
  const draft = recipe.items.filter(item => item.category !== "empaque");
  await mutate("recipe.save", { ...recipe, items: draft }, "ADMIN");
  await assert.rejects(activate(), /Revisa la receta/);
  const revised = recipe.items.map(item => item.quantity === 60 ? { ...item, quantity: 65 } : item);
  await mutate("recipe.save", { ...recipe, items: revised }, "ADMIN");
  assert.deepEqual((await adminData()).recipes.find(r => r.productId === product.id)?.items, revised);
  await assert.rejects(activate(false), /Confirma las existencias/);
  assert.equal((await adminData()).products.find(p => p.id === NOCCIOLA_ID)?.available, false);
  await activate();
  await assert.rejects(mutate("recipe.save", { ...recipe, items: draft }, "ADMIN"), /Revisa la receta/);
  assert.equal((await getMenu()).products.find(p => p.id === NOCCIOLA_ID)?.available, true);
  await mutate("product.archive", { id: product.id }, "ADMIN");
  assert.equal((await getMenu()).products.some(p => p.id === NOCCIOLA_ID), false);
  await assert.rejects(activate(), /Restaura primero/);
  await mutate("product.save", product, "OWNER");
  assert.equal((await getMenu()).products.find(p => p.id === NOCCIOLA_ID)?.available, false);
});
