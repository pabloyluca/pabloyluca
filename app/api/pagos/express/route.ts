import { z } from "zod";
import { api, body, budget, json, sameOrigin, HttpError } from "@/lib/http";
import { DomainError } from "@/lib/domain/common";
import { afterWrite } from "@/lib/after-write";
import { currentFlags } from "@/lib/integrations/checkout-control";
import { publicMethods, stripeAccess, wallets } from "@/lib/integrations/stripe-config";
import { getStaff } from "@/lib/auth";
import { submitWallet, lookupIntent } from "@/lib/integrations/stripe-payments";

const token = z.string().regex(/^[\w-]{43}$/);
const payment = z.union([
  z.object({ token, method: z.enum(wallets), confirmationToken: z.string().regex(/^ctoken_[a-zA-Z0-9_]{1,180}$/) }).strict(),
  z.object({ token }).strict(),
]);
export const GET = api(async req => json(await publicMethods(await currentFlags(), new URL(req.url).origin, getStaff)));
export const POST = api(async req => {
  sameOrigin(req);
  await budget(req, "stripe-submit", 50, 300);
  const data = payment.parse(await body(req));
  if (!await stripeAccess(getStaff, "method" in data ? data.method : undefined))
    throw new HttpError(403, "Pago express no disponible.");
  try {
    const result = "method" in data
      ? await submitWallet(data.token,data.method,data.confirmationToken,new URL(req.url).origin)
      : await lookupIntent(data.token);
    afterWrite(result.status === "approved" || result.status === "review");
    return json(result);
  } catch (error) {
    if (error instanceof HttpError || error instanceof DomainError) throw error;
    throw new HttpError(503, "No pudimos verificar el pago. Consulta el estado del pedido.");
  }
});
