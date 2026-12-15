import { api, json } from "@/lib/http";
import { afterWrite } from "@/lib/after-write";
import { authorizeCron, paymentJobs } from "@/lib/integrations/payment-jobs";

// Conciliación aislada para catalog-cms. No ejecuta trabajos del POS o de otras plataformas.
export const GET = api(async req => {
  authorizeCron(req);
  const results = await paymentJobs();
  if (results.expired || results.reconciled || results.stripe.checked) afterWrite();
  return json(results);
});
