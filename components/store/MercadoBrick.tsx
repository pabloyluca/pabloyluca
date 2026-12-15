"use client";
import Script from "next/script";
import { trackCheckout } from "@/lib/checkout-analytics";
import { useEffect, useRef, useState } from "react";
import { requestJson } from "./utils";

type Form = {
  token: string;
  installments: number;
  payment_method_id: string;
  issuer_id?: string;
  payer: { email: string; identification?: object };
};
type Controller = { unmount(): void };
type SDK = new (
  key: string,
  options: { locale: string },
) => {
  bricks(): {
    create(kind: string, host: string, settings: object): Promise<Controller>;
  };
};
declare global {
  interface Window {
    MercadoPago?: SDK;
  }
}
interface Props {
  publicKey: string;
  token: string;
  amount?: number;
  email?: string;
  credit?: boolean;
  debit?: boolean;
  paymentId?: string;
  challenge?: { externalResourceURL: string; creq: string } | null;
}
export function MercadoBrick({
  publicKey,
  token,
  amount,
  email,
  credit,
  debit,
  paymentId,
  challenge,
}: Props) {
  const [loaded, setLoaded] = useState(false),
    [ready, setReady] = useState(false),
    [error, setError] = useState("");
  const busy = useRef(false);
  const creq = challenge?.creq,
    url = challenge?.externalResourceURL;
  useEffect(() => {
    if (!loaded || !window.MercadoPago) return;
    let active = true,
      controller: Controller | undefined;
    setReady(false);
    const onReady = () => {
      if (active) setReady(true);
    };
    const onError = () => {
      if (active)
        setError(
          "Mercado Pago no pudo cargar el formulario. Actualiza la página para reintentar.",
        );
    };
    async function onSubmit({ formData }: { formData: Form }) {
      if (busy.current) return;
      busy.current = true;
      trackCheckout("payment_method_selected", "brick", token);
      trackCheckout("payment_started", "brick", token);
      setError("");
      try {
        const {
          token: cardToken,
          issuer_id,
          installments,
          payment_method_id,
          payer,
        } = formData;
        const response = await requestJson<{ tracking: string }>(
          "/api/pagos/tarjeta",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              orderToken: token,
              form: {
                token: cardToken,
                issuer_id,
                installments,
                payment_method_id,
                payer,
              },
            }),
          },
        );
        window.location.assign(response.tracking);
      } catch (e) {
        trackCheckout("payment_failed", "brick", token);
        if (active)
          setError(
            e instanceof Error
              ? e.message
              : "Comprueba la conexión y consulta tu pedido.",
          );
        busy.current = false;
        throw e;
      }
    }
    const brick = new window.MercadoPago(publicKey, {
      locale: "es-MX",
    }).bricks();
    const settings = paymentId
      ? {
          initialization: {
            paymentId,
            additionalInfo:
              creq && url ? { externalResourceURL: url, creq } : undefined,
          },
          callbacks: { onReady, onError },
        }
      : {
          initialization: { amount, payer: { email } },
          customization: {
            paymentMethods: {
              ...(credit ? { creditCard: "all" } : {}),
              ...(debit ? { debitCard: "all" } : {}),
              minInstallments: 1,
              maxInstallments: 1,
            },
            visual: {
              style: {
                theme: "default",
                customVariables: {
                  baseColor: "#214833",
                  borderRadiusMedium: "8px",
                },
              },
            },
          },
          callbacks: { onReady, onError, onSubmit },
        };
    brick
      .create(paymentId ? "statusScreen" : "payment", "mp-brick", settings)
      .then((value) => {
        if (active) controller = value;
        else value.unmount();
      })
      .catch(onError);
    return () => {
      active = false;
      controller?.unmount();
    };
  }, [
    loaded,
    publicKey,
    token,
    amount,
    email,
    credit,
    debit,
    paymentId,
    creq,
    url,
  ]);
  return (
    <>
      <Script
        src="https://sdk.mercadopago.com/js/v2"
        strategy="afterInteractive"
        onReady={() => setLoaded(true)}
        onError={() =>
          setError(
            "Revisa tu conexión. El formulario de Mercado Pago no pudo cargarse.",
          )
        }
      />
      {!ready && !error && <p role="status">Conectando con Mercado Pago…</p>}
      <div id="mp-brick" />
      {error && (
        <p className="pl-danger" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
