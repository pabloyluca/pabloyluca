import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { defaultCard, originalCard } from "../lib/social-card";

test("tarjeta social, permisos, publicación y restauración desde el CMS", async ({ browser, page, baseURL }) => {
  const noJs = await browser.newContext({ baseURL, javaScriptEnabled: false, userAgent: "WhatsApp/2.24" });
  const crawler = await noJs.newPage();
  expect((await crawler.goto("/"))?.status()).toBe(200);
  const head = crawler.locator("head");
  await expect(crawler).toHaveTitle(originalCard.title);
  await expect(head.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://www.pabloyluca.com");
  await expect(head.locator('meta[name="description"]')).toHaveAttribute("content", originalCard.description);
  await expect(head.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
  const imageURL = "https://www.pabloyluca.com" + defaultCard.image;
  const tags = {
    "og:title": defaultCard.title, "og:description": defaultCard.description, "og:image": imageURL,
    "og:image:secure_url": imageURL, "og:image:type": "image/jpeg", "og:image:width": "1200",
    "og:image:height": "630", "og:image:alt": defaultCard.alt, "og:url": "https://pabloyluca.com",
    "og:type": "website", "og:locale": "es_MX", "og:site_name": "Pablo & Luca",
    "twitter:card": "summary_large_image", "twitter:title": defaultCard.title,
    "twitter:description": defaultCard.description, "twitter:image": imageURL, "twitter:image:alt": defaultCard.alt,
  };
  for (const [key, value] of Object.entries(tags)) {
    const tag = head.locator(`meta[${key.startsWith("og:") ? "property" : "name"}="${key}"]`);
    await expect(tag).toHaveCount(1);
    await expect(tag).toHaveAttribute("content", value);
  }
  async function publicImage(path: string) {
    const res = await noJs.request.get(path, { maxRedirects: 0 });
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("image/jpeg");
    const bytes = await res.body();
    expect(bytes.length).toBeLessThan(300000);
    expect(await sharp(bytes).metadata()).toMatchObject({ width: 1200, height: 630, format: "jpeg" });
  }
  await publicImage(defaultCard.image);
  const cms = "/admin/seo-social", api = "/api/admin/seo-social";
  expect((await noJs.request.post(api)).status()).toBe(401);
  expect((await noJs.request.get(cms, { maxRedirects: 0 })).headers().location).toContain("/login");
  for (const role of ["OWNER", "KITCHEN", "ADMIN"]) {
    const res = await page.request.post("/api/auth/login", { form: {
      email: process.env["SANDBOX_" + role + "_EMAIL"]!, password: process.env["SANDBOX_" + role + "_PASSWORD"]!,
    }, maxRedirects: 0 });
    expect(res.headers().location).toBe(role === "KITCHEN" ? "/kitchen" : "/admin");
    if (role !== "ADMIN") {
      expect((await page.request.post(api)).status()).toBe(403);
      expect((await page.request.get(cms, { maxRedirects: 0 })).headers().location).toBe("/kitchen");
    }
  }
  await page.goto("/admin?section=cms");
  await page.getByRole("link", { name: "SEO & Social Sharing" }).click();
  const preview = page.getByRole("region", { name: "Vista previa de la tarjeta" });
  await page.getByLabel("Título", { exact: true }).fill("Publicación de prueba");
  await page.getByRole("textbox", { name: "Descripción", exact: true }).fill("Descripción del sandbox");
  await page.getByLabel("Texto alternativo").fill("Pizza del sandbox");
  await page.getByLabel("Imagen Open Graph").setInputFiles("public" + defaultCard.image);
  await expect(preview.getByText("Publicación de prueba")).toBeVisible();
  await expect(preview.getByRole("img")).toHaveAttribute("src", /^blob:/);
  await page.getByRole("button", { name: "Publicar tarjeta" }).click();
  await expect(page.getByRole("status")).toHaveText("Tarjeta publicada.");
  await page.reload();
  await expect(page.getByLabel("Título", { exact: true })).toHaveValue("Publicación de prueba");
  await crawler.reload();
  await expect(head.locator('meta[property="og:title"]')).toHaveAttribute("content", "Publicación de prueba");
  await expect(head.locator('meta[name="twitter:image:alt"]')).toHaveAttribute("content", "Pizza del sandbox");
  const uploaded = new URL((await head.locator('meta[property="og:image"]').getAttribute("content"))!);
  expect(uploaded.pathname).toMatch(/^\/social\/imagen\/[0-9a-f]{64}\.jpg$/);
  await publicImage(uploaded.pathname + uploaded.search);
  expect((await page.request.post(api, { multipart: { base: "0", restore: "-1" } })).status()).toBe(409);
  await page.getByRole("combobox").selectOption("-1");
  await page.getByRole("button", { name: "Restaurar y publicar" }).click();
  await expect(page.getByRole("status")).toHaveText("Versión restaurada y publicada.");
  await crawler.reload();
  await expect(head.locator('meta[property="og:title"]')).toHaveAttribute("content", originalCard.title);
  await expect(head.locator('meta[property="og:image"]')).toHaveAttribute("content", /og-pabloyluca-v21\.jpg\?v=/);
  await expect(head.locator('meta[property="og:description"]')).toHaveAttribute("content", originalCard.description);
  await noJs.close();
});
