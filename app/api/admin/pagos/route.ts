import { z } from "zod";
import { api, body, json, managers, sameOrigin, staff } from "@/lib/http";
import {
  paymentDashboard,
  refundPayment,
  refreshTransaction,
  saveMethods,
} from "@/lib/integrations/mp-admin";
import { accountMethods } from "@/lib/integrations/mercadopago";
import { simulator } from "@/lib/integrations/mp-config";
import { isCatalogCMS } from "@/lib/mode";
import { afterWrite } from "@/lib/after-write";
export const GET = api(async () => {
  await staff(managers);
  if (isCatalogCMS()) return json({ error: "El cobro en línea está cerrado." }, 409);
  return json(await paymentDashboard());
});
export const POST = api(async (req) => {
  sameOrigin(req);
  const user = await staff(managers);
  const { action, input } = z
    .object({
      action: z.enum(["settings", "refund", "check", "sync"]),
      input: z.unknown(),
    })
    .parse(await body(req));
  if (isCatalogCMS())
    return json({ error: "Los cobros están cerrados en este entorno." }, 409);
  if (action === "check") {
    if (simulator()) return json({ message: "Simulador local activo." });
    const methods = (await accountMethods()).filter(
      (m) =>
        m.status === "active" &&
        ["credit_card", "debit_card"].includes(m.payment_type_id),
    );
    return json({
      message:
        "Medios activos en la cuenta: " +
        (methods.map((m) => m.id).join(", ") || "ninguno"),
    });
  }
  if (action === "sync") {
    const { paymentId } = z
      .object({ paymentId: z.string().min(1).max(100) })
      .parse(input);
    await refreshTransaction(paymentId);
    afterWrite(true);
    return json({ ok: true });
  }
  const result =
    action === "settings"
      ? await saveMethods(input, user.id)
      : await refundPayment(input, user.id);
  afterWrite();
  return json(result || { ok: true });
});
