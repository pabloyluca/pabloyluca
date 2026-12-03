import { z } from "zod";
import { api, body, budget, json, sameOrigin } from "@/lib/http";
import { submitCard } from "@/lib/integrations/mercadopago";
import { afterWrite } from "@/lib/after-write";
export const POST = api(async (req) => {
  sameOrigin(req);
  await budget(req, "mp-submit", 35, 600);
  const data = z
    .object({ orderToken: z.string().regex(/^[\w-]{43}$/), form: z.unknown() })
    .parse(await body(req));
  await submitCard(data.orderToken, data.form);
  afterWrite(true);
  return json({ tracking: "/seguimiento/" + data.orderToken });
});
