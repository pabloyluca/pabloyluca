import { z } from "zod";
import { api, body, budget, json, sameOrigin } from "@/lib/http";
import { getPendingByToken } from "@/lib/domain";
import { reconcileAttempt } from "@/lib/integrations/mercadopago";
import { afterWrite } from "@/lib/after-write";
export const POST = api(async (req) => {
  sameOrigin(req);
  await budget(req, "mp-sync", 50, 300);
  const { token } = z
    .object({ token: z.string().regex(/^[\w-]{43}$/) })
    .parse(await body(req));
  const o = await getPendingByToken(token);
  if (o) await reconcileAttempt(o.id);
  afterWrite(true);
  return json({ ok: true });
});
