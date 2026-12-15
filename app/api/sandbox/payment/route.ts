import { api, HttpError, sameOrigin } from "@/lib/http";
import { simulator } from "@/lib/integrations/mp-config";
import { db } from "@/lib/db";
import { lock } from "@/lib/domain/common";
import { renewPaymentReservation } from "@/lib/domain/commerce";
import { applyPayment, getPendingByToken } from "@/lib/domain";
import { afterWrite } from "@/lib/after-write";
export const POST = api(async (req) => {
  if (!simulator()) throw new HttpError(404, "Ruta desconocida.");
  sameOrigin(req);
  const values = await req.formData(),
    token = String(values.get("token")),
    status = values.get("result");
  if (status !== "approved" && status !== "rejected" && status !== "processing")
    throw new HttpError(400, "Simulación inválida.");
  const order = await getPendingByToken(token);
  if (!order) throw new HttpError(404, "Pedido desconocido.");
  const d = await db();
  const [row] = await d.query<{ payment_gateway: string }>(
    "select payment_gateway from orders where id=$1",
    [order.id],
  );
  if (!["legacy", "simulator"].includes(row.payment_gateway))
    throw new HttpError(
      409,
      "Este pedido requiere confirmación de Mercado Pago.",
    );
  if (order.status === "pending")
    await d.tx(async (tx) => {
      await lock(tx);
      const [allowed] = await tx.query("select 1 from checkout_flags where singleton and brick");
      if (!allowed) throw new HttpError(409, "El pago con tarjeta está desactivado.");
      await renewPaymentReservation(tx, order.id);
    });
  await applyPayment({
    eventId: "sandbox/" + order.id + "/" + status,
    paymentId: "sandbox-" + order.id,
    orderId: order.id,
    status,
    amount: order.total,
    fee: 0,
    currency: "MXN",
    updatedAt: new Date().toISOString(),
  });
  afterWrite(true);
  return new Response(null, {
    status: 303,
    headers: { Location: "/seguimiento/" + token, "Cache-Control": "no-store" },
  });
});
