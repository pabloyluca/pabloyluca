import { z } from "zod";
import { createOrder, createPaymentPreference } from "@/lib/lu/tools";
import { api, json, body, budget, sameOrigin } from "@/lib/http";
import { afterWrite } from "@/lib/after-write";
import { rememberCheckout } from "@/lib/checkout-profile";
import { attachCheckout } from "@/lib/integrations/checkout-control";

export const POST = api(async (req) => {
  sameOrigin(req);
  await budget(req, "checkout", 40, 600);
  const key = z.string().uuid().parse(req.headers.get("idempotency-key"));
  const input = await body(req);
  const order = await createOrder(input, key, "store");
  await attachCheckout(req, order.id);
  if (order.status === "pending" && req.headers.get("x-pl-remember") === "1" &&
      req.headers.get("sec-gpc") !== "1") {
    // El consentimiento opcional no puede bloquear un pedido ya reservado.
    await rememberCheckout(order.id).catch(() => console.warn("[checkout] No se guardó el dispositivo."));
  }
  afterWrite();
  return json(
    {
      ...order,
      paymentUrl: await createPaymentPreference(order.id),
    },
    201,
  );
});
