import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

test("Studio · permisos, fotos, orden, precio, métricas y restauración", async ({ page, browser, baseURL }, info) => {
  if (baseURL !== "http://127.0.0.1:3248") throw Error("Se requiere el sandbox de Studio.");
  const evidence = process.env.PL_MIA_SCREENSHOTS || info.outputPath("capturas");
  await mkdir(evidence, { recursive: true });
  expect((await page.request.get("/api/admin/pizza-mia")).status()).toBe(401);
  const kitchen = await browser.newPage({ baseURL });
  await kitchen.request.post("/api/auth/login", { form: {
    email: process.env.SANDBOX_KITCHEN_EMAIL!, password: process.env.SANDBOX_KITCHEN_PASSWORD!,
  }, maxRedirects: 0, maxRetries: 2 });
  expect((await kitchen.request.get("/api/admin/pizza-mia")).status()).toBe(403);
  expect((await kitchen.request.post("/api/ops", {
    data: { action: "mia.restore", payload: { revision: 0 } },
  })).status()).toBe(403);
  await kitchen.close();

  const login = await page.request.post("/api/auth/login", { form: {
    email: process.env.SANDBOX_OWNER_EMAIL!, password: process.env.SANDBOX_OWNER_PASSWORD!,
  }, maxRedirects: 0, maxRetries: 2 });
  expect(login.headers().location).toContain("/admin");
  await page.goto("/admin?section=cms");
  await page.getByRole("button", { name: "PIZZA MIA Studio" }).click();
  const studio = page.getByRole("region", { name: "PIZZA MIA Studio" });
  const item = studio.getByRole("region", { name: "Pepperoni" });
  await expect(studio).toBeVisible();
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await studio.evaluate(async root => {
      await Promise.all([...root.querySelectorAll("img")].map(img => img.decode()));
      await document.fonts.ready;
      await Promise.all(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished.catch(() => {})));
    });
    if (width === 390) await studio.evaluate(el => el.scrollIntoView({ block:"start" }));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: join(evidence, "cms-" + width + ".png") });
    await item.evaluate(el => el.scrollIntoView({ block: "start" }));
    await page.screenshot({ path: join(evidence, "cms-ingredientes-" + width + ".png") });
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await item.getByLabel("Mitad", { exact: true }).fill("11.90");
  await item.getByLabel("Gramos", { exact: true }).fill("36.37");
  await item.getByRole("button", { name: "Bajar Pepperoni" }).click();
  await item.getByLabel("Cambiar foto de Pepperoni").setInputFiles("public/media/mia/pepperoni.webp");
  await studio.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(studio.getByText("Cambios guardados.")).toBeVisible();
  const menu = async () => (await page.request.get("/api/menu")).json();
  const config = (await menu()).mia;
  expect(config.ingredients[1].key).toBe("pepperoni");
  expect(config.ingredients[1].halfPrice).toBe(1190);
  expect(config.ingredients[1].asset).toContain("/api/files/product-");
  expect(config.ingredients[1].grams).toBeUndefined();
  expect((await (await page.request.get("/api/admin")).json()).mia.config.ingredients[1].grams).toBe(36.37);

  await studio.getByRole("button", { name: "Resultados" }).click();
  await expect(studio.getByText("Últimos 30 días · Pedidos web")).toBeVisible();
  await studio.getByRole("button", { name: "Volver al editor" }).click();
  page.once("dialog", dialog => dialog.accept());
  await studio.getByRole("button", { name: "Restaurar portada anterior" }).click();
  await expect(studio.getByText("Portada anterior restaurada.")).toBeVisible();
  expect((await menu()).mia).toBeUndefined();
});
