// node --import tsx scripts/qa-express-postgres.mjs /ruta/postgres/bin
// Inicia su propio clúster local sin TCP. No usa credenciales ni servicios externos.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import postgres from "postgres";
import { assertMiaNative } from "../tests/mia-native.fixture.mjs";
import { assertCheckoutRoles } from "../tests/express-rls.fixture.ts";
import { checkout, applyPayment } from "../lib/domain/commerce.ts";
import { NOCCIOLA_ID } from "../lib/dolci.ts";
import { beginStripeAttempt } from "../lib/domain/express.ts";

assert.ok(process.argv[2], "Indica la carpeta bin de PostgreSQL");
const bin = resolve(process.argv[2]);
const dir = await mkdtemp(join(tmpdir(), "pl-qa-"));
const data = join(dir, "data");
const pg = (cmd, args) => execFileSync(join(bin,cmd),args,{ encoding: "utf8" });
const options = { host: dir, port: 5432, database: "postgres", username: "pl_qa",
  prepare: false, ssl: false, onnotice: () => {} };
let started = false;
let pool;
let setup;
try {
  pg("initdb", ["--no-sync", "--locale=C", "-E", "UTF8", "-U", "pl_qa", "-A", "trust", "-D", data]);
  pg("pg_ctl", ["start", "-D", data, "-l", join(dir, "postgres.log"), "-w",
    "-o", "-c listen_addresses='' -c unix_socket_permissions=0700 -k '" + dir.replaceAll("'", "'\\''") + "'"]);
  started = true;
  setup = postgres({ ...options, max: 1 });
  const [server] = await setup`select version(),inet_server_addr() is null as local`;
  assert.equal(server.local, true);
  console.log(server.version);
  await assertCheckoutRoles({
    exec: async (q) => setup.unsafe(q).simple(),
    query: async (q, values = []) => ({rows: Array.from(await setup.unsafe(q, values))}),
  });
  const checks = await setup.unsafe(await readFile("scripts/checkout-preflight.sql", "utf8"));
  assert.deepEqual(Array.from(checks).filter(c => c.stage !== "historial" && c.missing.length), []);
  console.log("PASS · migraciones completas y RLS de catálogo, editor, cocina y transacciones web");
  await setup.unsafe(`
    update ingredients set stock=10000;
    update store_settings set value=value || '{"open":true,"directEnabled":true,"pickup":true,"limitDough":true}'::jsonb;
    update mp_settings set enabled=true, opens='00:00', closes='00:00';
    insert into dough_batches(prepared_at,flour,hydration,yeast,salt,ball_weight,balls,remaining,ferment_start,ferment_hours,expires_at,status)
      values(now(),9000,65,25,180,250,1,1,now(),24,now()+interval '30 days','ready');
  `).simple();
  // Alta sobre una tienda existente, repetición y seguridad del rol web.
  const nocciola = await readFile("supabase/catalog/la-nocciola.sql", "utf8");
  await setup.unsafe(nocciola);
  await setup.unsafe(nocciola);
  const [dessert] = await setup`select p.available,p.archived,p.price,p.is_new,
    count(*)::int as lines,count(*) filter(where i.stock=0 and i.unit_cost is null)::int as unset
    from products p join recipe_items r on r.product_id=p.id join ingredients i on i.id=r.ingredient_id
    where p.id=${NOCCIOLA_ID} group by p.id`;
  assert.deepEqual(dessert, {available:false,archived:false,price:14900,is_new:true,lines:5,unset:3});
  // webDb cambia el rol localmente a pl_web_checkout en cada transacción.
  // El valor «production» de las filas de prueba sólo satisface la política SQL.
  Object.assign(process.env, {COMMERCE_MODE:"catalog-cms", MP_ENVIRONMENT:"production",
    MP_CHECKOUT_FLOW:"bricks", ENABLE_REAL_PAYMENTS:"false"});
  delete process.env.DATABASE_URL;
  pool = postgres({ ...options, max: 4 });
  const adapter = sql => ({query: (q, values=[]) => sql.unsafe(q, values)});
  globalThis.pabloDb = Promise.resolve({
    ...adapter(pool),
    tx: callback => pool.begin(tx => callback(adapter(tx))),
  });

  const dough = {
    name:"Persona de prueba", phone:"9985559999", mode:"pickup",
    items:[{productId:"00000000-0000-4000-8001-000000000002", quantity:1, removed:[], note:""}],
  };
  const unavailable = () => checkout({...dough,items:[{...dough.items[0],productId:NOCCIOLA_ID}]},randomUUID());
  await assert.rejects(unavailable(), /ya no está disponible/);
  await setup`update ingredients set stock=1000 where id in
    (select ingredient_id from recipe_items where product_id=${NOCCIOLA_ID} and category='toppings')`;
  await assert.rejects(unavailable(), /ya no está disponible/);
  assert.equal((await setup`select 1 from order_items where product_id=${NOCCIOLA_ID}`).length,0);
  console.log("PASS · La Nocciola, alta idempotente, sin costos ni stock de toppings y bloqueo web incluso tras reponer");
  const paired = await Promise.allSettled([checkout(dough, randomUUID()), checkout(dough, randomUUID())]);
  const failed = paired.filter(p => p.status === "rejected");
  if (failed.length > 1) throw failed[0].reason;
  assert.equal(failed.length,1);
  assert.match(failed[0].reason.message, /masa/);
  const order = paired.find(p => p.status === "fulfilled").value;
  const attempts = await Promise.all([beginStripeAttempt(order.token, "link"), beginStripeAttempt(order.token, "link")]);
  assert.equal(attempts[0].id, attempts[1].id);
  assert.equal(attempts.filter(x => x.created).length, 1);
  await assert.rejects(setup`insert into mp_attempts(order_id) values(${order.id})`, /express en curso/);
  const verifiedFixture = {
    eventId: randomUUID(), paymentId: "pi_qa_local", provider: "stripe", method:"link",
    environment: "production", attemptId: attempts[0].id, orderId: order.id,
    status: "approved", amount: order.total, currency: "MXN", updatedAt: new Date().toISOString(),
  };
  const events = await Promise.all([applyPayment(verifiedFixture), applyPayment(verifiedFixture)]);
  assert.equal(events.filter(x => x.duplicate).length, 1);
  const [summary] = await setup`select
    (select count(*)::int from finance_sales where order_id=${order.id}) sales,
    (select count(*)::int from sandbox_label_jobs where order_id=${order.id} and original) labels,
    (select count(*)::int from inventory_movements where order_id=${order.id} and batch_id is not null) dough,
    (select count(*)::int from orders where id=${order.id} and status='confirmed') confirmed`;
  assert.deepEqual(summary,{sales:1, labels:1, dough:1, confirmed:1});
  console.log("PASS · una masa, un intento, una aprobación, un consumo de masa y una etiqueta en cola");

  // now() es el inicio de la transacción. La aprobación puede esperar el
  // bloqueo del comercio y adquirirlo cuando la reserva ya ha vencido.
  await setup`update dough_batches set remaining=1`;
  const delayedOrder = await checkout(dough, randomUUID());
  const delayedAttempt = await beginStripeAttempt(delayedOrder.token, "link");
  let payment;
  await setup.begin(async tx => {
    await tx`select singleton from store_settings where singleton for update`;
    payment = applyPayment({ ...verifiedFixture, eventId:randomUUID(), paymentId:"pi_qa_delayed",
      orderId:delayedOrder.id, attemptId:delayedAttempt.id });
    for(let i=0;i<100;i++) {
      const [waiting] = await tx`select 1 from pg_stat_activity where wait_event_type='Lock'
        and query like '%store_settings%for update%'`;
      if (waiting) break;
      await tx`select pg_stat_clear_snapshot(),pg_sleep(0.02)`;
      assert.ok(i < 99, "No se observó al segundo proceso esperando el bloqueo");
    }
    await tx`update orders set expires_at=clock_timestamp() where id=${delayedOrder.id}`;
  });
  assert.equal((await payment).status,"review");
  const [delayed] = await setup`select
    (select count(*)::int from finance_sales where order_id=${delayedOrder.id}) sales,
    (select count(*)::int from inventory_reservations where order_id=${delayedOrder.id} and status='held') held,
    (select count(*)::int from sandbox_label_jobs where order_id=${delayedOrder.id}) labels`;
  assert.deepEqual(delayed,{sales:0,held:0,labels:0});
  console.log("PASS · vencimiento mientras una aprobación espera el bloqueo de cocina");
  await assertMiaNative(setup);
} finally {
  await Promise.all([pool?.end(),setup?.end()]);
  if (started) pg("pg_ctl", ["stop","-D",data,"-m","fast","-w"]);
  await rm(dir, { recursive: true, force: true });
}
