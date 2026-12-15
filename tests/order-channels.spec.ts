import { expect, test } from "@playwright/test";
import type { Menu } from "../lib/contracts";

for (const [width, height] of [[390, 844], [1440, 900]]) {
  test(`Portada y regreso desde la tienda · ${width}px`, async ({ page, request }) => {
    await page.setViewportSize({ width, height });
    const menu: Menu = await (await request.get("/api/menu")).json();
    const rappi = menu.commercial?.platforms.find(channel => channel.id === "rappi");
    expect(rappi?.url).toMatch(/^https:\/\//);

    await page.goto("/");
    const direct = page.locator(".order-direct");
    const external = page.locator(".order-rappi");
    await expect(direct).toBeVisible();
    await expect(direct).toHaveAttribute("href", "/pizza-mia");
    await expect(external).toBeVisible();
    await expect(external).toHaveAttribute("href", rappi!.url);

    await direct.click();
    await expect(page).toHaveURL("/pizza-mia");
    await expect(page.locator(".pl-store")).toBeVisible();
    await page.locator('.pl-store header a[href="/"]').click();
    await expect(page).toHaveURL("/");
    await expect(direct).toBeVisible();
  });
}

test("Los enlaces anteriores al menú conservan consulta y sección", async ({ page }) => {
  await page.goto("/?origen=qr#menu");
  await expect(page).toHaveURL("/pizza-mia?origen=qr#menu");
  await expect(page.locator(".pl-store #menu")).toBeVisible();
});
