import assert from "node:assert/strict";
import { test } from "node:test";
import { shortages } from "../lib/stock-availability";

const sauce = { id: "sauce", name: "Salsa de tomate", unit: "g", portion: 73.71, free: 73.71, labels: [] };
const pepperoni = { id: "pepper", name: "Pepperoni", unit: "g", portion: 50, free: 0, labels: ["Pepperoni"] };
const line = { portions: [sauce, pepperoni], quantity: 1, removed: [] };

test("POS permite la última porción al quitar el ingrediente agotado", () => {
  assert.deepEqual(shortages([line]), [{ name: "Pepperoni", unit: "g", missing: 50 }]);
  assert.deepEqual(shortages([{ ...line, removed: ["Pepperoni"] }]), []);
});

test("POS acumula la salsa compartida entre líneas y cantidades", () => {
  assert.deepEqual(shortages([
    { ...line, removed: ["Pepperoni"] },
    { ...line, portions: [sauce], quantity: 2 },
  ]), [{ name: "Salsa de tomate", unit: "g", missing: 147.42 }]);
});
