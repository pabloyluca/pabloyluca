"use client";
import { useState } from "react";
import { ChevronRight, Leaf } from "lucide-react";
import type { Product } from "@/lib/contracts";
import { Stepper } from "./ProductEditor";
import { money } from "./utils";

export function ProductCard({
  product,
  orderDisabled = false,
  surcharge,
  onOpen,
  onAdd = onOpen,
  stockIssue,
}: {
  product: Product;
  orderDisabled?: boolean;
  surcharge: number;
  stockIssue?: (quantity: number) => string;
  onOpen: (id: string, qty: number) => void;
  onAdd?: (id: string, qty: number) => void;
}) {
  const [qty, setQty] = useState(1);
  const issue = stockIssue?.(qty);
  const available = stockIssue ? !issue : product.available;
  return (
    <article
      className={`pl-product ${!available ? "unavailable" : ""}`}
    >
      <button
        type="button"
        className="pl-product-photo"
        onClick={() => onOpen(product.id, qty)}
        aria-label={`Personalizar ${product.name}`}
      >
        <img
          loading="lazy"
          width="226"
          height="159"
          src={product.image}
          alt={product.name}
        />
        {!available && <span>Agotada</span>}
      </button>
      <div className="pl-product-body">
        <button
          type="button"
          className="pl-product-title"
          onClick={() => onOpen(product.id, qty)}
        >
          <h3>{product.name}</h3>
          <strong>{money(product.price)}</strong>
        </button>
        {product.cheeseMode === "native" &&
          product.dietClass === "vegan" &&
          product.dietVerified && (
            <small className="pl-vegan">
              <Leaf size={13} /> VEGANA
            </small>
          )}
        <p>{product.description}</p>
        {product.canSwap && (
          <small className="pl-cheese-hint">
            Disponible con queso vegano +{money(surcharge)}
          </small>
        )}
        <div className="pl-product-actions">
          <Stepper name={product.name} quantity={qty} onChange={setQty} />
          <button
            type="button"
            className="pl-add"
            disabled={orderDisabled || !available}
            onClick={() => onAdd(product.id, qty)}
            aria-label={`Agregar ${product.name}`}
          >
            Agregar <span>+</span>
          </button>
        </div>
        <small className={`pl-stock ${available ? "is-in" : ""}`}>
          <i />
          {available ? "Disponible" : "Agotada"}
        </small>
        {issue && <small className="pl-stock">{issue}</small>}
      </div>
      <button
        type="button"
        className="pl-row-open"
        aria-label={`Ver opciones de ${product.name}`}
        onClick={() => onOpen(product.id, qty)}
      >
        <ChevronRight size={18} />
      </button>
    </article>
  );
}
