/** Contrato de tienda. Las selecciones nunca incluyen precios, costos ni gramajes. */
export type MiaSide = "whole" | "left" | "right";
export type MiaTopping = { key: string; side: MiaSide; quantity: number };
export type MiaSelection = { name: string; toppings: MiaTopping[] };
export type MiaPart = {
  ingredientId: string;
  name: string;
  quantity: number;
  unit: string;
  category: string;
  side: MiaSide;
  stage: "base" | "bake" | "fresh" | "box";
  servings: number;
  replacement?: string;
};

export type MiaIngredient = {
  key: string;
  enabled: boolean;
  price: number;
  halfPrice: number;
  grams: number;
  maxQuantity: number;
  asset: string;
  incompatible: string[];
};
export type MiaConfig = {
  enabled: boolean;
  hero: boolean;
  title: string;
  subtitle: string;
  cta: string;
  basePrice: number;
  halves: boolean;
  names: boolean;
  maxToppings: number;
  minMargin: number;
  allowUndercut: boolean;
  baseImage: string;
  ingredients: MiaIngredient[];
};
export type MiaOption = Omit<MiaIngredient, "grams" | "enabled"> & {
  name: string;
  available: boolean;
  halfAvailable: boolean;
  // Límite de medias porciones para una sola pizza. Nunca publica el stock.
  portions: number;
};
export type MiaMenu = Omit<MiaConfig, "ingredients" | "enabled" | "allowUndercut" | "minMargin"> & {
  productId: string;
  available: boolean;
  veganAvailable: boolean;
  sizeCm: number;
  ingredients: MiaOption[];
  floors: { price: number; halves: Record<string, number> }[];
};

export const miaNames: Record<string, string> = {
  pepperoni: "Pepperoni", funghi: "Champiñones", olive: "Aceitunas",
  serrano: "Jamón serrano", salmon: "Salmón ahumado", tonno: "Atún",
  fresca: "Mozzarella fresca", arugula: "Arúgula", vegan: "Queso vegano",
  basil: "Albahaca", mozzarella: "Mozzarella",
};

export const miaName = (raw: string) => raw.normalize("NFC")
  .replace(/[^a-zA-ZáéíóúüñÁÉÍÓÚÜÑ0-9 .'&¡!¿?\-]/g, "")
  .replace(/ +/g, " ").trim().slice(0, 32).trim();

const portions = (selection: MiaSelection, key: string) =>
  selection.toppings.reduce((n, t) => n + (t.key === key ? t.quantity * (t.side === "whole" ? 2 : 1) : 0), 0);

function extras(menu: MiaMenu, selection: MiaSelection) {
  return selection.toppings.reduce((sum, t) => {
    const option = menu.ingredients.find(i => i.key === t.key);
    return sum + (option ? (t.side === "whole" ? option.price : option.halfPrice) * t.quantity : 0);
  }, 0);
}

export function miaPrice(menu: MiaMenu, selection: MiaSelection) {
  let price = menu.basePrice + extras(menu, selection);
  for (const floor of menu.floors) {
    if (price < floor.price && Object.entries(floor.halves).every(([k, n]) => portions(selection, k) >= n))
      price = floor.price;
  }
  return price;
}

export function miaAdjustment(menu: MiaMenu, selection: MiaSelection) {
  return miaPrice(menu, selection) - menu.basePrice - extras(menu, selection);
}

export function miaIssue(menu: MiaMenu, selection: MiaSelection): string {
  if (!menu.available && !menu.veganAvailable) return "La base está temporalmente agotada.";
  if (!menu.available && !selection.toppings.some(t => t.key === "vegan"))
    return "Mozzarella agotada. Puedes sustituirla por queso vegano.";
  if (selection.name && !menu.names) return "Los nombres personalizados están desactivados.";
  for (const t of selection.toppings) {
    const option = menu.ingredients.find(i => i.key === t.key);
    if (!option) return "Uno de los ingredientes ya no está disponible.";
    if (!Number.isInteger(t.quantity) || t.quantity < 1 || t.quantity > option.maxQuantity)
      return "Revisa la cantidad de " + option.name + ".";
    if (t.side !== "whole" && (!menu.halves || t.key === "vegan"))
      return "Esta opción requiere una pizza completa.";
    if (portions(selection, t.key) > option.portions)
      return option.name + " · Temporalmente agotado para esta porción.";
  }
  for (const side of ["left", "right"]) {
    const here = selection.toppings.filter(t => t.side === "whole" || t.side === side);
    const keys = new Set(here.map(t => t.key));
    if (keys.size !== here.length) return "Ingrediente repetido en la misma mitad.";
    if (here.reduce((sum, t) => sum + (t.key === "vegan" ? 0 : t.quantity), 0) > menu.maxToppings)
      return "Elige hasta " + menu.maxToppings + " porciones por lado.";
    for (const option of menu.ingredients) {
      if (!keys.has(option.key)) continue;
      const conflict = option.incompatible.find(k => keys.has(k));
      if (conflict) return option.name + " y " + miaNames[conflict] + " no se pueden combinar.";
    }
  }
  return "";
}
