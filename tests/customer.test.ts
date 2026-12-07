import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../lib/db";
import { checkout, applyPayment, mutate } from "../lib/domain";
import {
  claimReceipt,
  receipt,
  profile,
  reorder,
} from "../lib/domain/customer";

test("El comprobante exige pago y correo verificado. Repetir usa stock y precios actuales sin crear pedidos", async () => {
  process.env.COMMERCE_MODE = "sandbox";
  process.env.PABLO_DATA_DIR = "memory://";
  const d = await db();
  try {
    await mutate(
      "settings.save",
      { open: true, pickup: true },
      "ADMIN",
      "test",
    );
    const a = { id: randomUUID(), email: "ana@example.test" },
      b = { id: randomUUID(), email: "bea@example.test" };
    const productId = "00000000-0000-4000-8001-000000000002";
    const key = randomUUID(),
      input = {
        mode: "pickup" as const,
        name: "Ana López",
        email: a.email,
        phone: "9985550000",
        items: [{ productId, quantity: 2, note: "Sin cortar", removed: [] }],
      };
    const order = await checkout(input, key);
    await assert.rejects(receipt(order.token, key));
    await applyPayment({
      eventId: randomUUID(),
      paymentId: "sandbox-" + order.id,
      orderId: order.id,
      status: "approved",
      amount: order.total,
      currency: "MXN",
      updatedAt: new Date().toISOString(),
    });
    await assert.rejects(receipt(order.token, randomUUID()));
    const proof = await receipt(order.token, key);
    await claimReceipt(b, proof);
    await claimReceipt(a, proof);
    await claimReceipt({ ...b, email: a.email }, proof);
    assert.equal((await profile(b)).orders.length, 0);
    assert.equal((await profile(a)).orders.length, 1);
    await assert.rejects(reorder(b, order.id), /no disponible/);
    await d.query("update products set price=price+100 where id=$1", [
      productId,
    ]);
    assert.deepEqual(await reorder(a, order.id), {
      cart: input.items,
      subtotal: order.total + 200,
    });
    await d.query(
      "update ingredients set stock=60 where id='00000000-0000-4000-8002-000000000003'",
    );
    await assert.rejects(reorder(a, order.id), /existencias/);
    await d.query("update products set available=false where id=$1", [
      productId,
    ]);
    await assert.rejects(reorder(a, order.id), /disponible/);
    assert.equal((await d.query("select id from orders")).length, 1);
  } finally {
    await d.close();
  }
});
