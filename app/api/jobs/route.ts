import { drainUberEvents,syncUberReady } from "@/lib/domain/uber-orders";
import { api, json } from "@/lib/http";
import { queueDailySummary } from "@/lib/domain";
import { deliverNotifications } from "@/lib/integrations/notifications";
import { signal } from "@/lib/local-events";
import { authorizeCron, paymentJobs } from "@/lib/integrations/payment-jobs";
export const GET = api(async req => {
  authorizeCron(req);
  await drainUberEvents();
  await syncUberReady();
  const results = await paymentJobs();
  await queueDailySummary();
  if (results.expired || results.stripe.checked) signal("public", "staff", "kitchen");
  return json({ ...results, ...(await deliverNotifications()) });
});
