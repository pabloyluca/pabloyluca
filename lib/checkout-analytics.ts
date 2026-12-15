type Step = "checkout_started" | "express_checkout_available" | "payment_method_selected" |
  "payment_started" | "payment_failed" | "payment_cancelled";
const key = "pl-checkout-session";
let memory: string | undefined;
export function checkoutSession() {
  try {
    const current = sessionStorage.getItem(key);
    if (current) return current;
    memory ??= crypto.randomUUID();
    sessionStorage.setItem(key, memory);
  } catch { /* La compra no depende del almacenamiento. */ }
  return memory ?? "";
}
export function trackCheckout(event: Step, method?: "apple_pay" | "google_pay" | "link" | "brick", _token?: string) {
  try {
    if (event === "checkout_started") {
      memory = crypto.randomUUID();
      sessionStorage.setItem(key, memory);
    }
    const session = checkoutSession();
    if (session) void fetch("/api/checkout/events", {
      method: "POST", keepalive: true, referrerPolicy: "origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session, event, method }),
    }).catch(() => {});
  } catch { /* Sin telemetría cuando el navegador la bloquea. */ }
}
