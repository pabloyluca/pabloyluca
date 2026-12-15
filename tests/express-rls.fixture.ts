import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import type { PGlite } from "@electric-sql/pglite";

export async function assertCheckoutRoles(pg: Pick<PGlite, "exec" | "query">) {
  await pg.exec("create role pl_catalog_editor nologin noinherit nobypassrls");
  for (const f of (await readdir("supabase/migrations")).filter(f => f.endsWith(".sql")).sort())
    await pg.exec(await readFile("supabase/migrations/" + f, "utf8"));
  await pg.exec(await readFile("supabase/seed.sql", "utf8"));
  // Supuestos del pool de catálogo externo. Ningún grant de esta fixture
  // corresponde a las tablas nuevas ni se aplica a una cuenta remota.
  await pg.exec(`
    grant usage on schema public to pl_catalog_editor;
    grant select on profiles to pl_catalog_editor;
    create policy fixture_profile on profiles for select to pl_catalog_editor
      using (id=nullif(current_setting('pl.staff_id',true),'')::uuid);
    grant insert on audit_logs to pl_catalog_editor;
  `);
  const admin = randomUUID(), kitchen = randomUUID(), web = randomUUID(), pos = randomUUID();
  await pg.query("insert into profiles(id,role) values($1,'ADMIN'),($2,'KITCHEN')", [admin, kitchen]);
  await pg.query(
    `insert into orders(id,token,request_key,request_hash,status,mode,customer_name,phone,email,
      address,postcode,delivery_references,notes,subtotal,fee,discount,total,channel,payment_gateway,expires_at)
     values ($1,'web','web','web','pending','pickup','','','','','','','',14900,0,0,14900,'store','production',now()+interval '15 min'),
            ($2,'pos','pos','pos','pending','pickup','','','','','','','',14900,0,0,14900,'pos','manual',now()+interval '15 min')`,
    [web, pos],
  );
  await pg.exec("set role pl_catalog_editor");
  const staff = (id: string) => pg.query("select set_config('pl.staff_id',$1,false)", [id]);
  const update = () => pg.query("update checkout_flags set express=true,link=true where singleton returning express");
  assert.equal((await update()).rows.length, 0);
  await staff(kitchen);
  assert.equal((await update()).rows.length, 0);
  await staff(admin);
  assert.deepEqual((await update()).rows, [{ express: true }]);
  await pg.query("insert into audit_logs(actor,action,entity) values($1,'checkout.flags','QA')", [admin]);
  await assert.rejects(pg.query("select * from checkout_profiles"), /permission denied/);
  await assert.rejects(pg.query("select * from stripe_attempts"), /permission denied/);
  await pg.exec("set role pl_web_checkout");
  await assert.rejects(update(), /permission denied/);
  assert.deepEqual((await pg.query("select link from checkout_flags")).rows, [{ link: true }]);
  const begin = (id: string, env: string) => pg.query(
    "insert into stripe_attempts(order_id,environment,method) values($1,$2,'link') returning id", [id,env],
  );
  await assert.rejects(begin(pos, "production"), /row-level security/);
  await assert.rejects(begin(web, "test"), /row-level security/);
  await begin(web, "production");
  await assert.rejects(pg.query("insert into mp_attempts(order_id) values($1)", [web]), /express en curso/);
  await pg.query("update stripe_attempts set payment_id='pi_qa',status='processing' where order_id=$1", [web]);
  await pg.query("insert into stripe_webhook_audit(event_id,result) values('evt_qa','processed')");
  await pg.query("insert into checkout_events(session_id,event,device,order_id) values($1,'order_created','ios',$2)", [randomUUID(),web]);
  await assert.rejects(pg.query("insert into checkout_events(session_id,event,device,order_id) values($1,'order_created','ios',$2)", [randomUUID(),pos]), /row-level security/);
  const setDevice = (v: string) => pg.query("select set_config('pl.checkout_device',$1,false)", [v]);
  await setDevice("a".repeat(64));
  await pg.query("insert into checkout_profiles(token_hash,order_id) values($1,$2)", ["a".repeat(64),web]);
  assert.equal((await pg.query("select order_id from checkout_profiles")).rows.length, 1);
  await setDevice("b".repeat(64));
  assert.equal((await pg.query("select order_id from checkout_profiles")).rows.length, 0);
  await assert.rejects(pg.query("insert into checkout_profiles(token_hash,order_id) values($1,$2)", ["b".repeat(64),pos]), /row-level security/);
  await pg.exec("reset role");
}
