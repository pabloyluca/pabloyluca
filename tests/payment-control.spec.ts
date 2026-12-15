import { expect, test, type Page } from "@playwright/test";
import type { PaymentControlData } from "../lib/checkout-types";

const api = "/api/admin/checkout";
const settings = "/admin?section=settings";
const onlyMp = { express: false, apple_pay: false, google_pay: false, link: false, brick: true };
const withWallets = { express: true, apple_pay: true, google_pay: true, link: true, brick: true };

async function login(page: Page, role: "KITCHEN" | "ADMIN" | "OWNER") {
  const result = await page.request.post("/api/auth/login", {
    form: {
      email: process.env["SANDBOX_" + role + "_EMAIL"]!,
      password: process.env["SANDBOX_" + role + "_PASSWORD"]!,
    },
    maxRedirects: 0,
  });
  expect(result.headers().location).toBe(role === "KITCHEN" ? "/kitchen" : "/admin");
}

test("control de pagos · permisos, preferencias persistentes y retorno a Mercado Pago", async ({ page }) => {
  expect((await page.request.get(api)).status()).toBe(401);
  expect((await page.request.post(api, { data: onlyMp })).status()).toBe(401);
  await login(page, "KITCHEN");
  expect((await page.request.get(api)).status()).toBe(403);
  expect((await page.request.post(api, { data: onlyMp })).status()).toBe(403);
  await login(page, "OWNER");
  const original = await page.request.get(api);
  expect(original.ok()).toBeTruthy();
  const initial: PaymentControlData = await original.json();
  expect(JSON.stringify(initial)).not.toMatch(/(?:sk|pk|rk)_(live|test)_|whsec_|APP_USR-|access_token/i);
  await login(page, "ADMIN");
  expect((await page.request.post(api, {
    data: onlyMp, headers: { origin: "https://example.invalid" },
  })).status()).toBe(403);
  const blocked = await page.request.post(api, { data: { ...onlyMp, brick: false } });
  expect(blocked.status()).toBeGreaterThanOrEqual(400);
  expect(blocked.status()).toBeLessThan(500);
  const read = async (): Promise<PaymentControlData> => (await page.request.get(api)).json();
  expect((await read()).flags).toEqual(initial.flags);
  try {
    expect((await page.request.post(api, { data: onlyMp })).ok()).toBeTruthy();
    await page.goto(settings);
    const panel = page.locator(".op-panel").filter({ has: page.getByRole("heading", { name: "Control de pagos" }) });
    const form = panel.getByRole("form", { name: "Preferencias de pago" });
    const save = form.getByRole("button", { name: "Guardar preferencias" });
    const rollback = form.getByRole("button", { name: "Volver solo a Mercado Pago" });
    await expect(panel.getByRole("heading", { name: "Stripe" })).toBeVisible();
    await expect(save).toBeDisabled();
    for (const name of ["Pago exprés", "Apple Pay", "Google Pay", "Link"]) {
      await form.getByRole("checkbox", { name, exact: true }).check();
    }
    await save.click();
    await expect(panel.getByRole("status")).toHaveText("Preferencias de pago guardadas.");
    expect((await read()).flags).toEqual(withWallets);
    await page.reload();
    await expect(form.locator("input:checked")).toHaveCount(5);
    await rollback.click();
    await expect(panel.getByRole("status")).toHaveText("Preferencias de pago guardadas.");
    await expect(rollback).toBeDisabled();
    expect((await read()).flags).toEqual(onlyMp);
    await expect(form.locator("input:checked")).toHaveCount(1);
    await expect(form.getByLabel("Tarjeta con Mercado Pago Brick")).toBeChecked();
  } finally {
    expect((await page.request.post(api, { data: initial.flags })).ok()).toBeTruthy();
  }
});

test("control de pagos móvil · cifras simuladas, abonos pendientes y revisión", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await login(page, "ADMIN");
  // Se sustituye sólo la lectura del panel para probar formatos y datos incompletos.
  await page.route("**/api/admin/checkout", async route => {
    const response = await route.fetch();
    const data: PaymentControlData = await response.json();
    data.funnel = { started: 10, completed: 6, abandoned: 3, seconds: 13, available: 8, selected: 7, attempts: 7, failed: 1, cancelled: 0 };
    data.sales = [
      { provider: "stripe", method: "apple_pay", device: "ios", count: 3, gross: 90000, refunded: 0, fee: 4000, net: 86000 },
      { provider: "stripe", method: "google_pay", device: "android", count: 3, gross: 90000, refunded: 0, fee: null, net: null },
    ];
    data.reviews = [{ number: "303", reason: "Aprobación tardía", provider: "stripe" }];
    data.transactions = [{ number: 304, paid: "2026-12-15T19:00:00Z", provider: "stripe", method: "apple_pay",
      gross: 13900, fee: null, net: null, refunded: 0, reconciliation: "Desglose pendiente" }];
    data.brickRequired = true;
    await route.fulfill({ response, json: data });
  });
  await page.goto(settings);
  await expect(page.getByText(/Pedido #303 · Stripe · Aprobación tardía/)).toBeVisible();
  await expect(page.getByLabel("Tarjeta con Mercado Pago Brick")).toBeDisabled();
  await page.getByText("Transacciones web por folio", {exact:true}).click();
  const payments = page.getByRole("region", {name:"Transacciones web por folio"});
  await expect(payments.getByRole("rowheader", {name:"#0304"})).toBeVisible();
  await expect(payments).toContainText("Apple Pay");
  await expect(payments).toContainText("Desglose pendiente");
  await expect(payments.getByText("Pendiente", {exact:true})).toHaveCount(2);
  expect(await payments.evaluate(element => element.getBoundingClientRect().right <= innerWidth)).toBeTruthy();
  await page.getByText("Conversión y ventas · Últimos 30 días").click();
  const table = page.getByRole("region", { name: "Ventas por método y dispositivo" });
  await expect(page.getByText("60 %", { exact: true })).toBeVisible();
  await expect(page.getByText("30 %", { exact: true })).toBeVisible();
  await expect(table.locator("tfoot").getByText("Pendiente")).toHaveCount(2);
  await expect(table.locator("tfoot")).toContainText("$1,800");
  expect(await table.evaluate(element => element.getBoundingClientRect().right <= innerWidth)).toBeTruthy();
});
