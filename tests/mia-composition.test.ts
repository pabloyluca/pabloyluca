import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { bases, composition, fromHash, layerSources, shareHash } from "../components/store/mia-composition";
import type { Menu } from "../lib/contracts";
import { defaultMiaConfig, previewMia } from "../lib/domain/pizza-mia";
import type { MiaSelection, MiaSide } from "../lib/pizza-mia";
import published from "../lib/published-menu.json";

const menu = previewMia((published as Menu).products);
const pizza = (key: string, side: MiaSide = "whole", quantity = 1): MiaSelection => ({
  name: "La Trino", toppings: [{ key, side, quantity }],
});

test("MIA · las piezas quedan en la superficie y en su mitad, incluso con una segunda porción", () => {
  for (const { key } of menu.ingredients) {
    if (key === "vegan") continue;
    for (const side of ["left", "right"] as const) {
      const pieces = composition(menu, pizza(key, side, 2)).filter(p => p.id !== "basil");
      assert.ok(pieces.length > 1);
      assert.equal(new Set(pieces.map(p => p.id)).size, pieces.length);
      for (const p of pieces) {
        assert.ok(existsSync("public" + p.src), p.src);
        assert.ok(Math.hypot(p.x - 50, p.y - 50) + p.width / 2 <= 38.500001, p.id);
        assert.ok(side === "left" ? p.x + p.width / 2 < 50 : p.x - p.width / 2 > 50, p.id);
      }
    }
  }
  const plant = bases(menu, pizza("vegan"));
  assert.ok(plant.some(src => src.endsWith("/plant.webp")));
  assert.ok(!plant.some(src => src.endsWith("/cheese.webp")));
});

test("MIA · orden, posición, variante y rotación se mantienen al añadir otro ingrediente", () => {
  const original = pizza("pepperoni");
  const initial = composition(menu, original);
  const combined = pizza("pepperoni", "whole", 2);
  combined.toppings.push(...pizza("olive", "left").toppings);
  const updated = composition(menu, combined);
  assert.deepEqual(initial, updated.filter(p => initial.some(old => old.id === p.id)));
  assert.deepEqual(updated, composition(menu, { ...combined, toppings: [...combined.toppings].reverse() }));
});

test("MIA · el enlace sólo transporta claves, lados y cantidades válidas", () => {
  const mia = pizza("serrano", "left");
  mia.toppings.push(...pizza("salmon", "right").toppings);
  assert.equal(shareHash(mia), "#mia-1-serrano11.salmon21");
  assert.deepEqual(fromHash(shareHash(mia)), { ...mia, name: "" });
  assert.deepEqual(fromHash("#mia-1-"), { name: "", toppings: [] });
  for (const value of ["#mia-2-olive01", "#mia-1-olive10", "#mia-1-olive31", "#mia-1-sinproducto01",
    "#mia-1-olive01?nombre=Luca", "#mia-1-" + "olive01.".repeat(40)]) {
    assert.equal(fromHash(value), null);
  }
});

test("MIA · la precarga y las piezas usan sólo las variantes autorizadas por Studio", () => {
  for (const item of menu.ingredients) {
    if (item.key === "vegan") continue;
    const pieces = composition(menu, pizza(item.key)).filter(p => p.id !== "basil");
    assert.deepEqual(new Set(pieces.map(p => p.src)), new Set(layerSources(item)));
    const single = { ...item, asset: "/api/files/product-123.webp" };
    assert.deepEqual(layerSources(single), [single.asset]);
    const custom = composition({ ...menu, ingredients: [single] }, pizza(item.key));
    assert.ok(custom.every(p => p.id === "basil" || p.src === single.asset));
  }
});

test("MIA · las tarifas privadas se restringen al sandbox y al preview", () => {
  const original = process.env;
  try {
    process.env = { ...original, COMMERCE_MODE: "visual-preview", VERCEL_ENV: "preview" };
    const demo = defaultMiaConfig(false);
    assert.equal(demo.enabled, false);
    assert.ok(demo.ingredients.every(i => !i.enabled));
    process.env.PIZZA_MIA_PREVIEW_RATES = JSON.stringify({
      basePrice: 18321, extras: Object.fromEntries(demo.ingredients.map(i => [i.key, [789, 432]])),
    });
    for (const mode of ["visual-preview", "sandbox"]) {
      process.env.COMMERCE_MODE = mode;
      const active = defaultMiaConfig(true);
      assert.equal(active.basePrice, 18321);
      assert.ok(active.ingredients.every(i => i.price === 789 && i.halfPrice === 432));
    }
    process.env.PIZZA_MIA_PREVIEW_RATES = "{}";
    assert.throws(() => defaultMiaConfig(true), /tarifas de prueba/);
    process.env.VERCEL_ENV = "production";
    assert.deepEqual(defaultMiaConfig(false), demo);
    assert.doesNotThrow(() => defaultMiaConfig(true));
    process.env.VERCEL_ENV = "preview";
    process.env.COMMERCE_MODE = "live";
    assert.deepEqual(defaultMiaConfig(false), demo);
    assert.doesNotThrow(() => defaultMiaConfig(true));
  } finally {
    process.env = original;
  }
});
