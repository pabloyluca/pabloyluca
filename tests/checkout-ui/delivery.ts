import { expect, type Page } from "@playwright/test";

export async function continueWithoutDessert(page: Page) {
  await page.getByRole("button", { name: /Continuar a entrega/ }).click();
  const offer = page.getByRole("dialog", { name: "¿Un postrecito?", exact: true });
  await expect(offer).toBeVisible();
  await offer.getByRole("button", { name: "Continuar sin postre", exact: true }).click();
  await expect(offer).toBeHidden();
}
