import { test, expect } from "@playwright/test";
import type { AdminData } from "../lib/contracts";

test("fichas candidatas, catálogo y margen de Salmone en la administración", async ({
  page,
  request,
  baseURL,
}) => {
  if (new URL(baseURL!).hostname !== "127.0.0.1")
    throw Error("Usar el sandbox local.");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/pizza-mia");
  const photos = page.locator("#menu .pl-product img, #le-dolci .pl-product img");
  await expect(photos).toHaveCount(12);
  await expect(page.locator("#le-dolci .pl-product img")).toHaveCount(1);
  for (const img of await photos.all()) {
    await img.scrollIntoViewIfNeeded();
    await expect
      .poll(() =>
        img.evaluate(
          (el: HTMLImageElement) => el.complete && el.naturalWidth > 0,
        ),
      )
      .toBe(true);
  }
  await page.locator("#menu").screenshot({ path: "docs/qa/serrano/catalogo.png" });
  const login = await page.request.post("/api/auth/login", {
    form: {
      email: process.env.SANDBOX_OWNER_EMAIL!,
      password: process.env.SANDBOX_OWNER_PASSWORD!,
    },
  });
  expect(login.ok()).toBe(true);
  await page.goto("/admin?section=recipes");
  await page
    .getByRole("button", { name: "Recetas madre", exact: true })
    .click();
  await page.getByLabel("Pizzas a producir").fill("6");
  await expect(
    page.getByText(/1,000 g de harina Selecta · 600 ml/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Simulador de rentabilidad" }).click();
  const panel = page
    .locator(".op-panel")
    .filter({
      has: page.getByRole("heading", { name: "Rentabilidad por pizza" }),
    });
  await expect(
    panel.getByRole("row").filter({ hasText: "Tonno" }),
  ).toContainText("$63.63");
  await expect(panel.getByRole("row").filter({hasText:"SERRANO"})).toContainText("$91.51");
  await page.setViewportSize({ width: 2480, height: 1000 });
  await panel.screenshot({ path: "docs/qa/serrano/costeo.png" });
  await page.getByRole("button", { name: "Recetario", exact: true }).click();
  await page
    .locator(".op-panel")
    .filter({
      has: page.getByRole("heading", { name: "Salmone", exact: true }),
    })
    .getByRole("button", { name: "Editar receta" })
    .click();
  const dialog = page.getByRole("dialog");
  const line = dialog
    .locator(".op-line-item")
    .filter({
      has: page
        .locator("select option:checked")
        .filter({ hasText: /^Salmón$/ }),
    });
  await line.getByLabel("Cantidad").fill("50");
  await expect(dialog.getByText(/Contribución directa estimada/)).toContainText(
    "$129.08",
  );
  await dialog.getByRole("button", { name: "Guardar cambios", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const ad: AdminData = await (await page.request.get("/api/admin")).json();
  const sal = ad.products.find((p) => p.name === "Salmone")!;
  const r = ad.recipes.find((r) => r.productId === sal.id)!;
  expect(r.partialCost).toBe(12993);
  expect(
    (await (await request.get("/api/menu")).json()).products.find(
      (p: { id: string }) => p.id === sal.id,
    ).price,
  ).toBe(sal.price);
  const salmon = ad.ingredients.find((i) => i.name === "Salmón")!;
  expect(
    (
      await page.request.post("/api/ops", {
        data: {
          action: "recipe.save",
          payload: {
            ...r,
            items: r.items.map((i) =>
              i.ingredientId === salmon.id ? { ...i, quantity: 40 } : i,
            ),
          },
        },
      })
    ).ok(),
  ).toBe(true);
});
