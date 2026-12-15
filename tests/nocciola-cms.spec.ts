import { test, expect } from "@playwright/test";

test("CMS · La Nocciola conserva la venta pausada, la campaña y el acceso al recetario", async ({ page, baseURL }) => {
  if (!baseURL || new URL(baseURL).hostname !== "127.0.0.1") throw Error("Solo sandbox local.");
  const login = await page.request.post("/api/auth/login", {
    form: { email: process.env.SANDBOX_OWNER_EMAIL!, password: process.env.SANDBOX_OWNER_PASSWORD! },
    maxRedirects: 0,
  });
  expect(login.headers().location).toContain("/admin");
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/admin?section=cms");
  await page.getByRole("button", {name: "Editar La Nocciola", exact: true}).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByLabel("Precio de venta (MXN)")).toHaveValue("149");
  await expect(drawer.getByLabel("Mostrar indicador NUEVA")).toBeChecked();
  await expect(drawer.getByLabel("Disponible en la tienda")).not.toBeChecked();
  await expect(drawer.getByLabel("Modificador de queso")).toHaveCount(0);
  for (const alt of ["Foto del producto", "Imagen promocional"]) {
    await expect.poll(() => drawer.getByAltText(alt).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  }
  await page.screenshot({path: "docs/qa/nocciola-cms.png"});
  await drawer.getByLabel("Disponible en la tienda").check();
  const confirmation = drawer.getByLabel(/Confirmo las existencias/);
  await expect(confirmation).toHaveAttribute("required", "");
  await drawer.getByRole("button", {name: "Guardar cambios"}).click();
  await expect(confirmation).toBeFocused();
  await drawer.getByRole("button", {name: "Cancelar"}).click();
  await page.getByRole("button", {name: "Editar receta de La Nocciola"}).click();
  await expect(drawer.getByText(/Valida los gramajes/)).toBeVisible();
  await expect(drawer.getByLabel("Cantidad")).toHaveCount(5);
  await expect(drawer.getByLabel(/Receta completa/)).not.toBeChecked();
  await expect(drawer.getByLabel("Costos pendientes de validación")).toBeChecked();
});
