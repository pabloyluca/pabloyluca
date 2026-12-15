"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronRight, CreditCard } from "lucide-react";
import type { StripeExpressCheckoutElement } from "@stripe/stripe-js";
import { trackCheckout } from "@/lib/checkout-analytics";
import { MercadoBrick } from "./MercadoBrick";
import { requestJson } from "./utils";

type Wallet = "apple_pay" | "google_pay" | "link";
type Config = Record<Wallet, boolean> & { publicKey: string };
type Capability = { brick: boolean; stripe: Config | null };
type Outcome = { status: "approved" | "pending" | "failed" | "action" | "review"; clientSecret?: string };
interface Props {
  token: string;
  amount: number;
  local: boolean;
  credit: boolean;
  debit: boolean;
  email: string;
  publicKey: string;
  brick: boolean;
  express: boolean;
}
const path = "/api/pagos/express";
const isWallet = (m: string): m is Wallet => m === "apple_pay" || m === "google_pay" || m === "link";

export function PaymentOptions({ token, amount, local, credit, debit, email, publicKey, brick, express }: Props) {
  const [card, setCard] = useState(!express);
  const [canUseCard, setCanUseCard] = useState(brick);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const host = useRef<HTMLDivElement>(null);
  const locked = useRef(false);
  const tracking = "/seguimiento/" + token;

  useEffect(() => {
    if (card || !express) return;
    const abort = new AbortController();
    let element: StripeExpressCheckoutElement | undefined;
    let selected: Wallet | undefined;
    let sent = false;
    let seen = false;
    function fallback() {
      if (!abort.signal.aborted && !locked.current) {
        setVisible(false);
        setCard(true);
      }
    }
    const timeout = window.setTimeout(fallback, 8500);
    function availability(available: boolean) {
      if (abort.signal.aborted) return;
      clearTimeout(timeout);
      if (!available) return fallback();
      setVisible(true);
      if (!seen) trackCheckout("express_checkout_available", undefined, token);
      seen = true;
    }
    async function mount() {
      const config = await requestJson<Capability>(path, { signal: abort.signal });
      if (abort.signal.aborted) return;
      setCanUseCard(config.brick);
      const cfg = config.stripe;
      if (!cfg) return fallback();
      const { loadStripe } = await import("@stripe/stripe-js/pure");
      if (abort.signal.aborted) return;
      const stripe = await loadStripe(cfg.publicKey, { locale: "es-419" });
      if (!stripe || abort.signal.aborted || !host.current) return fallback();
      const elements = stripe.elements({
        mode: "payment", currency: "mxn", amount,
        allowedPaymentMethodTypes: cfg.link ? ["card", "link"] : ["card"],
        appearance: { variables: { borderRadius: "10px" } },
      });
      element = elements.create("expressCheckout", {
        buttonHeight: 48,
        paymentMethodOrder: ["apple_pay", "google_pay", "link"],
        layout: { maxColumns: 1, maxRows: 3, overflow: "never" },
        paymentMethods: {
          applePay: cfg.apple_pay ? "auto" : "never",
          googlePay: cfg.google_pay ? "auto" : "never",
          link: cfg.link ? "auto" : "never",
          amazonPay: "never", paypal: "never", klarna: "never",
        },
      });
      element.on("loaderror", fallback);
      element.on("availablepaymentmethodschange", ({ paymentMethods: m }) => {
        availability(Boolean((cfg.apple_pay && m?.applePay?.available) ||
          (cfg.google_pay && m?.googlePay?.available) || (cfg.link && m?.link?.available)));
      });
      element.on("ready", ({ availablePaymentMethods: m }) => {
        if (!seen && m && ((cfg.apple_pay && m.applePay) || (cfg.google_pay && m.googlePay) ||
            (cfg.link && m.link))) availability(true);
      });
      element.on("click", event => {
        const method = event.expressPaymentType;
        if (!isWallet(method) || !cfg[method] || locked.current || abort.signal.aborted) return event.reject();
        locked.current = true;
        selected = method;
        setNotice("");
        setBusy(true);
        event.resolve();
        trackCheckout("payment_method_selected", method, token);
      });
      element.on("cancel", () => {
        if (sent || abort.signal.aborted) return;
        locked.current = false;
        setBusy(false);
        trackCheckout("payment_cancelled", selected, token);
        selected = undefined;
      });
      element.on("confirm", async event => {
        const method = event.expressPaymentType;
        if (sent || abort.signal.aborted) return;
        if (!isWallet(method) || !cfg[method] || method !== selected) {
          event.paymentFailed();
          locked.current = false;
          setBusy(false);
          return;
        }
        sent = true;
        trackCheckout("payment_started", method, token);
        let submitted = false;
        const post = (body: object) => requestJson<Outcome>(path, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body), signal: AbortSignal.timeout(22000),
        });
        try {
          const submission = await elements.submit();
          if (submission.error) throw Error();
          const { confirmationToken, error } = await stripe.createConfirmationToken({ elements });
          if (error || !confirmationToken) throw Error();
          submitted = true;
          let outcome = await post({ token, method, confirmationToken: confirmationToken.id });
          if (outcome.status === "action" && outcome.clientSecret) {
            await stripe.handleNextAction({ clientSecret: outcome.clientSecret });
            outcome = await post({ token });
          }
          if (outcome.status === "failed") {
            submitted = false;
            throw Error();
          }
          // El navegador no decide si el pago está aprobado. El seguimiento
          // lee únicamente el resultado verificado y conciliado por el servidor.
          window.location.assign(tracking);
        } catch {
          if (submitted) {
            window.location.assign(tracking);
            return;
          }
          event.paymentFailed();
          trackCheckout("payment_failed", method, token);
          setNotice("No se completó el pago. Puedes intentarlo de nuevo.");
          setBusy(false);
          sent = false;
          locked.current = false;
          selected = undefined;
        }
      });
      element.mount(host.current);
    }
    void mount().catch(fallback);
    return () => {
      abort.abort();
      clearTimeout(timeout);
      element?.destroy();
    };
  }, [amount, card, express, token, tracking]);

  return (
    <div className="pl-method-stack">
      {!card && (
        <>
          <div className="pl-wallet" data-waiting={!visible || undefined}>
            <h2>Pago express</h2>
            <div ref={host} />
          </div>
          {!visible && <p role="status" className="pl-connecting">Consultando opciones de pago…</p>}
          {notice && <p className="pl-danger" role="alert">{notice}</p>}
          {busy && <p role="status">Confirma el pago en tu dispositivo.</p>}
          {canUseCard && (
            <>
              {visible && <p className="pl-or">O paga de otra forma</p>}
              <button className="pl-card-choice" type="button" disabled={busy}
                onClick={() => {
                  if (locked.current) return;
                  setCard(true);
                  trackCheckout("payment_method_selected", "brick", token);
                }}>
                <CreditCard size={21} />
                <span>Tarjeta {credit === debit ? "de crédito o débito" : credit ? "de crédito" : "de débito"}
                  <small>{local ? "Simulador local" : "Mercado Pago"}</small>
                </span>
                <ChevronRight size={18} />
              </button>
            </>
          )}
        </>
      )}
      {card && (!canUseCard ? (
        <p role="status">No hay métodos de pago disponibles en este dispositivo. Prueba otro navegador compatible o vuelve al menú.</p>
      ) : local ? (
        <form className="pl-test-pay" action="/api/sandbox/payment" method="post">
          <h2>Simulador local</h2>
          <p>Pedido de prueba sin cobro real.</p>
          <input type="hidden" name="token" value={token} />
          <button className="pl-primary" name="result" value="approved">Aprobar pago de prueba</button>
          <button name="result" value="rejected">Simular rechazo</button>
          <button name="result" value="processing">Simular procesamiento</button>
        </form>
      ) : (
        <>
          <h2>Pago con tarjeta</h2>
          <MercadoBrick publicKey={publicKey} token={token} amount={amount / 100}
            email={email} credit={credit} debit={debit} />
          <small>Procesado por Mercado Pago</small>
        </>
      ))}
    </div>
  );
}
