import { notFound, redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getPendingByToken } from "@/lib/domain";
import {
  configuration,
  gateway,
  paymentSettings,
} from "@/lib/integrations/mp-config";
import { MercadoBrick } from "@/components/store/MercadoBrick";
import { isCatalogCMS, isPublicCatalog, isVisualPreview } from "@/lib/mode";
import "@/styles/store.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Pago seguro · Pablo & Luca",
  robots: { index: false, follow: false },
  referrer: "same-origin" as const,
};
const money = (n: number) =>
  new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(
    n / 100,
  );
export default async function PaymentPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (isCatalogCMS() || isPublicCatalog() || isVisualPreview()) notFound();
  const { token } = await params,
    o = await getPendingByToken(token);
  if (!o) notFound();
  const d = await db();
  const [info] = await d.query<{
    email: string;
    payment_gateway: string;
    payment_status: string;
    submitted: boolean;
    payment_id: string | null;
  }>(
    `select email,payment_status,payment_gateway,(select payment_id from mp_attempts where order_id=o.id) payment_id,
    exists(select 1 from mp_attempts where order_id=o.id) submitted from orders o where id=$1`,
    [o.id],
  );
  if (
    o.status !== "pending" ||
    (info.submitted && (o.flow !== "pro" || (info.payment_id && !["rejected","cancelled"].includes(info.payment_status)))) ||
    Date.parse(o.expiresAt) <= Date.now()
  )
    redirect("/seguimiento/" + token);
  const mode = gateway(),
    cfg = await paymentSettings(d);
  const local =
    mode === "simulator" &&
    ["simulator", "legacy"].includes(info.payment_gateway);
  const active =
    mode === info.payment_gateway && cfg.enabled && (cfg.credit || cfg.debit);
  return (
    <main className="pl-store pl-track">
      <header>
        <a href="/">
          <img src="/media/logo-transparente.webp" alt="Pablo & Luca" />
        </a>
      </header>
      <section className="pl-track-card pl-payment-card">
        <small>Pedido #{o.number} · Paso 3 de 4</small>
        <h1>Pago seguro</h1>
        <dl className="pl-totals">
          {[
            ["Subtotal", o.subtotal],
            ["Descuento", o.discount ? -o.discount : 0],
            ["Envío", o.fee],
            ["Total en MXN", o.total],
          ].map(([k, v]) => (
            <div key={k} className={k === "Total en MXN" ? "pl-total" : ""}>
              <dt>{k}</dt>
              <dd>{money(Number(v))}</dd>
            </div>
          ))}
        </dl>
        {local ? (
          <form
            className="pl-test-pay"
            action="/api/sandbox/payment"
            method="post"
          >
            <h2>Simulador local</h2>
            <p>Elige el resultado de esta prueba de cocina.</p>
            <input type="hidden" name="token" value={token} />
            <button className="pl-primary" name="result" value="approved">
              Aprobar pago de prueba
            </button>
            <button name="result" value="rejected">
              Simular rechazo
            </button>
            <button name="result" value="processing">
              Simular procesamiento
            </button>
          </form>
        ) : active && o.flow === "pro" ? (
          <form action="/api/pagos/preferencia" method="post">
            <input type="hidden" name="token" value={token} />
            <button className="pl-primary">Pagar con Mercado Pago</button>
          </form>
        ) : active ? (
          <>
            <MercadoBrick
              publicKey={configuration().publicKey}
              token={token}
              amount={o.total / 100}
              email={info.email}
              credit={cfg.credit}
              debit={cfg.debit}
            />
            <small>Pago seguro procesado por Mercado Pago.</small>
          </>
        ) : (
          <p>Cobros desactivados. Vuelve al menú.</p>
        )}
        <a className="pl-back" href={"/seguimiento/" + token}>
          Consultar mi pedido
        </a>
      </section>
    </main>
  );
}
