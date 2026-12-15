import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { initialHero } from "../lib/hero";

test("la portada conserva la composición y permite guardar, publicar y restaurar en el CMS", async ({
  page, browser, baseURL,
}, testInfo) => {
  if (!baseURL || new URL(baseURL).hostname !== "127.0.0.1") throw Error("Se requiere el sandbox local.");
  const evidence = process.env.PL_HERO_SCREENSHOTS || testInfo.outputPath("capturas");
  await mkdir(evidence, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/pizza-mia");
  const hero = page.getByRole("region", { name: "Portada de Pablo & Luca" });
  const menu = () => page.request.get("/api/menu").then(r => r.json());
  const original = await menu();
  for (const [name, width, height] of [["desktop", 1440, 1000], ["movil", 390, 844]] as const) {
    await page.setViewportSize({ width, height });
    const image = hero.locator("img");
    await image.evaluate(async (el: HTMLImageElement) => { await el.decode(); await document.fonts.ready; });
    await expect(hero.getByRole("heading")).toHaveText(initialHero.title);
    const frame = await hero.boundingBox();
    expect(frame!.width / frame!.height).toBeCloseTo(2, 2);
    const copy = await hero.locator(".campaign-copy").boundingBox();
    expect(copy!.y).toBeGreaterThan(frame!.y + frame!.height * 0.40);
    expect(copy!.y + copy!.height).toBeLessThan(frame!.y + frame!.height * 0.66);
    await page.screenshot({ path: join(evidence, name + ".png") });
  }

  const staff = await browser.newPage({ baseURL, viewport: { width: 1512, height: 1050 } });
  const login = await staff.request.post("/api/auth/login", { form: {
    email: process.env.SANDBOX_OWNER_EMAIL!, password: process.env.SANDBOX_OWNER_PASSWORD!,
  }, maxRedirects: 0 });
  expect(login.headers().location).toContain("/admin");
  async function openEditor(p: Page) {
    await p.goto("/admin?section=cms");
    await p.getByRole("button", { name: "Banners / Home" }).click();
  }
  await openEditor(staff);
  const editor = staff.getByRole("region", { name: "Editor de portada" });
  const button = (name: string) => editor.getByRole("button", { name, exact: true });
  await editor.locator("img").first().evaluate(async (el: HTMLImageElement) => { await el.decode(); await document.fonts.ready; });
  await editor.screenshot({ path: join(evidence, "editor-cms.png") });

  const campaign = "Portada de prueba";
  await editor.getByLabel("Texto principal", { exact: true }).fill(campaign);
  await expect(editor.locator(".campaign-title")).toHaveText([campaign, campaign]);
  await button("Diseño").click();
  await editor.getByLabel("Tipografía").selectOption("serif");
  await editor.getByRole("slider", {name:"Posición vertical"}).press("ArrowRight");
  await button("Imágenes").click();
  await editor.getByLabel("Imagen móvil", { exact: true }).setInputFiles("public/media/hero-artesanal-780.webp");
  await expect(editor.getByRole("status")).toHaveText("Imagen lista en la vista previa.");
  await button("Botón").click();
  await editor.getByLabel("Mostrar botón").check();
  await button("Guardar borrador").click();
  await expect(editor.getByRole("status")).toHaveText("Borrador guardado.");
  expect(JSON.stringify((await menu()).settings)).not.toContain(campaign);
  await openEditor(staff);
  await expect(editor.getByLabel("Texto principal", { exact: true })).toHaveValue(campaign);
  await button("Publicar portada").click();
  await expect(editor.getByRole("status")).toHaveText("Portada publicada.");
  await page.reload();
  await expect(hero.getByRole("heading")).toHaveText(campaign);
  await expect(hero.getByRole("link")).toHaveAttribute("href", "#menu");
  expect(await hero.locator("img").evaluate((img: HTMLImageElement) => img.currentSrc)).toContain("/api/files/product-");
  const published = await menu();
  expect(published.settings.hero.font).toBe("serif");
  expect(published.settings.hero.y).toBe(54);
  expect(published.settings.heroVersions).toBeUndefined();
  expect(published.products).toEqual(original.products);
  expect(published.settings.open).toBe(original.settings.open);
  const stale = await staff.request.post("/api/ops", {data:{action:"hero.restore",payload:{revision:0}}});
  expect(stale.status()).toBe(409);
  await button("Restaurar versión anterior").click();
  await expect(editor.getByRole("status")).toHaveText("Versión anterior restaurada.");
  await page.reload();
  await expect(hero.getByRole("heading")).toHaveText(initialHero.title);
  expect((await menu()).settings.hero).toEqual(initialHero);
  await staff.close();
});
