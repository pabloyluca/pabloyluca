import { expect, test } from "@playwright/test";

test("el CMS publica y oculta la franja debajo de la portada", async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  if (!baseURL || new URL(baseURL).hostname !== "127.0.0.1")
    throw Error("Se requiere el sandbox local.");
  await request.post("/api/auth/login", {
    form: {
      email: process.env.SANDBOX_OWNER_EMAIL!,
      password: process.env.SANDBOX_OWNER_PASSWORD!,
    },
  });
  const { settings } = await (await request.get("/api/admin")).json();
  const staff = await browser.newPage({
    baseURL,
    storageState: await request.storageState(),
  });
  const message = "HOY MARTES DE 3PM A 10PM";
  try {
    await staff.goto("/admin?section=cms");
    await staff.getByRole("button", { name: "Banners / Home" }).click();
    const field = staff.getByLabel("Franja debajo de la portada");
    const save = async (text: string) => {
      await field.fill(text);
      const response = staff.waitForResponse("**/api/ops");
      await staff.getByRole("button", { name: "Guardar cambios" }).click();
      expect((await response).ok()).toBeTruthy();
      await page.goto("/pizza-mia");
    };
    await save(message);
    const banner = page.locator(".campaign-hero + .pl-banner");
    await expect(banner).toHaveText(message);
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(banner).toBeInViewport();
    expect(await banner.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await save("   ");
    await expect(page.locator(".pl-banner")).toHaveCount(0);
  } finally {
    await request.post("/api/ops", {
      data: { action: "settings.save", payload: { banner: settings.banner } },
    });
    await staff.close();
  }
});
