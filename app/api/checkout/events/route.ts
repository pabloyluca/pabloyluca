import { api, body, budget, json, sameOrigin } from "@/lib/http";
import { collectMia } from "@/lib/domain/mia-analytics";
import { collectEvent } from "@/lib/integrations/checkout-control";

export const POST = api(async req => {
  sameOrigin(req);
  await budget(req, "checkout-events", 160, 300);
  const raw = await body(req);
  if (raw && typeof raw === "object" && "id" in raw) {
    if (req.headers.get("sec-gpc") !== "1") await collectMia(raw);
  } else await collectEvent(req, raw);
  return json({ ok: true });
});
