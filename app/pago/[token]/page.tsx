import { notFound, redirect } from "next/navigation";
import { LockKeyhole, Store, Truck } from "lucide-react";
import type { MiaPart } from "@/lib/pizza-mia";
import { miaSummary } from "@/lib/mia-preparation";
import { webDb } from "@/lib/db";
import { getStaff } from "@/lib/auth";
import { stripeAccess } from "@/lib/integrations/stripe-config";
import { configuration, gateway } from "@/lib/integrations/mp-config";
import { PaymentOptions } from "@/components/store/PaymentOptions";
import { money } from "@/components/store/utils";
import { isPublicCatalog, isVisualPreview } from "@/lib/mode";
import "@/styles/store.css";
import "./payment.css";

export const dynamic = "force-dynamic";
export const viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" as const };
export const metadata = {
  title: "Pago seguro · Pablo & Luca",
  robots: { index: false, follow: false },
  referrer: "same-origin" as const,
};

type Item = {
  name: string; image: string; quantity: number; price: number;
  cheese: string | null; removed: string[]; mia: MiaPart[] | null;
};

export default async function PaymentPage({ params }: { params: Promise<{ token: string }> }) {
  if (isPublicCatalog() || isVisualPreview()) notFound();
  const { token } = await params;
  if (!/^[\w-]{40,80}$/.test(token)) notFound();
  // Una sola lectura mantiene el resumen, las opciones y el bloqueo en la misma instantánea.
  const d = await webDb();
  const [order] = await d.query<{
    number: number; total: number; discount: number; fee: number;
    flow: string; status: string; expired: boolean;
    enabled: boolean; credit: boolean; debit: boolean;
    email: string; payment_gateway: string; payment_status: string;
    submitted: boolean; payment_id: string | null; express: boolean;
    enabled_express: boolean; brick: boolean;
    mode: string; zone: string | null; items: Item[];
  }>(
    `select o.number,o.total,o.discount,o.fee,o.checkout_flow as flow,o.status,
      o.expires_at<=clock_timestamp() as expired,m.enabled,m.credit,m.debit,
      o.email,o.payment_status,o.payment_gateway,o.mode,z.name as zone,f.brick,
      (f.express and (f.apple_pay or f.google_pay or f.link)) enabled_express,
      (select payment_id from mp_attempts where order_id=o.id) payment_id,
      exists(select 1 from mp_attempts where order_id=o.id) submitted,
      exists(select 1 from stripe_attempts where order_id=o.id and status<>'cancelled') express,
      (select jsonb_agg(jsonb_build_object('name',i.name,'image',i.image,'quantity',i.quantity,
        'price',i.unit_price,'cheese',i.cheese,'removed',i.removed,'mia',i.mia->'items') order by i.name,i.id)
        from order_items i where order_id=o.id) items
     from orders o join checkout_flags f on f.singleton join mp_settings m on m.singleton
     left join delivery_zones z on z.id=o.zone_id where o.token=$1`,
    [token],
  );
  if (!order) notFound();
  if (order.status !== "pending" || order.express ||
      (order.submitted && (order.flow !== "pro" || (order.payment_id && !["rejected","cancelled"].includes(order.payment_status)))) ||
      order.expired) redirect("/seguimiento/" + token);

  const mode = gateway();
  const local = mode === "simulator" && ["simulator", "legacy"].includes(order.payment_gateway);
  const active = mode === order.payment_gateway && order.enabled && (order.credit || order.debit);
  const pickup = order.mode === "pickup";
  return (
    <main className="pl-store pl-track pl-payment">
      <header>
        <a href="/pizza-mia" aria-label="Pablo & Luca · Menú">
          <img src="/media/logo-transparente.webp" alt="Pablo & Luca" fetchPriority="high" width="128" height="73" />
        </a>
      </header>
      <div className="pl-payment-sheet">
        <section className="pl-order-brief" aria-labelledby="pl-order-title">
          <div className="pl-payment-lines">
            <div className="pl-payment-title">
              <h1 id="pl-order-title">Tu pedido</h1>
              <span>#{String(order.number).padStart(4, "0")}</span>
            </div>
            {order.items.length > 2 && (
              <p className="pl-payment-more">
                {order.items.reduce((n, item) => n + item.quantity, 0)} pizzas · Desliza para ver el pedido completo
              </p>
            )}
            <ul aria-label="Pizzas del pedido" tabIndex={order.items.length > 2 ? 0 : undefined}>
              {order.items.map((item, i) => (
                <li key={i}>
                  <img src={item.image} alt="" width="60" height="60" />
                  <div>
                    {item.quantity} × {item.name}
                    {item.mia && (
                      <details>
                        <summary>Ver ingredientes</summary>
                        {miaSummary(item.mia).map(({ side, title, text }) => (
                          <small key={side}><b>{title}</b> · {text}</small>
                        ))}
                      </details>
                    )}
                    {item.cheese && <small>Queso vegano</small>}
                    {!!item.removed?.length && <small>Sin {item.removed.join(", ")}</small>}
                  </div>
                  <strong>{money(item.quantity * item.price)}</strong>
                </li>
              ))}
            </ul>
            {order.discount > 0 && <div className="pl-adjustment">Descuento <strong>−{money(order.discount)}</strong></div>}
            <div className="pl-adjustment">
              {pickup ? <Store size={17} /> : <Truck size={17} />}
              {pickup ? "Recolección" : order.zone ? "Entrega · " + order.zone : "Envío"}
              <strong>{order.fee ? money(order.fee) : "Gratis"}</strong>
            </div>
          </div>
          <div className="pl-pay-total">
            Total <strong><small>MXN</small> {money(order.total)}</strong>
          </div>
        </section>
        <section className="pl-methods" aria-label="Pago seguro">
          {active && order.flow === "pro" ? (
            <form action="/api/pagos/preferencia" method="post">
              <input type="hidden" name="token" value={token} />
              <button className="pl-primary pl-wide">Pagar con Mercado Pago</button>
            </form>
          ) : local || active ? (
            <PaymentOptions token={token} amount={order.total} local={local} credit={order.credit}
              debit={order.debit} email={order.email} brick={order.brick} express={order.enabled_express && await stripeAccess(getStaff)}
              publicKey={local ? "" : configuration(true, true).publicKey} />
          ) : <p>Cobros desactivados. Vuelve al menú.</p>}
          <p className="pl-secure"><LockKeyhole size={14} />Pago seguro y cifrado</p>
        </section>
      </div>
      <footer><a href={"/seguimiento/" + token}>Consultar mi pedido</a></footer>
    </main>
  );
}
