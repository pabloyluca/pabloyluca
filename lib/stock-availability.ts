import type { CartLine, Product } from "./contracts";

export interface StockPortion {
  id: string;
  name: string;
  unit: string;
  portion: number;
  free: number;
  labels: string[];
}

type Selection = Pick<CartLine, "quantity" | "removed"> & { portions: StockPortion[] };

// PostgreSQL guarda las cantidades base con cuatro decimales.
export function shortages(selections: Selection[]) {
  const needs = new Map<string, { resource: StockPortion; needed: number }>();
  for (const { portions, quantity, removed } of selections) {
    for (const resource of portions) {
      if (resource.labels.some(label => removed.includes(label))) continue;
      const total = needs.get(resource.id) ?? { resource, needed: 0 };
      total.needed += Math.round(resource.portion * 10000) * quantity;
      needs.set(resource.id, total);
    }
  }
  return [...needs.values()].flatMap(({ resource, needed }) => {
    const missing = (needed - Math.round(resource.free * 10000)) / 10000;
    return missing > 0 ? [{ name: resource.name, unit: resource.unit, missing }] : [];
  });
}

export function posStockIssue(products: Product[], lines: CartLine[]) {
  const selections: Selection[] = [];
  for (const line of lines) {
    const product = products.find(p => p.id === line.productId);
    if (!product?.available || product.archived) return "Producto desactivado en catálogo.";
    const portions = line.cheese ? product.stockPortions?.vegan : product.stockPortions?.standard;
    if (!portions?.length) return "Falta una receta para esta opción.";
    selections.push({ ...line, portions });
  }
  const missing = shortages(selections);
  return missing.length ? "Falta " + missing.map(m =>
    m.name + " (" + m.missing.toLocaleString("es-MX", { maximumFractionDigits: 4 }) + " " + (m.missing === 1 && m.unit === "bolas" ? "bola" : m.unit) + ")"
  ).join(", ") + "." : "";
}
