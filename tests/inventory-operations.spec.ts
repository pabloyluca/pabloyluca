import { test, expect } from "@playwright/test";
import type { AdminData } from "../lib/contracts";

test("existencia inicial y compra de aceitunas, desde cero y con reintentos", async ({ page, baseURL }) => {
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  const login = await page.request.post("/api/auth/login", { form: {
    email: process.env.SANDBOX_OWNER_EMAIL!, password: process.env.SANDBOX_OWNER_PASSWORD!,
  } });
  expect(login.ok()).toBe(true);
  const read = async (): Promise<AdminData> => (await page.request.get("/api/admin")).json();
  const before = await read();
  const olive = before.ingredients.find(i => i.name === "Aceitunas negras")!;
  const op = (action: string, payload: object) => page.request.post("/api/ops", { data: { action, payload } });
  expect((await op("settings.save", {open: false})).ok()).toBe(true);
  if (olive.stock) expect((await op("movement.create", {
    ingredientId: olive.id, type: "adjustment", quantity: -olive.stock, reason: "Conteo del sandbox",
  })).ok()).toBe(true);
  await page.goto("/admin?section=inventory");
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", {name:"Registrar movimiento"}).click();
  await dialog.getByLabel("Tipo de movimiento").selectOption("opening");
  await dialog.getByLabel("Insumo").selectOption(olive.id);
  await dialog.getByLabel("Cantidad inicial").fill("200");
  await dialog.getByLabel("Unidad de compra").selectOption("g");
  await dialog.getByLabel("Costo total de adquisición").fill("79");
  await dialog.getByLabel("Proveedor").fill("SAMS");
  await dialog.getByLabel("Fecha de adquisición").fill("2026-12-01");
  const receipt = page.waitForRequest(r => r.url().endsWith("/api/ops") && r.method()==="POST");
  await dialog.getByRole("button", {name:"Guardar",exact:true}).click();
  await expect(dialog).toHaveCount(0);
  const initial = (await receipt).postDataJSON();
  expect((await op(initial.action,initial.payload)).ok()).toBe(true);
  await page.reload();
  const card = page.locator(".op-panel").filter({has:page.getByRole("heading",{name:"Aceitunas negras",exact:true})});
  await expect(card.locator(".op-stock strong")).toHaveText("200 g");
  await expect(card).toContainText("$0.395");
  await expect(card).toContainText("$11.85");
  await expect(card).toContainText("6 porciones por presentación · 20 g restantes");
  const opened = await read();
  expect(opened.expenses.length).toBe(before.expenses.length);
  expect(opened.purchases.length).toBe(before.purchases.length);
  expect(opened.movements.filter(m => m.id === initial.payload.requestId)).toHaveLength(1);
  expect(opened.ingredients.find(i => i.id === olive.id)).toMatchObject({
    stock:200, unitCost:39.5, supplier:"SAMS", purchaseDate:"2026-12-01",
  });
  const related = before.recipes.filter(r => r.items.some(i => i.ingredientId === olive.id));
  expect(related.length).toBeGreaterThan(0);
  for (const r of related) {
    const grams = r.items.filter(i => i.ingredientId === olive.id).reduce((n,i)=>n+i.quantity,0);
    const changed = opened.recipes.find(n=>n.productId===r.productId)!;
    expect(changed.partialCost-r.partialCost).toBeCloseTo(grams*(39.5-olive.unitCost!),0);
  }
  expect(opened.products.map(p=>p.price)).toEqual(before.products.map(p=>p.price));
  await page.getByRole("button", {name:"Registrar compra",exact:true}).click();
  await dialog.getByLabel("Insumo").selectOption(olive.id);
  await dialog.getByLabel("Cantidad comprada").fill("200");
  await dialog.getByLabel("Unidad de compra").selectOption("g");
  await dialog.getByLabel("Precio total de compra").fill("79");
  await dialog.getByLabel("Proveedor").fill("SAMS");
  await dialog.getByLabel("Fecha de compra").fill("2026-12-01");
  const sent = page.waitForRequest(r => r.url().endsWith("/api/ops") && r.method()==="POST");
  await dialog.getByRole("button",{name:"Registrar compra"}).click();
  await expect(dialog).toHaveCount(0);
  const purchase = (await sent).postDataJSON();
  expect((await op(purchase.action,purchase.payload)).ok()).toBe(true);
  expect((await op(purchase.action,{...purchase.payload, price:100})).status()).toBe(409);
  const after = await read();
  expect(after.ingredients.find(i=>i.id===olive.id)?.stock).toBe(400);
  expect(after.expenses.filter(e=>e.id===purchase.payload.requestId)).toMatchObject([{amount:7900,date:"2026-12-01"}]);
  expect(after.purchases.filter(p=>p.id===purchase.payload.requestId)).toHaveLength(1);
  expect(after.movements.filter(m=>m.id===purchase.payload.requestId)).toHaveLength(1);
  await page.getByRole("button",{name:"Registrar movimiento"}).click();
  await dialog.getByLabel("Insumo").selectOption(olive.id);
  await dialog.getByLabel("Cantidad (g)").fill("401");
  await dialog.getByLabel("Motivo del movimiento").fill("Prueba de disponibilidad");
  await dialog.getByRole("button",{name:"Guardar",exact:true}).click();
  await expect(dialog.getByRole("alert")).toHaveText("Existencias insuficientes o reservadas.");
});
