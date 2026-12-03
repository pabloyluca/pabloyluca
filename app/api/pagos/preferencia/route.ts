import { api, budget, HttpError, sameOrigin } from "@/lib/http";
import { getPendingByToken } from "@/lib/domain";
import { createPaymentPreference } from "@/lib/integrations/mercadopago";

export const POST = api(async (req) => {
  sameOrigin(req);
  await budget(req, "mp-preference", 40, 600);
  const order = await getPendingByToken(
    String((await req.formData()).get("token")),
  );
  if (!order || order.flow !== "pro")
    throw new HttpError(404, "Pedido desconocido.");
  return new Response(null, {
    status: 303,
    headers: {
      Location: await createPaymentPreference(order.id),
      "Cache-Control": "private, no-store",
    },
  });
});
