import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { db } from "../lib/db";
import { checkout, applyPayment, tracking } from "../lib/domain/commerce";
import { beginStripeAttempt } from "../lib/domain/express";
import { submitCard, reconcileAttempt } from "../lib/integrations/mercadopago";
import type { PaymentUpdate } from "../lib/contracts";

// Transporte cerrado. Ninguna petición, tampoco las inesperadas, sale a la red.
const originalFetch = globalThis.fetch;
const posts: { key: string | null; amount: number; reference: string }[] = [];
const payments = new Map<string, { id: string; external_reference: string; transaction_amount: number }>();
const form = {
  token: "mp-ephemeral-token-test", payment_method_id: "visa", installments: 1,
  payer: { email: "prueba@example.invalid" },
};
const create = () => checkout({
  name: "Persona QA", mode: "pickup", phone: "9985550123",
  items: [{ productId: "00000000-0000-4000-8001-000000000002", quantity: 1, removed: [], note: "" }],
}, randomUUID());

before(async () => {
  Object.assign(process.env, {
    COMMERCE_MODE: "sandbox", PABLO_DATA_DIR: "memory://", MP_ENVIRONMENT: "test",
    MP_CHECKOUT_FLOW: "bricks", APP_URL: "https://example.invalid", ENABLE_REAL_PAYMENTS: "false",
    MP_TEST_PUBLIC_KEY: "TEST-fixture", MP_TEST_ACCESS_TOKEN: "TEST-fixture",
    MP_TEST_COLLECTOR_ID: "55", MP_TEST_WEBHOOK_SECRET: "fixture",
  });
  const d = await db();
  await d.query(`update store_settings set value=value || '{"open":true,"directEnabled":true,"pickup":true}'::jsonb`);
  await d.query("update mp_settings set enabled=true,opens='00:00',closes='00:00'");
  await d.query("update checkout_flags set express=true,apple_pay=true,brick=true");
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    assert.equal(u.origin,"https://api.mercadopago.com");
    if (u.pathname === "/v1/payment_methods")
      return Response.json([{id:"visa",status:"active",payment_type_id:"credit_card"}]);
    const data = (id: string) => ({ ...payments.get(id), collector_id: "55", live_mode: false,
      currency_id: "MXN", payment_method_id: "visa", status: "approved", date_last_updated: new Date().toISOString() });
    if (u.pathname === "/v1/payments" && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      const id = String(81000 + posts.length);
      const key = new Headers(init.headers).get("X-Idempotency-Key");
      posts.push({key, amount: body.transaction_amount, reference: body.external_reference});
      if (body.token === "mp-invalid-test-token") return Response.json({}, {status:422});
      payments.set(id, { id, external_reference:body.external_reference, transaction_amount:body.transaction_amount });
      if (body.token === "mp-lost-response-test") throw new Error("Respuesta perdida tras autorización");
      return Response.json(data(id));
    }
    if (u.pathname === "/v1/payments/search")
      return Response.json({results:[...payments.values()].filter(p => p.external_reference === u.searchParams.get("external_reference"))});
    if (/^\/v1\/payments\/\d+$/.test(u.pathname)) return Response.json(data(u.pathname.split("/").at(-1)!));
    throw new Error("Solicitud inesperada en fixture Mercado Pago");
  };
});
after(async () => { globalThis.fetch = originalFetch; await (await db()).close(); });

test("Stripe en curso excluye POST de tarjeta. Tras cancelación verificada, dos submits hacen un solo cargo simulado", async () => {
  const d = await db(), o = await create();
  const a = await beginStripeAttempt(o.token,"apple_pay");
  const cancelled: PaymentUpdate = {
    provider: "stripe", method: "apple_pay", attemptId: a.id, eventId: randomUUID(),
    orderId: o.id, paymentId: "pi_appleqa", amount: o.total, currency: "MXN", status: "cancelled",
    environment: "test", updatedAt: new Date().toISOString(),
  };
  await assert.rejects(submitCard(o.token, form), /express en curso/);
  assert.equal(posts.length,0);
  assert.equal((await d.query("select from mp_attempts where order_id=$1",[o.id])).length,0);
  await applyPayment(cancelled);
  await Promise.all([submitCard(o.token,{...form,transaction_amount:0.01}),submitCard(o.token,form)]);
  assert.deepEqual(posts,[{key:o.id, amount:o.total/100, reference:o.id}]);
  await reconcileAttempt(o.id, true);
  assert.equal((await tracking(o.token))?.paid, o.total);
  assert.equal((await d.query("select from finance_sales where order_id=$1",[o.id])).length,1);
  assert.equal((await d.query("select from sandbox_label_jobs where order_id=$1 and original",[o.id])).length,1);
});

test("un timeout del Brick bloquea Stripe hasta conciliar por referencia sin reenviar tarjeta", async () => {
  const o = await create(), count = posts.length;
  await submitCard(o.token, {...form, token:"mp-lost-response-test"});
  await assert.rejects(beginStripeAttempt(o.token,"apple_pay"), /Mercado Pago/);
  assert.equal((await tracking(o.token))?.paymentStatus,"processing");
  await reconcileAttempt(o.id,true);
  assert.equal((await tracking(o.token))?.paid,o.total);
  assert.equal(posts.length,count+1);
});

test("el interruptor detiene el Brick y un rechazo definitivo libera el stock incluso tras otra wallet cancelada", async () => {
  const d = await db(), o = await create(), count = posts.length;
  await d.query("update checkout_flags set brick=false");
  await assert.rejects(submitCard(o.token, form), /desactivado/);
  assert.equal(posts.length,count);
  const a = await beginStripeAttempt(o.token,"apple_pay");
  await applyPayment({
    provider:"stripe",method:"apple_pay",attemptId:a.id,eventId:randomUUID(),
    orderId:o.id,paymentId:"pi_cancelqa",amount:o.total,currency:"MXN",status:"cancelled",
    environment:"test",updatedAt:new Date().toISOString(),
  });
  await d.query("update checkout_flags set brick=true,express=false");
  await submitCard(o.token,{...form, token:"mp-invalid-test-token"});
  assert.equal((await tracking(o.token))?.paymentStatus,"not_created");
  assert.equal((await d.query("select from inventory_reservations where order_id=$1 and status='held'",[o.id])).length,0);
  assert.equal(posts.length,count+1);
});
