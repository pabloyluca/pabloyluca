import { expect, type Page } from "@playwright/test";

export async function continueWithoutDessert(page: Page) {
  await page.getByRole("button", { name: /Continuar a entrega/ }).click();
  await expect(page.getByRole("dialog", { name: "Entrega y pago", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "¿Un postrecito?" })).toHaveCount(0);
}
