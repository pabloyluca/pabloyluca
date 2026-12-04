import { createHmac, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import type { AdminData } from "../../lib/contracts";

test("Cocina, administración, Brick y pedido pagado", async ({
  page,
  browser,
  baseURL,
}) => {
  expect(new URL(baseURL!).hostname).toBe("localhost");
  const login = await page.request.post("/api/auth/login", {
    form: {
      email: process.env.SANDBOX_OWNER_EMAIL!,
      password: process.env.SANDBOX_OWNER_PASSWORD!,
    },
    maxRedirects: 0,
  });
  expect(login.headers().location).toBe("/admin");
  const read = async (): Promise<AdminData> =>
    (await page.request.get("/api/admin")).json();
  const op = async (action: string, payload: object) => {
    const result = await page.request.post("/api/ops", {
      data: { action, payload },
    });
    expect(result.ok(), await result.text()).toBeTruthy();
  };
  const request = page.request;
  const before = await read();
  const fish = before.ingredients.find(
    (i) => i.id === "00000000-0000-4000-8002-000000000007",
  )!;
  const olive = before.ingredients.find((i) => i.name === "Aceitunas negras")!;
  const pizza = before.products.find((p) => p.name === "Pepperoni")!;
  const customer = await browser.newPage({ baseURL });
  try {
    await op("settings.save", { open: false, directEnabled: true });
    expect(
      (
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
        })
      ).ok(),
    ).toBe(true);
    if (fish.stock)
      await op("movement.create", {
        ingredientId: fish.id,
        type: "adjustment",
        quantity: -fish.stock,
        reason: "Agotado de prueba",
      });
    await page.goto("/admin?section=finance", {
      waitUntil: "domcontentloaded",
    });
    await Promise.all([
      customer.waitForResponse((r) => r.url().endsWith("/api/menu")),
      customer.goto("/", { waitUntil: "domcontentloaded" }),
    ]);
    const badge = customer.locator(".pl-badge");
    const add = customer.getByRole("button", {
      name: "Agregar Pepperoni",
      exact: true,
    });
    const soldOut = customer.getByRole("button", {
      name: "Agregar Tonno",
      exact: true,
    });
    await expect(badge).toContainText("Cocina cerrada");
    await expect(add).toBeDisabled();
    await page.getByRole("button", { name: "Registrar gasto" }).click();
    const form = page.getByRole("dialog");
    await form.getByLabel("Concepto").fill("Servicio de prueba");
    await form.getByLabel("Categoría").selectOption("services");
    await form.getByLabel("Importe (MXN)").fill("25");
    const receipt = Buffer.from("%PDF-1.4\n% comprobante local\n%%EOF");
    await form
      .locator("input[type=file]")
      .setInputFiles({
        name: "ticket.pdf",
        mimeType: "application/pdf",
        buffer: receipt,
      });
    await form
      .getByRole("button", { name: "Guardar cambios", exact: true })
      .click();
    await expect(form).toHaveCount(0);
    const expense = (await read()).expenses.find(
      (e) => e.name === "Servicio de prueba",
    )!;
    expect(expense.amount).toBe(2500);
    expect(await (await page.request.get(expense.receipt)).body()).toEqual(
      receipt,
    );
    await op("purchase.create", {
      ingredientId: olive.id,
      quantity: 100,
      unit: "g",
      price: 4200,
    });
    const closed = await read();
    expect(closed.settings.open).toBe(false);
    expect(closed.ingredients.find((i) => i.id === olive.id)?.stock).toBe(
      olive.stock + 100,
    );
    const toggle = page.locator(".op-kitchenswitch");
    await toggle.click();
    await expect(badge).toContainText("Estamos horneando");
    await expect(add).toBeEnabled();
    await expect(soldOut).toBeDisabled();
    await add.click();
    await customer.getByRole("button", { name: /Agregar al carrito/ }).click();
    await customer
      .getByRole("button", { name: "Carrito (1)", exact: true })
      .click();
    await customer.getByRole("button", { name: /Continuar a entrega/ }).click();
    const pay = customer.getByRole("button", {
      name: /Continuar al pago de prueba/,
    });
    await expect(pay).toBeEnabled();
    expect((await read()).expenses.some((e) => e.id === expense.id)).toBe(true);
    await customer.route("https://sdk.mercadopago.com/js/v2", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `
    window.MercadoPago=class {
      bricks() {return {create:async (kind,host,options)=>{
        const el=document.getElementById(host);
        el.dataset.kind=kind;el.dataset.settings=JSON.stringify({initialization:options.initialization,customization:options.customization});
        if(kind==="payment") {
          const button=document.createElement("button"); button.textContent="Enviar token de prueba";
          button.onclick=()=>options.callbacks.onSubmit({formData:{token:"test-ephemeral-token",payment_method_id:"visa",installments:1,payer:{email:"bricks@example.test"}}});
          el.append(button);
        }
        options.callbacks.onReady();return {unmount(){el.replaceChildren();}};
      }}}
    }`,
      }),
    );

    await customer.getByLabel("Nombre", { exact: true }).fill("Prueba");
    await customer.getByLabel("Teléfono", { exact: true }).fill("9980000000");
    await customer.getByLabel(/Correo para/).fill("bricks@example.test");
    const [checkout] = await Promise.all([
      customer.waitForResponse((r) => r.url().endsWith("/api/checkout")),
      pay.click(),
    ]);
    expect(checkout.status()).toBe(201);
    const host = customer.locator("#mp-brick");
    await expect(host).toHaveAttribute("data-kind", "payment");
    const options = JSON.parse((await host.getAttribute("data-settings"))!);
    expect(options.initialization.amount).toBe(pizza.price / 100);
    expect(options.customization.paymentMethods).toEqual({
      creditCard: "all",
      debitCard: "all",
      minInstallments: 1,
      maxInstallments: 1,
    });
    const [submission] = await Promise.all([
      customer.waitForResponse((r) => r.url().endsWith("/api/pagos/tarjeta")),
      customer.getByRole("button", { name: "Enviar token de prueba" }).click(),
    ]);
    expect(submission.status()).toBe(200);
    await expect(host).toHaveAttribute("data-kind", "statusScreen");
    await customer.reload();
    await expect(host).toHaveAttribute("data-kind", "statusScreen");
    expect(
      JSON.parse((await host.getAttribute("data-settings"))!).initialization
        .additionalInfo.creq,
    ).toBe("qa-challenge");
    expect(
      (await (await request.get("/api/kitchen")).json()).orders,
    ).toHaveLength(0);
    const url = "/api/webhooks/mercadopago?data.id=70001&type=payment";
    expect((await request.post(url)).status()).toBe(401);
    const ts = Math.floor(Date.now() / 1000),
      rid = randomUUID(),
      sig = createHmac("sha256", process.env.MP_QA_SIGNATURE!)
        .update("id:70001;request-id:" + rid + ";ts:" + ts + ";")
        .digest("hex");
    const notify = () =>
      request.post(url, {
        headers: {
          "x-request-id": rid,
          "x-signature": "ts=" + ts + ",v1=" + sig,
        },
      });
    expect((await notify()).ok()).toBe(true);
    expect((await notify()).ok()).toBe(true);
    await customer.reload();
    await expect(customer.getByText("Pagado", { exact: true })).toBeVisible();
    const kitchen = (await (await request.get("/api/kitchen")).json()).orders;
    expect(kitchen).toHaveLength(1);
    expect(kitchen[0].units).toHaveLength(1);
    for (const u of kitchen[0].units) {
      expect(u.status).toBe("queued");
    }

    const paid = await read();
    expect(paid.sales.filter((s) => s.channel === "store")).toHaveLength(
      before.sales.filter((s) => s.channel === "store").length + 1,
    );
    const item = before.recipes
      .find((r) => r.productId === pizza.id)!
      .items.find((i) => i.category === "toppings")!;
    const stock = (state: AdminData) =>
      state.ingredients.find((i) => i.id === item.ingredientId)!.stock;
    expect(stock(paid)).toBeCloseTo(stock(closed) - item.quantity);
    const claim = async () =>
      (
        await (
          await request.post("/api/sandbox/print-agent", {
            data: { action: "claim" },
            headers: {
              authorization: "Bearer " + process.env.PL_QA_PRINT_TOKEN,
            },
          })
        ).json()
      ).job;
    const job = await claim();
    expect(job.payload.channel).toBe("PEDIDO DIRECTO / WEB");
    expect(job.payload.environment).toBe("SANDBOX");
    expect(await claim()).toBeNull();
    writeFileSync(
      test.info().outputPath("label.json"),
      JSON.stringify(job.payload),
    );
    await customer.goto("/");
    await expect(add).toBeEnabled();
    await expect(toggle).toContainText("Cocina abierta");
    await toggle.click();
    await expect(badge).toContainText("Cocina cerrada");
    await expect(add).toBeDisabled();
    expect((await read()).expenses.some((e) => e.id === expense.id)).toBe(true);
    const order = await customer.request.post("/api/checkout", {
      headers: { "idempotency-key": crypto.randomUUID() },
      data: {
        mode: "pickup",
        name: "Cliente local",
        email: "bricks@example.test",
        phone: "9985551234",
        items: [{ productId: pizza.id, quantity: 1 }],
      },
    });
    expect(order.status()).toBe(409);
    expect((await order.json()).error).toContain("cocina está cerrada");
    expect((await read()).orders).toHaveLength(before.orders.length + 1);
  } finally {
    await customer.close();
    if (fish.stock)
      await op("movement.create", {
        ingredientId: fish.id,
        type: "adjustment",
        quantity: fish.stock,
        reason: "Restaurar prueba",
      });
    await op("settings.save", { open: before.settings.open });
  }
});
