import { ArrowRight, ArrowUpRight, MapPin } from "lucide-react";
import Link from "next/link";
import { StoreLinks } from "@/components/store/StoreLinks";
import { orderChannels } from "@/lib/storefront-menu";
import "@/styles/order-channels.css";

export const dynamic = "force-dynamic";
export { storefrontMetadata as generateMetadata } from "@/lib/storefront-metadata";

export default async function Home() {
  const { settings, rappi } = await orderChannels();
  const status = !settings.open
    ? "Cocina cerrada · Ver menú"
    : !settings.directEnabled
      ? "Solo consulta del menú"
      : !settings.delivery
        ? settings.pickup ? "Por ahora, solo recolección" : "Envíos en pausa"
        : "";
  const available = rappi?.enabled && rappi.url;
  return (
    <main className="order-entry">
      <StoreLinks />
      <div className="order-table" aria-hidden="true">
        <div className="order-pie order-pepperoni" />
        <div className="order-pie order-margherita" />
      </div>
      <section className="order-center" aria-labelledby="order-question">
        <img className="order-brand" src="/media/logo-transparente.webp" width="340" height="157"
          alt="Pablo & Luca · Pizza artesanal" />
        <h1 id="order-question">¿Cómo quieres <em>pedir?</em></h1>
        <nav className="order-choices" aria-label="Opciones para pedir">
          <Link className="order-choice order-direct" href="/pizza-mia">
            <span className="order-icon">
              <img src="/media/mia/hermanos.webp" width="120" height="146" alt="" />
            </span>
            <span className="order-copy">
              <strong>Ordena directo</strong>
              <span>Envío solo a Aqua, Huayacán.</span>
              {status && <small>{status}</small>}
            </span>
            <span className="order-action">
              <span>Ir a Pizza Mia</span> <ArrowRight aria-hidden="true" />
            </span>
          </Link>
          {rappi && (
            <a className="order-choice order-rappi" href={available || undefined}
              aria-disabled={!available || undefined} rel="noreferrer">
              <span className="order-icon">
                <img src="/media/rappi.svg" width="75" height="32" alt="" />
              </span>
              <span className="order-copy">
                <strong>Rappi</strong>
                <span>{available ? "Consulta la cobertura en la app." : "No disponible por ahora."}</span>
              </span>
              {available && <span className="order-action">
                <span>Abrir Rappi</span> <ArrowUpRight aria-hidden="true" />
              </span>}
            </a>
          )}
        </nav>
        <p className="order-place"><MapPin size={16} aria-hidden="true" /> Cancún, México</p>
      </section>
    </main>
  );
}
