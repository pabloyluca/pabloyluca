import { checkoutSession } from "./checkout-analytics";

type Event = "pizza_mia_viewed" | "pizza_mia_started" | "ingredient_added" | "ingredient_removed"
  | "half_and_half_enabled" | "pizza_named" | "pizza_mia_added_to_cart" | "pizza_mia_shared"
  | "pizza_mia_checkout_started";

let session = "";
const queue: string[] = [];
function flush() {
  window.removeEventListener("pagehide", flush);
  for (const body of queue.splice(0)) {
    try {
      void fetch("/api/checkout/events", {
        method: "POST",
        keepalive: true,
        referrerPolicy: "origin",
        headers: { "content-type": "application/json" },
        body,
      }).catch(() => {});
    } catch { /* La telemetría nunca bloquea una compra. */ }
  }
}

export function trackMia(event: Event, ingredient?: string) {
  try {
    if ((navigator as Navigator & {globalPrivacyControl?: boolean}).globalPrivacyControl) return;
    // El checkout genera otra sesión por intento. El vínculo sirve sólo para atribuir la venta.
    if (!session) {
      session = sessionStorage.getItem("pl-mia-session") || crypto.randomUUID();
      sessionStorage.setItem("pl-mia-session", session);
    }
    const checkout = event === "pizza_mia_checkout_started" ? checkoutSession() : undefined;
    queue.push(JSON.stringify({ id: crypto.randomUUID(), session, event, ingredient, checkout }));
    // Conservar el vínculo de checkout antes de navegar. En el constructor, dejar
    // pintar el cambio de precio antes de iniciar las peticiones de una pulsación.
    if (checkout || document.hidden || event === "pizza_mia_shared") flush();
    else if (queue.length === 1) {
      window.addEventListener("pagehide", flush, { once: true });
      requestAnimationFrame(() => window.setTimeout(flush, 0));
    }
  } catch { /* Una compra no depende de la disponibilidad de telemetría. */ }
}
