import { expect, test } from "@playwright/test";
import type { AdminData } from "../lib/contracts";

test("Mare e Monte conserva identidad y sincroniza catálogo, carrito, checkout y POS", async ({ page, request, baseURL }) => {
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  const key = "00000000-0000-4000-8001-000000000004";
  await request.post("/api/auth/login", {
    form: { email: process.env.SANDBOX_ADMIN_EMAIL!, password: process.env.SANDBOX_ADMIN_PASSWORD! },
    maxRedirects: 0,
  });
  const ops = (action: string, payload: object) => request.post("/api/ops", { data: { action, payload } });
  const admin = async (): Promise<AdminData> => (await request.get("/api/admin")).json();
  const initial = await admin();
  const recipe = initial.recipes.find(r => r.productId === key)!;
  expect(recipe.items).toHaveLength(9);
  expect(recipe.cost).toBe(13347);
  expect(initial.products.filter(p => p.id === key)).toHaveLength(1);
  expect((await ops("product.publishMareEMonte", { confirm: "Mare e Monte" })).ok()).toBe(true);
  expect((await ops("settings.save", { open: true, pickup: true })).ok()).toBe(true);
  try {
    await page.goto("/pizza-mia");
    const photo = page.getByRole("img", { name: "Mare e Monte", exact: true });
    await photo.scrollIntoViewIfNeeded();
    await expect.poll(() => photo.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(840);
    await page.getByRole("button", { name: "Personalizar Mare e Monte", exact: true }).click();
    await page.getByRole("button", { name: /Agregar al carrito/ }).click();
    await page.getByRole("button", { name: "Carrito (1)", exact: true }).click();
    await expect(page.locator(".pl-total dd")).toContainText("$269");
    const items = [{ productId: key, quantity: 1, removed: [], note: "" }];
    const checkout = await page.request.post("/api/checkout", {
      data: { name: "Prueba local", phone: "9985550101", email: "qa@example.test", mode: "pickup", expectedTotal: 26900, items },
      headers: { "Idempotency-Key": crypto.randomUUID() },
    });
    expect(checkout.status()).toBe(201);
    const sale = await ops("pos.charge", { method: "cash", collected: 26900, expectedSubtotal: 26900, items, requestId: crypto.randomUUID() });
    expect(sale.ok()).toBe(true);
    const after = await admin();
    expect(after.orders.find(o => o.channel === "pos")?.total).toBe(26900);
    expect(after.sales.some(s => s.gross === 26900 && s.cost === recipe.cost)).toBe(true);
    const kds = await (await request.get("/api/kitchen")).json();
    expect(JSON.stringify(kds)).toContain("Mare e Monte");
    const label = await request.post("/api/sandbox/print-agent", {
      headers: { authorization: "Bearer " + process.env.PL_QA_STUDIO_TOKEN },
      data: { action: "claim", labelStudio: true },
    });
    const { job } = await label.json();
    expect(job.payload.source).toBe("VENTA DIRECTA");
    expect(Buffer.from(job.payload.pdf, "base64").subarray(0, 4).toString()).toBe("%PDF");
  } finally {
    await ops("settings.save", { open: initial.settings.open, pickup: initial.settings.pickup });
  }
});
