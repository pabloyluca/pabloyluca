import { api, HttpError, json } from "@/lib/http";
import { webDb as db } from "@/lib/db";
import { recordPayment, verifiedPayment } from "@/lib/integrations/mercadopago";
import { configuration, simulator } from "@/lib/integrations/mp-config";
import { SignatureError } from "@/lib/integrations/signature";
import { afterWrite } from "@/lib/after-write";
export const POST = api(async (req) => {
  if (simulator()) throw new HttpError(404, "Modo simulador.");
  configuration();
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
    let diagnostic = "Error " + code;
    if (code === 401) {
      const params = new URL(req.url).searchParams;
      const present = (flag: boolean) => flag ? "sí" : "no";
      const resource = params.get("data.id") ?? "";
      const requestId = req.headers.get("x-request-id") ?? "";
      diagnostic += " · " + [
        "motivo=" + (e instanceof SignatureError ? e.reason : "otro"),
        "recurso sin verificar=" + (/^\d{1,30}$/.test(resource) ? resource : "ausente"),
        "solicitud=" + (/^[a-f0-9-]{36}$/i.test(requestId) ? requestId : "otro formato"),
        "data.id=" + present(/^\d{1,30}$/.test(params.get("data.id") ?? "")),
        "IPN=" + present(params.has("topic") && params.has("id")),
        "x-signature=" + present(req.headers.has("x-signature")),
        "x-request-id=" + present(req.headers.has("x-request-id")),
      ].join(", ");
    }
    await d.query("insert into mp_webhook_audit(result) values($1)", [
      diagnostic,
    ]);
    throw e;
  }
});
