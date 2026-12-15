import { test, expect } from "@playwright/test";
import { sandboxLabels } from "./labels";
import { createHmac, randomUUID } from "node:crypto";
import type { Menu } from "../../lib/contracts";

test("Checkout Pro · aprobación sin navegador, estados financieros, ERP, KDS y cola de impresión", async ({
  page,
  request,
}) => {
  await request.post("/api/auth/login", {
    form: {
      email: process.env.SANDBOX_OWNER_EMAIL!,
      password: process.env.SANDBOX_OWNER_PASSWORD!,
    },
    maxRedirects: 0,
  });
  const ops = async (action: string, payload: object) => {
    const res = await request.post("/api/ops", { data: { action, payload } });
    expect(res.ok(), await res.text()).toBeTruthy();
  };
  await ops("settings.save", {
    directEnabled: true,
    open: true,
    pickup: true,
    maxActiveUnits: 50,
    pickupMinutes: 25,
  });
  await request.post("/api/admin/pagos", {
    data: {
      action: "settings",
      input: {
        enabled: true,
        credit: true,
        debit: true,
        opens: "00:00",
        closes: "00:00",
        weekdays: [0, 1, 2, 3, 4, 5, 6],
      },
    },
  });
  const menu: Menu = await (await request.get("/api/menu")).json();
  const p = menu.products.find((p) => p.available && p.canSwap)!;
  const data = {
    items: [
      {
        productId: p.id,
        quantity: 2,
        cheese: "vegan",
        removed: [],
        note: "Cortar en ocho",
      },
    ],
    name: "Prueba",
    phone: "9980000000",
    mode: "pickup",
  };
  const total = 2 * (p.price + menu.settings.veganSurcharge!);
  const checkout = (key = randomUUID(), input: object = data) =>
    request.post("/api/checkout", {
      headers: { "Idempotency-Key": key },
      data: input,
    });
  const labels = sandboxLabels(request);
  const notify = async (id: string) => {
    const ts = Math.floor(Date.now() / 1000),
      rid = randomUUID();
    const v1 = createHmac("sha256", process.env.MP_QA_SIGNATURE!)
      .update(`id:${id};request-id:${rid};ts:${ts};`)
      .digest("hex");
    const res = await request.post(
      "/api/webhooks/mercadopago?type=payment&data.id=" + id,
      {
        headers: { "x-request-id": rid, "x-signature": `ts=${ts},v1=${v1}` },
        data: { status: "approved" },
      },
    );
    expect(res.status(), await res.text()).toBe(200);
  };
  expect(
    (await checkout(randomUUID(), { ...data, expectedTotal: 1 })).status(),
  ).toBe(409);
  await ops("settings.save", { open: false });
  expect((await checkout()).status()).toBe(409);
  await ops("settings.save", { open: true, minimumWeb: total + 1 });
  expect((await checkout()).status()).toBe(409);
  await ops("settings.save", { minimumWeb: 0 });
  await ops("product.save", { ...p, available: false });
  expect((await checkout()).status()).toBe(409);
  await ops("product.save", { ...p, available: true });
  const before = await (await request.get("/api/admin")).json();
  const promo = before.promotions.find(
    (v: { code: string }) => v.code === "DIRECTO30",
  );
  expect(promo).toMatchObject({ percent: 30, enabled: false, webOnly: true });
  const tooLarge = await request.post("/api/ops", {
    data: {
      action: "promotion.save",
      payload: {
        id: promo.id,
        code: promo.code,
        percent: 31,
        webOnly: true,
        enabled: false,
      },
    },
  });
  expect(tooLarge.status()).toBe(422);
  const key = randomUUID();
  const [a, b] = await Promise.all([checkout(key), checkout(key)]);
  expect(a.status(), await a.text()).toBe(201);
  expect(b.status(), await b.text()).toBe(201);
  const order = await a.json();
  expect((await b.json()).paymentUrl).toBe(order.paymentUrl);
  expect(order.total).toBe(total);
  const hosted = new URL(order.paymentUrl);
  expect(hosted.hostname).toBe("sandbox.mercadopago.com.mx");
  const id = hosted.searchParams.get("pref_id")!;
  const track = async () =>
    await (await request.get("/api/track/" + order.token)).json();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/seguimiento/" + order.token + "?status=approved");
  await expect(
    page
      .getByRole("region", { name: "Resumen del pedido" })
      .getByText("Pendiente de pago", { exact: true }),
  ).toBeVisible();
  await page.close();
  await notify(id);
  expect((await track()).paymentStatus).toBe("pending");
  expect(await labels.claim()).toBeNull();
  await notify(id);
  await notify(id);
  expect((await track()).paymentStatus).toBe("approved");
  const kds = await (await request.get("/api/kitchen")).json();
  expect(kds.orders).toHaveLength(1);
  expect(kds.orders[0].units).toHaveLength(2);
  expect(kds.orders[0].channel).toBe("store");
  const ledger = await (await request.get("/api/admin/pagos")).json();
  expect(ledger.rows).toHaveLength(1);
  expect(ledger.rows[0]).toMatchObject({
    amount: total,
    gross: total,
    channel: "store",
    net: total - 400,
    fee: 400,
    shipping: 0,
    discount: 0,
  });
  const erp = await (await request.get("/api/admin")).json();
  expect(
    erp.sales.filter((s: { channel: string }) => s.channel === "store"),
  ).toHaveLength(1);
  await labels.verify(2);
  await notify(id);
  expect(await track()).toMatchObject({
    paymentStatus: "refunded",
    refunded: total,
  });
  for (const status of ["rejected", "cancelled"]) {
    const next = await (await checkout()).json();
    await notify(new URL(next.paymentUrl).searchParams.get("pref_id")!);
    expect(
      (await (await request.get("/api/track/" + next.token)).json())
        .paymentStatus,
    ).toBe(status);
  }
  expect(
    (await (await request.get("/api/kitchen")).json()).orders,
  ).toHaveLength(0);
  expect(await labels.claim()).toBeNull();
});
