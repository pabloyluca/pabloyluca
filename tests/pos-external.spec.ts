import { expect, test } from "@playwright/test";
import type { AdminData } from "../lib/contracts";

test("captura Rappi en el POS y muestra el folio y las dos pizzas en cocina", async ({page, context}) => {
  const login = await page.request.post("/api/auth/login", {form: {
    email: process.env.SANDBOX_ADMIN_EMAIL!, password: process.env.SANDBOX_ADMIN_PASSWORD!,
  }, maxRedirects: 0});
  expect(login.headers().location).toContain("/admin");
  const read = async (): Promise<AdminData> => (await page.request.get("/api/admin")).json();
  const write = (action: string, payload: object) => page.request.post("/api/ops", {data: {action, payload}});
  const before = await read();
  expect((await write("settings.save", {open: true})).ok()).toBe(true);
  try {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto("/admin?section=pos");
    const ticket = page.locator(".pos-ticket");
    await expect(ticket.getByLabel("Origen")).toHaveValue("direct");
    await ticket.getByLabel("Origen").selectOption("rappi");
    await expect(ticket.getByLabel("Método de pago")).toHaveCount(0);
    await page.getByRole("button", {name: "Agregar Pepperoni", exact: true}).click();
    await ticket.getByRole("button", {name: "Añadir una Pepperoni"}).click();
    await ticket.getByLabel("Folio externo").fill("rappi-qa-12");
    await ticket.getByLabel("Importe bruto (MXN)").fill("230.75");
    await ticket.getByLabel("Comisión de plataforma (MXN)").fill("40.50");
    await expect(ticket.getByText("$190.25", {exact: true})).toBeVisible();
    await expect(ticket.getByText("Plataforma externa", {exact: true})).toBeVisible();
    await ticket.getByRole("button", {name: "REGISTRAR Y ENVIAR A COCINA"}).click();
    await expect(ticket.getByRole("status")).toContainText("Pendiente de liquidación");
    await expect(ticket.getByLabel("Origen")).toHaveValue("direct");

    const after = await read();
    const order = after.orders.find(o => o.externalPos?.folio === "RAPPI-QA-12");
    expect(order).toMatchObject({total: 23075, externalCommission: 4050, paymentStatus: "external_pending_settlement"});
    expect(after.sales.filter(s => !before.sales.some(previous => previous.id === s.id)))
      .toMatchObject([{channel: "rappi", fee: 4050, gross: 23075, units: 2}]);
    const kitchen = await context.newPage();
    await kitchen.goto("/kitchen");
    const card = kitchen.locator(".kds-order").filter({hasText: "RAPPI-QA-12"});
    await expect(card.getByRole("timer")).toHaveCount(2);
    await kitchen.close();
  } finally {
    await write("settings.save", {open: before.settings.open});
  }
});
