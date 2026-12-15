import { expect, test } from "@playwright/test";
import type { AdminData } from "../lib/contracts";

test("Masa física y vendible en inventario, Overview, POS y tienda", async ({
  page,
  browser,
  baseURL,
}) => {
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  const owner = await browser.newPage({ baseURL });
  const customer = await browser.newPage({ baseURL });
  for (const [role, tab] of [
    ["ADMIN", page],
    ["OWNER", owner],
  ] as const) {
    const login = await tab.request.post("/api/auth/login", {
      form: {
        email: process.env[`SANDBOX_${role}_EMAIL`]!,
        password: process.env[`SANDBOX_${role}_PASSWORD`]!,
      },
      maxRedirects: 0,
    });
    expect(login.headers().location).toContain("/admin");
  }
  const read = async (): Promise<AdminData> =>
    (await page.request.get("/api/admin")).json();
  const op = async (action: string, payload: object) =>
    page.request.post("/api/ops", { data: { action, payload } });
  const first = (await read()).dough[0];
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86400000).toISOString();
  const change = {
    id: first.id,
    revision: first.revision,
    preparedAt: day(-4),
    fermentStart: day(-4),
    expiresAt: day(-1),
    fermentHours: 6,
    status: "ready",
    movement: "adjustment",
    quantity: 9,
    reason: "Conteo en entorno local",
  };
  expect(
    (
      await owner.request.post("/api/ops", {
        data: { action: "dough.edit", payload: change },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await op("settings.save", {
        open: false,
        directEnabled: true,
        limitDough: true,
      })
    ).ok(),
  ).toBe(true);
  expect((await op("dough.edit", { ...change, reason: "" })).ok()).toBe(false);
  const update = await op("dough.edit", change);
  expect(update.ok(), await update.text()).toBe(true);
  expect((await op("dough.edit", change)).status()).toBe(409);
  const expired = (await read()).dough[0];
  expect(expired).toMatchObject({
    effectiveStatus: "expired",
    remaining: 9,
    available: 0,
    held: first.held,
    used: first.used,
  });
  await page.goto("/admin");
  const indicator = page.locator(".op-dough-link");
  await expect(indicator.locator("strong")).toHaveText("0");
  await indicator.click();
  const batch = page.locator(".op-batch").filter({ hasText: "Caducado" });
  await expect(batch).toBeFocused();
  await expect(batch).toContainText("Existencia física9");
  await expect(batch).toContainText("Disponibles para venta0");
  await expect(batch).not.toContainText("Listas");
  await owner.goto(page.url());
  await expect(owner.locator(".op-batch")).toBeVisible();
  await expect(owner.getByRole("button", { name: /Editar lote/ })).toHaveCount(
    0,
  );
  const pos = await page.context().newPage();
  await pos.goto("/admin?section=pos");
  await customer.goto("/pizza-mia");
  const pepperoni = (p: typeof page) =>
    p.getByRole("button", { name: "Agregar Pepperoni", exact: true });
  await page.locator(".op-kitchenswitch").click();
  await expect(customer.locator(".pl-badge")).toContainText(
    "Estamos horneando",
  );
  for (const tab of [pos, customer]) {
    await expect(pepperoni(tab)).toBeDisabled();
    await expect(
      tab.locator("article").filter({ has: pepperoni(tab) }),
    ).toContainText("Agotada");
  }
  const edit = page.getByRole("button", { name: /Editar lote/ });
  const form = page.getByRole("dialog");
  const save = async () => {
    await form
      .getByLabel("Justificación del cambio")
      .fill("Verificación local de la captura");
    await form.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(form).toHaveCount(0);
  };
  await edit.click();
  await form
    .getByLabel("Caducidad (Cancún)")
    .fill(day(1).slice(0, 10) + "T23:30");
  await form.getByLabel("Fermentación (horas)").fill("7");
  await form.getByLabel("Movimiento de masa").selectOption("waste");
  await form.getByLabel("Bolas a descartar").fill("2");
  await save();
  for (const tab of [pos, customer]) await expect(pepperoni(tab)).toBeEnabled();
  const current = await read();
  expect(current.dough[0]).toMatchObject({
    available: 7,
    remaining: 7,
    waste: 2,
    fermentHours: 7,
    used: first.used,
    held: first.held,
  });
  expect(
    current.movements.some(
      (m) => m.batchId === first.id && m.type === "waste" && m.quantity === -2,
    ),
  ).toBe(true);
  await owner.goto("/admin?section=overview");
  await expect(owner.locator(".op-dough-link strong")).toHaveText("7");
  await edit.click();
  await form.getByLabel("Movimiento de masa").selectOption("waste");
  await form.getByLabel("Bolas a descartar").fill("7");
  await save();
  await expect(owner.locator(".op-dough-link strong")).toHaveText("0");
  for (const tab of [pos, customer])
    await expect(pepperoni(tab)).toBeDisabled();
  expect((await read()).dough[0]).toMatchObject({
    remaining: 0,
    available: 0,
    waste: 9,
    status: "waste",
  });
  await page.locator(".op-kitchenswitch").click();
  await expect(customer.locator(".pl-badge")).toContainText("Cocina cerrada");
  await Promise.all([owner.close(), customer.close(), pos.close()]);
});
