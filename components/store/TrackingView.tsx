"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { OrderStatus, Tracking } from "@/lib/contracts";
import { ArrowLeft, Check, ChefHat, Clock3, MapPin, Truck } from "lucide-react";
import { Live } from "@/components/Live";
import { MercadoBrick } from "./MercadoBrick";
import { financialStatus } from "@/lib/financial-status";
import { money, CART_KEY, requestJson, statusNames } from "./utils";

export function TrackingView({
  token,
  publicKey,
  expressKey,
}: {
  token: string;
  publicKey?: string;
  expressKey?: string;
}) {
  const [order, setOrder] = useState<Tracking | null>(null);
  const [error, setError] = useState("");
  const [online, setOnline] = useState(true);
  const [challenge, setChallenge] = useState("");
  const [verifying, setVerifying] = useState(false);
  const version = useRef(0);
  async function verify() {
    if (verifying || !challenge || !expressKey) return;
    setVerifying(true);
    try {
      const { loadStripe } = await import("@stripe/stripe-js/pure");
      const stripe = await loadStripe(expressKey, { locale: "es-419" });
      if (!stripe) throw Error();
      await stripe.handleNextAction({ clientSecret: challenge });
      await requestJson("/api/pagos/express", {
        method: "POST", referrerPolicy: "origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      refresh();
    } catch {
      setError("No se pudo verificar el pago. Consulta tu pedido antes de intentarlo otra vez.");
    } finally {
      setVerifying(false);
    }
  }
  const refresh = useCallback(() => {
    const current = ++version.current;
    requestJson<Tracking>("/api/track/" + encodeURIComponent(token))
      .then((result) => {
        if (current !== version.current) return;
        setOrder(result);
        setError("");
        const paid = result.paid > 0;
        const closed =
          result.status === "cancelled" &&
          !["processing", "disputed"].includes(result.paymentStatus);
        if (paid || closed) {
          try {
            const purchase = JSON.parse(
              sessionStorage.getItem("pl:submitted-cart") || "null",
            );
            if (purchase?.token === token) {
              if (paid && localStorage.getItem(CART_KEY) === purchase.cart)
                localStorage.removeItem(CART_KEY);
              sessionStorage.removeItem("pl:submitted-cart");
              sessionStorage.removeItem("pl:pending-checkout");
            }
          } catch {
            /* Tracking works without browser storage. */
          }
        }
      })
      .catch((e) => {
        if (current === version.current)
          setError(
            e instanceof Error ? e.message : "No encontramos el pedido.",
          );
      });
  }, [token]);
  useEffect(() => {
    refresh();
    setOnline(navigator.onLine);
    const restored = () => setOnline(true);
    const lost = () => setOnline(false);
    window.addEventListener("online", restored);
    window.addEventListener("offline", lost);
    window.addEventListener("pl:change", refresh);
    return () => {
      window.removeEventListener("online", restored);
      window.removeEventListener("offline", lost);
      window.removeEventListener("pl:change", refresh);
    };
  }, [refresh]);
  useEffect(() => {
    if (
      !order?.attempt ||
      verifying ||
      !["pending", "processing"].includes(order.paymentStatus) ||
      !online
    )
      return;
    let active = true;
    const poll = async () => {
      try {
        const result = await requestJson<{ status?: string; clientSecret?: string }>(order.stripeAttempt ? "/api/pagos/express" : "/api/pagos/conciliar", {
          method: "POST", referrerPolicy: "origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        });
        if (active && order.stripeAttempt)
          setChallenge(result.status === "action" && result.clientSecret ? result.clientSecret : "");
      } catch {
        /* El webhook sigue activo. */
      }
      if (active) refresh();
    };
    if (order.stripeAttempt) void poll();
    const timer = window.setInterval(poll, 12000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [order?.attempt, order?.stripeAttempt, order?.paymentStatus, online, token, refresh, verifying]);
  const cancelReason: Record<string, string> = {
    not_created: "No se pudo iniciar el pago. La reserva quedó liberada.",
    rejected:
      "El proveedor rechazó el pago. Puedes volver al menú para intentarlo de nuevo.",
    expired: "La reserva venció antes de confirmar el pago.",
    refunded: "El proveedor informó un reembolso de este pedido.",
    charged_back: "El proveedor informó una reversión del pago.",
  };
  const steps: OrderStatus[] = [
    "confirmed",
    "preparing",
    "baking",
    "ready",
    ...(order?.mode === "delivery"
      ? (["dispatched", "delivered"] as OrderStatus[])
      : (["picked_up"] as OrderStatus[])),
  ];
  const current = order ? steps.indexOf(order.status) : -1;
  return (
    <main className="pl-store pl-track">
      <Live audience="public" />
      <header>
        <a href="/pizza-mia">
          <img src="/media/logo-transparente.webp" alt="Pablo & Luca" />
        </a>
      </header>
      <section className="pl-track-card">
        <a className="pl-back" href="/pizza-mia">
          <ArrowLeft size={16} />
          Volver al menú
        </a>
        <h1>Tu pedido</h1>
        {!online && (
          <p className="pl-note">
            Sin conexión. El estado se actualizará cuando vuelvas a conectarte.
          </p>
        )}
        {error && (
          <p className="pl-danger" role="alert">
            {error}
          </p>
        )}
        {!order && !error && <p role="status">Consultando el pedido…</p>}
        {order && (
          <>
            <div className="pl-track-id">
              <span>Pedido #{String(order.number).padStart(4, "0")}</span>
              <strong>{statusNames[order.status]}</strong>
            </div>
            <p className="pl-track-mode">
              {order.mode === "pickup" ? (
                <MapPin size={18} />
              ) : (
                <Truck size={18} />
              )}{" "}
              {order.mode === "pickup"
                ? "Recolección en cocina"
                : "Entrega a domicilio"}
            </p>
            <section className="pl-receipt" aria-label="Resumen del pedido">
              <strong>
                {financialStatus[order.paymentStatus] || order.paymentStatus}
              </strong>
              {order.products.map((p, i) => (
                <p key={i} className="wrap-anywhere">
                  {p.quantity} × {p.name}
                  {p.cheese ? " · Queso vegano" : ""}
                  {p.note && " · " + p.note}
                  {p.mia?.map(({ side, title, text }) => (
                    <small key={side} className="block"><b>{title}</b> · {text}</small>
                  ))}
                </p>
              ))}
              {order.address && <p>Entrega en {order.address}</p>}
              <p>
                Importe pagado <strong>{money(order.paid)} MXN</strong>
              </p>
              {order.refunded > 0 && (
                <p>Importe revertido {money(order.refunded)} MXN</p>
              )}
              {order.estimatedAt && !["cancelled","review"].includes(order.status) && <p>
                {order.mode === "pickup" ? "Recolección estimada" : "Entrega estimada"} · {new Date(order.estimatedAt).toLocaleTimeString("es-MX",{timeZone:"America/Cancun",hour:"2-digit",minute:"2-digit"})}
              </p>}
              {order.eta && (
                <p>
                  Salida estimada del horno ·{" "}
                  {new Date(order.eta).toLocaleTimeString("es-MX", {
                    timeZone: "America/Cancun",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
              )}
            </section>
            {order.stripeAttempt && order.status === "pending" && challenge && expressKey && (
              <button type="button" className="pl-primary pl-wide" onClick={verify} disabled={!online || verifying}>
                {verifying ? "Verificando…" : "Completar verificación"}
              </button>
            )}
            {!order.stripeAttempt && order.flow !== "pro" && publicKey && order.paymentId && (
              <MercadoBrick
                publicKey={publicKey}
                token={token}
                paymentId={order.paymentId}
                challenge={order.challenge}
              />
            )}
            {order.status === "pending" &&
              (!order.attempt || (order.flow === "pro" && (!order.paymentId || ["rejected","cancelled"].includes(order.paymentStatus)))) &&
              ["pending","rejected","cancelled"].includes(order.paymentStatus) && (
                <a className="pl-back" href={"/pago/" + token}>
                  Continuar al pago
                </a>
              )}
            {order.status === "pending" && (
              <p className="pl-note">
                <Clock3 size={16} />{" "}
                {order.paymentStatus === "rejected"
                  ? "El proveedor rechazó el pago."
                  : "En espera de confirmación del proveedor de pago."}
              </p>
            )}
            {order.status === "review" || order.status === "cancelled" ? (
              <p className="pl-note">
                {order.status === "review"
                  ? "La cocina está revisando una incidencia con el pedido."
                  : (cancelReason[order.paymentStatus] ??
                    "El pedido ha sido cancelado.")}
              </p>
            ) : (
              <ol className="pl-track-steps">
                {steps.map((step, i) => (
                  <li
                    key={step}
                    className={i <= current ? "done" : ""}
                    aria-current={i === current ? "step" : undefined}
                  >
                    <i>
                      {i < current ? (
                        <Check size={16} />
                      ) : i === current ? (
                        <ChefHat size={16} />
                      ) : null}
                    </i>
                    {statusNames[step]}
                  </li>
                ))}
              </ol>
            )}
            <small>
              Última actualización ·{" "}
              {new Intl.DateTimeFormat("es-MX", {
                timeZone: "America/Cancun",
                hour: "2-digit",
                minute: "2-digit",
                month: "short",
                day: "numeric",
              }).format(new Date(order.updatedAt))}
            </small>
          </>
        )}
        <button
          className="pl-primary pl-wide"
          type="button"
          disabled={!online}
          onClick={refresh}
        >
          Actualizar estado
        </button>
      </section>
    </main>
  );
}
