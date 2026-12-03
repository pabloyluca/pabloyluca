import { api, HttpError, json } from "@/lib/http";
import { db } from "@/lib/db";
import { recordPayment, verifiedPayment } from "@/lib/integrations/mercadopago";
import { simulator } from "@/lib/integrations/mp-config";
import { afterWrite } from "@/lib/after-write";
export const POST = api(async (req) => {
  if (simulator()) throw new HttpError(404, "Modo simulador.");
  const d = await db();
  try {
    const event = await verifiedPayment(req);
    if (event) {
      const result = await recordPayment(event);
      await d.query(
        "insert into mp_webhook_audit(payment_id,result) values($1,$2)",
        [
          event.paymentId,
          result.duplicate
            ? "Duplicada"
            : result.stale
              ? "Anterior"
              : result.status === "review"
                ? "Requiere revisión"
                : "Procesada",
        ],
      );
      afterWrite(true);
    }
    return json({ received: true });
  } catch (e) {
    const code = e instanceof HttpError ? e.status : 500;
    await d.query("insert into mp_webhook_audit(result) values($1)", [
      "Error " + code,
    ]);
    throw e;
  }
});
