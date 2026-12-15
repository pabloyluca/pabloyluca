import { api, budget, json, sameOrigin } from "@/lib/http";
import { checkoutProfile, rememberCheckout } from "@/lib/checkout-profile";

export const GET = api(async req => {
  sameOrigin(req);
  if (req.headers.get("sec-gpc") === "1") return json(null);
  await budget(req, "checkout-profile", 120, 600);
  return json(await checkoutProfile());
});

export const DELETE = api(async req => {
  sameOrigin(req);
  await budget(req, "checkout-forget", 30, 600);
  await rememberCheckout();
  return json({ ok: true });
});
