import { api, body, json, managers, sameOrigin, staff } from "@/lib/http";
import { paymentControl, saveFlags } from "@/lib/integrations/checkout-control";

export const GET = api(async () => json(await paymentControl((await staff(managers)).id)));
export const POST = api(async req => {
  sameOrigin(req);
  const user = await staff(managers);
  await saveFlags(user.id, await body(req));
  return json({ ok: true });
});
