import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../lib/db";
import { applyPayment, checkout, expireReservations, kitchenData, mutate, tracking } from "../lib/domain";
import {
  abandonUncreatedStripeAttempt, beginStripeAttempt, bindStripeIntent, type StripeAttempt,
} from "../lib/domain/express";
import type { CheckoutInput, PaymentUpdate } from "../lib/contracts";

process.env.COMMERCE_MODE = "sandbox";
process.env.PABLO_DATA_DIR = "memory://";
delete process.env.MP_ENVIRONMENT;

const input: CheckoutInput = {
  name: "Invitado QA", phone: "9985550199", mode: "pickup",
  items: [{ productId: "00000000-0000-4000-8001-000000000002", quantity: 1, removed: [], note: "" }],
};
const newOrder = () => checkout(input, randomUUID());
const event = (a: StripeAttempt, changes: Partial<PaymentUpdate> = {}): PaymentUpdate => ({
  eventId: randomUUID(), attemptId: a.id, paymentId: "pi_" + a.id.replaceAll("-", ""),
  orderId: a.orderId, method: a.method, provider: "stripe", environment: "test",
  status: "approved", amount: a.amount, currency: "MXN", updatedAt: new Date().toISOString(), ...changes,
});
const tally = async (orderId: string) => (await (await db()).query(
  `select (select count(*)::int from finance_sales where order_id=$1) sales,
    (select count(*)::int from inventory_movements where order_id=$1) movements,
    (select count(*)::int from sandbox_label_jobs where order_id=$1 and original) labels,
    (select count(*)::int from inventory_reservations where order_id=$1 and status='held') held`,
  [orderId],
))[0];
const empty = { sales: 0, movements: 0, labels: 0, held: 0 };

before(async () => {
  await mutate("settings.save", { open: true, pickup: true, directEnabled: true, limitDough: true }, "OWNER");
  await (await db()).query("update checkout_flags set express=true,apple_pay=true,google_pay=true,link=true where singleton");
});
after(async () => (await db()).close());

test("dos envíos concurrentes eligen un solo proveedor y una sola reserva", async () => {
  const d = await db();
  const key = randomUUID();
  const [o, retry] = await Promise.all([checkout(input, key), checkout(input, key)]);
  assert.equal(o.id, retry.id);
  const [a, b] = await Promise.all([beginStripeAttempt(o.token, "apple_pay"), beginStripeAttempt(o.token, "google_pay")]);
  assert.equal(a.id, b.id);
  assert.deepEqual([a.created, b.created].sort(), [false, true]);
  assert.equal(a.method, b.method);
  assert.equal(a.amount, o.total);
  assert.equal((await tracking(o.token))?.stripeAttempt, true);
  await assert.rejects(d.query("insert into mp_attempts(order_id) values($1)", [o.id]), /express en curso/);
  await assert.rejects(applyPayment(event(a, { provider: undefined, environment: undefined })), /express en curso/);
  await assert.rejects(applyPayment(event(a, { environment: "production" })), /entorno/);
  await assert.rejects(applyPayment(event(a, { attemptId: randomUUID() })), /intento de Stripe/);
  await assert.rejects(applyPayment(event(a, { method: "link" })), /método/);
  const payment = event(a);
  await bindStripeIntent(a.id, payment.paymentId);
  await assert.rejects(bindStripeIntent(a.id, "pi_otro"), /ajeno/);
  await abandonUncreatedStripeAttempt(a.id);
  assert.equal((await beginStripeAttempt(o.token, "link")).created, false);
  await assert.rejects(applyPayment(event(a, { paymentId: "pi_otro" })), /intento de Stripe/);
  assert.equal((await tally(o.id)).sales, 0);
});

test("una respuesta Stripe tardía no consume el identificador que necesita la conciliación", async () => {
  const d = await db();
  const o = await newOrder();
  const a = await beginStripeAttempt(o.token, "apple_pay");
  const t = Date.now();
  const paid = event(a, { updatedAt: new Date(t - 2000).toISOString() });
  await applyPayment(event(a, { status: "processing", updatedAt: new Date(t - 1000).toISOString() }));
  const reserved = await tally(o.id);
  await assert.rejects(applyPayment(paid), { status: 503 });
  assert.deepEqual(await d.query("select id from payment_events where id=$1", [paid.eventId]), []);
  assert.deepEqual(await tally(o.id), reserved);
  assert.equal((await tracking(o.token))?.paymentStatus, "processing");
  await assert.rejects(d.query("insert into mp_attempts(order_id) values($1)", [o.id]), /express en curso/);
  const repeated = { ...paid, updatedAt: new Date(t).toISOString() };
  assert.equal((await applyPayment(repeated)).status, "confirmed");
  assert.equal((await applyPayment(repeated)).duplicate, true);
  assert.deepEqual(await tally(o.id), { sales: 1, labels: 1, movements: reserved.held, held: 0 });
});

test("dos pizzas liquidadas una vez, comisión diferida, disputa y reembolso sin reponer insumos", async () => {
  const d = await db();
  const o = await checkout({ ...input, items: [{ ...input.items[0], quantity: 2 }] }, randomUUID());
  const a = await beginStripeAttempt(o.token, "google_pay");
  const payment = event(a);
  const reserved = await tally(o.id);
  assert.ok(Number(reserved.held) > 1);
  const results = await Promise.all([applyPayment(payment), applyPayment(payment)]);
  assert.equal(results.filter(r => r.duplicate).length, 1);
  await bindStripeIntent(a.id, payment.paymentId);
  const [row] = await d.query("select provider,method,amount,fee,net from payments where id=$1", [payment.paymentId]);
  assert.deepEqual(row, { provider: "stripe", method: "google_pay", amount: o.total, fee: null, net: null });
  assert.equal((await kitchenData()).orders.find(x => x.id === o.id)?.units.length, 2);
  assert.deepEqual(await tally(o.id), { sales: 1, labels: 2, movements: reserved.held, held: 0 });
  const labels = await d.query("select payload->>'customer' as name,payload->>'phone' as phone from sandbox_label_jobs where order_id=$1", [o.id]);
  assert.ok(labels.every(x => x.name === input.name && x.phone === input.phone));
  assert.equal((await applyPayment(event(a, { status: "processing" }))).stale, true);
  await applyPayment(event(a, { fee: 1200, net: o.total - 1200 }));
  await applyPayment(event(a, { status: "disputed" }));
  assert.equal((await tracking(o.token))?.paymentStatus, "disputed");
  await applyPayment(event(a, { refunded: 500 }));
  await applyPayment(event(a, { status: "refunded", refunded: o.total }));
  assert.equal((await applyPayment(event(a))).stale, true);
  assert.deepEqual(await tally(o.id), { sales: 1, labels: 2, movements: reserved.held, held: 0 });
  assert.deepEqual(await d.query("select fee,refund from finance_sales where order_id=$1", [o.id]), [{ fee: 1200, refund: o.total }]);
  assert.equal((await kitchenData()).orders.some(x => x.id === o.id), false);
  assert.equal((await d.query("select 1 from sandbox_label_jobs where order_id=$1 and state<>'cancelled'", [o.id])).length, 0);
});

test("el rechazo bloquea otra pasarela hasta la cancelación verificada y un replay no afecta al siguiente cobro", async () => {
  const d = await db();
  const o = await newOrder();
  const a = await beginStripeAttempt(o.token, "link");
  await applyPayment(event(a, { status: "rejected" }));
  await assert.rejects(d.query("insert into mp_attempts(order_id) values($1)", [o.id]), /express en curso/);
  await applyPayment(event(a, { status: "cancelled" }));
  assert.equal((await tracking(o.token))?.attempt, false);
  assert.equal((await tracking(o.token))?.paymentStatus, "pending");
  await d.query("insert into mp_attempts(order_id) values($1)", [o.id]);
  await assert.rejects(beginStripeAttempt(o.token, "apple_pay"), /Mercado Pago/);
  await assert.rejects(d.query(
    "insert into stripe_attempts(order_id,environment,method) values($1,'test','link')", [o.id],
  ), /Mercado Pago/);
  await d.query("update orders set payment_gateway='test' where id=$1", [o.id]);
  const payment: PaymentUpdate = {
    eventId: randomUUID(), orderId: o.id, paymentId: "1234567", method: "visa", environment: "test",
    status: "approved", amount: o.total, currency: "MXN", updatedAt: new Date().toISOString(),
  };
  await applyPayment(payment);
  await applyPayment({ ...payment, eventId: randomUUID() });
  assert.equal((await applyPayment(event(a, { status: "cancelled" }))).stale, true);
  assert.equal((await tracking(o.token))?.paymentStatus, "approved");
  assert.equal((await tally(o.id)).sales, 1);
  assert.equal((await tally(o.id)).labels, 1);
  assert.deepEqual(await d.query("select provider from payments where id=$1", [payment.paymentId]), [{ provider: "mercadopago" }]);
});

test("interruptores, alta fallida sin Intent y cierre durante una autorización", async () => {
  const d = await db();
  const o = await newOrder();
  await d.query("update checkout_flags set apple_pay=false where singleton");
  await assert.rejects(beginStripeAttempt(o.token, "apple_pay"), /desactivado/);
  await d.query("update checkout_flags set apple_pay=true,express=false where singleton");
  await assert.rejects(beginStripeAttempt(o.token, "apple_pay"), /desactivado/);
  await d.query("update checkout_flags set express=true where singleton");
  const failed = await beginStripeAttempt(o.token, "apple_pay");
  await abandonUncreatedStripeAttempt(failed.id);
  const a = await beginStripeAttempt(o.token, "link");
  assert.notEqual(failed.id, a.id);
  await mutate("settings.save", { open: false }, "OWNER");
  assert.equal((await applyPayment(event(a))).status, "review");
  assert.deepEqual(await tally(o.id), empty);
  assert.equal((await tracking(o.token))?.paymentStatus, "approved_review");
  await mutate("settings.save", { open: true }, "OWNER");
  await applyPayment(event(a));
  assert.deepEqual(await tally(o.id), empty);
  assert.equal((await d.query("select 1 from notification_events where order_id=$1 and type='intervention'", [o.id])).length, 1);
});

test("reserva vencida, pérdida de insumos o moneda incorrecta pasan a revisión sin venta ni comanda", async () => {
  const d = await db();
  for (const reason of ["expired", "stock", "currency", "amount"]) {
    const o = await newOrder();
    const a = await beginStripeAttempt(o.token, "apple_pay");
    if (reason === "expired") {
      await d.query("update orders set expires_at=now()-interval '1 minute' where id=$1", [o.id]);
      await expireReservations();
    }
    if (reason === "stock") await d.query(
      "update inventory_reservations set status='released' where order_id=$1 and batch_id is not null", [o.id],
    );
    const result = await applyPayment(event(a,
      reason === "currency" ? { currency: "USD" } : reason === "amount" ? { amount: 1 } : {}));
    assert.equal(result.status, "review");
    assert.deepEqual(await tally(o.id), empty);
  }
});

test("las operaciones web no alcanzan un folio de POS manual", async () => {
  const d = await db();
  const sale = await mutate("pos.charge", {
    requestId: randomUUID(), method: "cash", expectedSubtotal: 14900, collected: 14900, items: input.items,
  }, "ADMIN", randomUUID());
  const [order] = await d.query<{ token: string }>("select token from orders where id=$1", [sale.id]);
  const before = await tally(sale.id as string);
  await assert.rejects(beginStripeAttempt(order.token, "link"), /procesada/);
  const a = await beginStripeAttempt((await newOrder()).token, "apple_pay");
  await assert.rejects(applyPayment(event(a, { orderId: sale.id as string })), /mostrador/);
  assert.deepEqual(await tally(sale.id as string), before);
});

test("Aqua · el descuento y la etiqueta sobreviven a retirar Express con el pago en vuelo", async () => {
  const d = await db();
  await mutate("settings.save", { open: true, delivery: true }, "OWNER");
  const zone = await mutate("zone.save", {
    name: "Aqua", postcodes: ["77560"], fee: 0, enabled: true,
  }, "OWNER");
  await mutate("promotion.save", { code: "AQUA10", percent: 10, enabled: true }, "OWNER");
  const delivery: CheckoutInput = {
    ...input, mode: "delivery", address: "Calle Luna, Ext. 10, Int. 5A",
    zoneId: zone.id as string, postcode: "77560", references: "Torre de prueba", promoCode: "aqua10",
  };
  await assert.rejects(checkout({ ...delivery, expectedTotal: 1 }, randomUUID()));
  const order = await checkout(delivery, randomUUID());
  assert.equal(order.total, 13410);
  const attempt = await beginStripeAttempt(order.token, "apple_pay");
  assert.equal(attempt.amount, order.total);
  await d.query("update checkout_flags set express=false, apple_pay=false, google_pay=false, link=false, brick=true");
  const payment = event(attempt);
  await applyPayment(payment);
  await applyPayment(payment);
  const labels = await d.query(`select payload->>'customer' as customer, payload->>'phone' as phone,
    payload->>'address' as address, payload->>'zone' as zone, payload->>'references' as instructions
    from sandbox_label_jobs where original and order_id=$1`, [order.id]);
  assert.deepEqual(labels, [{customer: input.name, phone: input.phone, zone: "Aqua",
    address: delivery.address, instructions: delivery.references}]);
  assert.equal((await tally(order.id)).sales, 1);
  assert.equal((await tracking(order.token))?.paymentStatus, "approved");
});
