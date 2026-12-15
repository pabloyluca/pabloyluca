import type { Product } from "./contracts";

export const NOCCIOLA_ID = "00000000-0000-4000-8001-000000000149";
export const NOCCIOLA_ALLERGENS =
  "Contiene trigo, avellanas, leche y soya. Pendiente de confirmar con las etiquetas de los insumos.";

// El servidor determina la modalidad a partir del catálogo, nunca del carrito.
export type PizzaMode = "Salata" | "Dolce";
type CatalogPizza = Pick<Product, "category">;

export function pizzaMode(product: CatalogPizza): PizzaMode {
  return product.category === "Le Dolci" ? "Dolce" : "Salata";
}

export const isDolce = (product: CatalogPizza) => pizzaMode(product) === "Dolce";

// La receta dulce es fija hasta habilitar la modalidad Dolce de PIZZA MIA.
export const canCustomizePizza = (product: CatalogPizza) => pizzaMode(product) === "Salata";
