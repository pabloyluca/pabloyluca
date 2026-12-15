import type { MiaPart } from "./pizza-mia";

const regions = {
  whole: "Completa",
  left: "Mitad izquierda",
  right: "Mitad derecha",
};

function position(item: MiaPart) {
  if (item.category === "masa") return 0;
  if (item.category === "salsa") return 1;
  return item.stage === "base" ? 2 : item.stage === "bake" ? 3 : 4;
}

/** Trabaja sólo con la receta que se guardó al comprar, incluso al reimprimir. */
export function miaRegions(parts: MiaPart[]) {
  return (["whole", "left", "right"] as const).flatMap(side => {
    const ingredients = parts
      .filter(item => item.side === side && item.stage !== "box")
      .sort((a, b) => position(a) - position(b));
    return ingredients.length ? [{ side, title: regions[side], ingredients }] : [];
  });
}

export function miaSummary(parts: MiaPart[]) {
  return miaRegions(parts).map(({ side, title, ingredients }) => ({
    side,
    title,
    text: ingredients.map(item =>
      (item.servings > 1 ? item.servings + "× " : "") +
      item.name + (item.replacement ? " en lugar de " + item.replacement : ""),
    ).join(", "),
  }));
}
