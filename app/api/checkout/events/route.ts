import { api, body, budget, json, sameOrigin } from "@/lib/http";
import { collectEvent } from "@/lib/integrations/checkout-control";

export const POST = api(async req => {
  sameOrigin(req);
  await budget(req, "checkout-events", 160, 300);
  await collectEvent(req, await body(req));
  return json({ ok: true });
});
