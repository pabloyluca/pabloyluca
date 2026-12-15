import { test, expect } from "@playwright/test";
import { continueWithoutDessert } from "./checkout-ui/delivery";
import type { AdminData } from "../lib/contracts";

test("cocina sincronizada y administración fuera de turno", async ({ page, browser, baseURL }) => {
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  const login = await page.request.post("/api/auth/login", {
    form: { email: process.env.SANDBOX_OWNER_EMAIL!, password: process.env.SANDBOX_OWNER_PASSWORD! },
    maxRedirects: 0,
  });
  expect(login.headers().location).toBe("/admin");
  const read = async (): Promise<AdminData> => (await page.request.get("/api/admin")).json();
  const op = async (action: string, payload: object) => {
    const result = await page.request.post("/api/ops", { data: { action, payload } });
    expect(result.ok(), await result.text()).toBeTruthy();
  };
  const before = await read();
  const fish = before.ingredients.find(i => i.id === "00000000-0000-4000-8002-000000000007")!;
  const olive = before.ingredients.find(i => i.name === "Aceitunas negras")!;
  const pizza = before.products.find(p => p.name === "Pepperoni")!;
  const customer = await browser.newPage({ baseURL });
  try {
    await op("settings.save", { open: false });
    if (fish.stock) await op("movement.create", {
      ingredientId: fish.id, type: "adjustment", quantity: -fish.stock, reason: "Agotado de prueba",
    });
    await page.goto("/admin?section=finance", { waitUntil: "domcontentloaded" });
    await Promise.all([
      customer.waitForResponse(r => r.url().endsWith("/api/menu")),
      customer.goto("/pizza-mia", { waitUntil: "domcontentloaded" }),
    ]);
    const badge = customer.locator(".pl-badge");
    const add = customer.getByRole("button", { name: "Agregar Pepperoni", exact: true });
    const soldOut = customer.getByRole("button", { name: "Agregar Tonno", exact: true });
    await expect(badge).toContainText("Cocina cerrada");
    await expect(add).toBeDisabled();
    await page.getByRole("button", { name: "Registrar gasto" }).click();
    const form = page.getByRole("dialog");
    await form.getByLabel("Concepto").fill("Servicio de prueba");
    await form.getByLabel("Categoría").selectOption("services");
    await form.getByLabel("Importe (MXN)").fill("25");
    const receipt = Buffer.from("%PDF-1.4\n% comprobante local\n%%EOF");
    await form.locator('input[type=file]').setInputFiles({ name: "ticket.pdf", mimeType: "application/pdf", buffer: receipt });
    await form.getByRole("button", { name: "Guardar cambios", exact: true }).click();
    await expect(form).toHaveCount(0);
    const expense = (await read()).expenses.find(e => e.name === "Servicio de prueba")!;
    expect(expense.amount).toBe(2500);
    expect(await (await page.request.get(expense.receipt)).body()).toEqual(receipt);
    await op("purchase.create", { ingredientId: olive.id, quantity: 100, unit: "g", price: 4200 });
    const closed = await read();
    expect(closed.settings.open).toBe(false);
    expect(closed.ingredients.find(i => i.id === olive.id)?.stock).toBe(olive.stock + 100);
    const toggle = page.locator(".op-kitchenswitch");
    await toggle.click();
    await expect(badge).toContainText("Estamos horneando");
    await expect(add).toBeEnabled();
    await expect(soldOut).toBeDisabled();
    await add.click();
    await customer.getByRole("button", { name: /Agregar al carrito/ }).click();
    await customer.getByRole("button", { name: "Carrito (1)", exact: true }).click();
    await continueWithoutDessert(customer);
    const pay = customer.getByRole("button", { name: /Continuar al pago de prueba/ });
    await expect(pay).toBeEnabled();
    expect((await read()).expenses.some(e => e.id === expense.id)).toBe(true);
    await expect(toggle).toContainText("Cocina abierta");
    await toggle.click();
    await expect(badge).toContainText("Cocina cerrada");
    await expect(pay).toBeDisabled();
    await expect(customer.getByText(/La cocina está cerrada. Conservaremos/)).toBeVisible();
    const order = await customer.request.post("/api/checkout", {
      headers: { "idempotency-key": crypto.randomUUID() },
      data: { mode: "pickup", name: "Cliente local", phone: "9985551234", items: [{ productId: pizza.id, quantity: 1 }] },
    });
    expect(order.status()).toBe(409);
    expect((await order.json()).error).toContain("cocina está cerrada");
    expect((await read()).orders).toHaveLength(before.orders.length);
  } finally {
    await customer.close();
    if (fish.stock) await op("movement.create", {
      ingredientId: fish.id, type: "adjustment", quantity: fish.stock, reason: "Restaurar prueba",
    });
    await op("settings.save", { open: before.settings.open });
  }
});
