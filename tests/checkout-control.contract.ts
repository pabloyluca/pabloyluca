import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../lib/db";
import { applyPayment, checkout, mutate } from "../lib/domain";
import { attachCheckout, collectEvent, paymentControl, saveFlags, currentFlags } from "../lib/integrations/checkout-control";
import { publicMethods } from "../lib/integrations/stripe-config";
import { authorizeCron, paymentJobs } from "../lib/integrations/payment-jobs";

process.env.COMMERCE_MODE = "sandbox";
process.env.PABLO_DATA_DIR = "memory://";
delete process.env.MP_ENVIRONMENT;
delete process.env.STRIPE_TEST_SECRET_KEY;

test("el embudo ignora éxitos del cliente, separa abandono y concilia una sola vez", async () => {
  const d = await db();
  try {
    const admin = randomUUID(), session = randomUUID();
    const req = new Request("https://example.test/api/checkout", { headers:{
      "x-pl-checkout": session, "user-agent":"Mozilla/5.0 (iPhone) QA",
    }});
    const original = await currentFlags();
    assert.deepEqual(original,{express:false,brick:true,link:false,apple_pay:false,google_pay:false});
    await assert.rejects(saveFlags(admin,{...original,brick:false}));
    await assert.rejects(saveFlags(admin,{...original,brick:false,express:true,link:true}));
    await saveFlags(admin,{...original,express:true,apple_pay:true});
    assert.deepEqual(await publicMethods(await currentFlags(),"https://example.test"),{brick:true,stripe:null});
    await saveFlags(admin,original);
    assert.equal((await d.query("select * from audit_logs where action='checkout.flags'")).length,2);
    await assert.rejects(collectEvent(req,{session,event:"payment_succeeded"}));
    await assert.rejects(collectEvent(req,{session,event:"checkout_completed"}));
    await assert.rejects(collectEvent(req,{session,event:"checkout_started",phone:"9985550101"}));
    const abandoned = randomUUID();
    await collectEvent(req,{session:abandoned,event:"checkout_started"});
    await d.query("update checkout_events set at=now()-interval '16 minutes' where session_id=$1",[abandoned]);
    await collectEvent(req,{session,event:"checkout_started"});
    await collectEvent(req,{session,event:"payment_started",method:"brick"});
    await collectEvent(req,{session,event:"payment_started",method:"brick"});
    await mutate("settings.save", {open:true, pickup:true, directEnabled:true}, "OWNER");
    const o = await checkout({name:"Prueba",phone:"9985550101",mode:"pickup",
      items:[{productId:"00000000-0000-4000-8001-000000000002",quantity:1,removed:[],note:""}]},randomUUID());
    await attachCheckout(req,o.id);
    await attachCheckout(req,o.id);
    const pending = await paymentControl(admin);
    assert.equal(pending.funnel.started,2);
    assert.equal(pending.funnel.abandoned,1);
    assert.equal(pending.funnel.attempts,1);
    assert.equal(pending.funnel.completed,0);
    const paid = {eventId:randomUUID(),paymentId:"sandbox-"+o.id,orderId:o.id,status:"approved" as const,
      currency:"MXN",amount:o.total,method:"visa",updatedAt:new Date().toISOString()};
    await applyPayment(paid);
    await applyPayment(paid);
    const done = await paymentControl(admin);
    assert.equal(done.funnel.completed,1);
    assert.deepEqual(done.sales,[{count:1,device:"ios",fee:null,net:null,refunded:0,provider:"Simulador",method:"visa",gross:o.total}]);
    assert.equal(JSON.stringify(done).includes("9985550101"),false);
    process.env.CRON_SECRET = randomUUID();
    assert.throws(()=>authorizeCron(req));
    authorizeCron(new Request(req,{headers:{authorization:"Bearer "+process.env.CRON_SECRET}}));
    // Un error definitivo sin Intent conserva la auditoría, sin bloquear el cron.
    await d.query(`insert into stripe_attempts(order_id,environment,method,status,error,checked_at)
      values($1,'test','link','cancelled','Intent sin crear',now()-interval '1 minute')`, [o.id]);
    assert.deepEqual(await paymentJobs(), {expired:0,reconciled:0,stripe:{checked:0,pending:0}});
  } finally { await d.close(); }
});
