import { ArrowRight, Plus } from "lucide-react";
import type { Product } from "@/lib/contracts";
import { NOCCIOLA_ALLERGENS, NOCCIOLA_ID } from "@/lib/dolci";
import { Dialog } from "./Dialog";
import { money } from "./utils";

type DessertProps = {
  product: Product;
  onAdd: () => void;
  disabled: boolean;
};

function Badges({ product }: { product: Product }) {
  return (
    <div className="pl-dolci-meta">
      {product.isNew && <span>NUEVA</span>}
      {!product.available && <strong>AGOTADA</strong>}
      <b>{product.sizeCm} cm</b>
    </div>
  );
}

export function DessertCard({ product, onAdd, disabled }: DessertProps) {
  return (
    <article className="pl-product pl-dessert">
      <img loading="lazy" width="840" height="560" src={product.image} alt={product.name} />
      <div className="pl-dessert-info">
        <Badges product={product} />
        <h3>{product.name}</h3>
        <p>{product.description}</p>
        {product.id === NOCCIOLA_ID && <small>{NOCCIOLA_ALLERGENS}</small>}
        <div className="pl-dessert-order">
          <strong>{money(product.price)} <small>MXN</small></strong>
          <button type="button" className="pl-primary" disabled={disabled || !product.available} onClick={onAdd}>
            {product.available ? <>Agregar al carrito <Plus size={16} /></> : "Agotada por hoy"}
          </button>
        </div>
      </div>
    </article>
  );
}

export function DessertOffer({ product, onAdd, onContinue, disabled }: DessertProps & {
  onContinue: () => void;
}) {
  // El cartel original lleva el precio impreso. Si cambia en el CMS,
  // usar la foto sin texto hasta recibir el nuevo arte de la campaña.
  const stale = product.promoImage === "/media/campanas/la-nocciola.webp" && product.price !== 14900;
  const promo = !stale && product.promoImage;
  const canAdd = product.available && !disabled;
  return (
    <Dialog title="¿Un postrecito?" onClose={onContinue}>
      <div className="pl-dessert-offer">
        <img src={promo || product.image} alt={product.name} width={promo ? 1024 : 840} height={promo ? 1024 : 560} />
        <Badges product={product} />
        <h3>{product.name} · {money(product.price)} MXN</h3>
        {product.available ? (
          <>
            {product.id === NOCCIOLA_ID && <small>{NOCCIOLA_ALLERGENS}</small>}
            <button type="button" className="pl-primary pl-wide" disabled={!canAdd} onClick={onAdd}>
              Agregar al pedido <Plus size={17} />
            </button>
          </>
        ) : <p>Agotada por hoy</p>}
        <button type="button" className={product.available ? "pl-dessert-skip" : "pl-primary pl-wide"} onClick={onContinue}>
          Continuar sin postre <ArrowRight size={17} />
        </button>
      </div>
    </Dialog>
  );
}
