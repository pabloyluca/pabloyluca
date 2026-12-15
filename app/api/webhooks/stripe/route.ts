import { randomUUID } from "node:crypto";
import { api, json, rawBody, HttpError } from "@/lib/http";
import { webDb } from "@/lib/db";
import { afterWrite } from "@/lib/after-write";
import { clientFor, stripeConfig } from "@/lib/integrations/stripe-config";
import { verifyWebhook } from "@/lib/integrations/stripe-protocol";
import { paymentFromEvent, syncIntent } from "@/lib/integrations/stripe-payments";

export const POST = api(async req => {
  const cfg = stripeConfig(), client = clientFor(cfg);
  const bytes = await rawBody(req), d = await webDb();
  let event;
  try {
    event = verifyWebhook(client,bytes,req.headers.get("stripe-signature"),cfg.signing,cfg.live);
  } catch (error) {
    await d.query("insert into stripe_webhook_audit(event_id,result) values($1,'invalid')", [randomUUID()]);
    throw error;
  }
  const [seen] = await d.query("select 1 from stripe_webhook_audit where event_id=$1 and result in ('processed','ignored')", [event.id]);
  if (seen) return json({ received: true });
  const audit = (result: string) => d.query(`insert into stripe_webhook_audit(event_id,result) values($1,$2)
    on conflict (event_id) do update set result=excluded.result,received_at=now() where stripe_webhook_audit.result='failed'`, [event.id,result]);
  try {
    const id = paymentFromEvent(event);
    const result = id && await syncIntent(client,cfg,id);
    await audit(result ? "processed" : "ignored");
    if (result) afterWrite(true);
    return json({received:true});
  } catch {
    await audit("failed");
    throw new HttpError(503, "Evento pendiente de conciliación.");
  }
});
