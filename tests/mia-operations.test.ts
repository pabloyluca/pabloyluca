import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { db } from "../lib/db";
import { adminData, applyPayment, checkout, getMenu, kitchenData, mutate, tracking } from "../lib/domain";
import type { PizzaLabel } from "../lib/domain/label-jobs";
import { renderPizza } from "../lib/label-studio/order";
import { miaSummary } from "../lib/mia-preparation";

process.env.COMMERCE_MODE = "sandbox";
process.env.PABLO_DATA_DIR = "memory://";
process.env.PIZZA_MIA_ENABLED = "true";
delete process.env.MP_ENVIRONMENT;
after(async () => (await db()).close());

test("PIZZA MIA · mitades en cocina, historial, seguimiento, original y reimpresión Beeprt", async () => {
  const d = await db();
  await mutate("settings.save", { open: true, delivery: true, directEnabled: true, ovenCapacity: 1 }, "OWNER");
  const zone = await mutate("zone.save", { name: "Aqua", postcodes: ["77560"], fee: 0, enabled: true }, "OWNER");
  const { mia } = await getMenu();
  assert.ok(mia);
  const order = await checkout({
    name: "Cliente de prueba", phone: "9985550101", mode: "delivery",
    address: "Av. de Prueba 10, Cancún", zoneId: zone.id as string, postcode: "77560",
    items: [{
      productId: mia.productId, quantity: 1, note: "", removed: [],
      mia: {
        name: "La Trino", toppings: [
          { key: "serrano", side: "left", quantity: 1 },
          { key: "arugula", side: "left", quantity: 1 },
          { key: "salmon", side: "right", quantity: 1 },
          { key: "fresca", side: "right", quantity: 1 },
        ],
      },
    }],
  }, randomUUID());
  const payment = {
    eventId: randomUUID(), paymentId: "sandbox-" + order.id, orderId: order.id,
    status: "approved" as const, amount: order.total, currency: "MXN", updatedAt: new Date().toISOString(),
  };
  await applyPayment(payment);
  await applyPayment(payment);
  const [unit] = (await kitchenData()).orders[0].units;
  assert.equal(unit.name, "PIZZA MIA · La Trino");
  assert.equal(unit.miaSizeCm, mia.sizeCm);
  assert.ok(unit.mia);
  assert.equal("miaFinance" in unit, false);
  assert.ok(unit.mia.some(p => p.name === "Jamón serrano" && p.side === "left" && p.quantity === 25 && p.stage === "fresh"));
  assert.ok(unit.mia.some(p => p.name === "Salmón ahumado" && p.side === "right" && p.stage === "fresh"));
  assert.ok(unit.mia.some(p => p.name === "Mozzarella" && p.side === "whole" && p.stage === "base"));
  const receipt = (await tracking(order.token))!.products[0];
  assert.equal(receipt.name, unit.name);
  assert.deepEqual(receipt.mia, miaSummary(unit.mia));
  assert.doesNotMatch(JSON.stringify(receipt.mia), /ingredientId|quantity|unit|category|stage|empaque|Cajas|cost/);
  assert.equal("miaFinance" in receipt, false);

  const labels = () => d.query<{ payload: PizzaLabel }>(
    "select payload from sandbox_label_jobs where order_id=$1 order by original desc", [order.id],
  );
  const originals = await labels();
  assert.equal(originals.length, 1);
  const label = originals[0].payload;
  assert.equal(label.environment, "SANDBOX");
  assert.equal(label.name, unit.name);
  assert.equal(label.phone, "9985550101");
  assert.equal(label.address, "Av. de Prueba 10, Cancún");
  assert.ok(label.mia && label.mia.every(item => item.stage !== "box"));
  assert.deepEqual(miaSummary(label.mia).slice(1).map(r => [r.title, r.text]), [
    ["Mitad izquierda", "Jamón serrano, Arúgula"], ["Mitad derecha", "Salmón ahumado, Mozzarella fresca"],
  ]);
  const rendered = renderPizza(label);
  assert.equal(rendered.issue, "");
  // Cada glifo de texto se referencia por su punto de código en el máster térmico.
  const text = Array.from(rendered.svg.matchAll(/<use href="#[br](\d+)"/g), m => String.fromCodePoint(+m[1])).join("");
  assert.match(text, /PIZZAMIA·LaTrino/);
  assert.match(text, /MITADIZQUIERDA.*Jamónserrano.*MITADDERECHA.*Salmónahumado/);
  assert.match(text, /Clientedeprueba.*9985550101.*Prueba10,Cancún/);
  assert.doesNotMatch(text, /NODESPACHAR/);
  const copy = { id: order.id, requestId: randomUUID() };
  await mutate("order.reprint", copy, "KITCHEN");
  await mutate("order.reprint", copy, "KITCHEN");
  assert.deepEqual(await labels(), [...originals, ...originals]);

  await mutate("order.accept", { id: order.id }, "KITCHEN");
  await mutate("unit.start", { id: unit.id }, "KITCHEN");
  const baking = (await kitchenData()).orders[0].units[0];
  assert.equal(Date.parse(baking.endsAt!) - Date.parse(baking.startedAt!), 540000);
  await mutate("unit.ready", { id: unit.id }, "KITCHEN");
  for (const action of ["order.ready", "order.dispatch", "order.deliver"])
    await mutate(action, { id: order.id }, "KITCHEN");
  assert.equal((await kitchenData()).orders.length, 0);
  const [history] = (await adminData()).orders[0].units;
  assert.equal(history.name, unit.name);
  assert.deepEqual(history.mia, unit.mia);
  assert.ok(history.miaFinance?.cost);
  assert.equal(history.miaFinance.basePrice + history.miaFinance.extraPrice, order.subtotal);

  if (process.env.PL_MIA_LABEL_QA === "1") {
    // PL_MIA_LABEL_QA=1 node --conditions=react-server --import tsx --test tests/mia-operations.test.ts
    const { pizzaPng, orderPdf } = await import("../lib/label-studio/pdf");
    const { PDFDocument } = await import("pdf-lib");
    const { default: sharp } = await import("sharp");
    const pdf = await orderPdf([label]);
    const doc = await PDFDocument.load(pdf);
    assert.equal(doc.getPageCount(), 1);
    assert.deepEqual(doc.getPage(0).getSize(), { width: 288, height: 432 });
    const png = await pizzaPng(label);
    const { width, height } = await sharp(png).metadata();
    assert.deepEqual([width, height], [812, 1218]);
    const { default: QRCode } = await import("qrcode-generator");
    const expectedQr = QRCode(3, "H");
    expectedQr.addData("https://pabloyluca.com");
    expectedQr.make();
    // Centro de cada módulo de seis puntos en la salida térmica, a 203 dpi.
    const pixels = await sharp(png).greyscale().raw().toBuffer();
    for (let y = 0; y < expectedQr.getModuleCount(); y++) {
      for (let x = 0; x < expectedQr.getModuleCount(); x++) {
        const point = (974 + 3 + 6 * y) * width + 192 + 3 + 6 * x;
        assert.equal(pixels[point] === 0, expectedQr.isDark(y, x));
      }
    }
    const dir = "docs/qa/pizza-mia";
    await mkdir(dir, { recursive: true });
    await writeFile(dir + "/beeprt.pdf", pdf);
    await writeFile(dir + "/beeprt.png", png);
  }
});
