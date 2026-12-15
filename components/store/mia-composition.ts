import {
  miaNames,
  type MiaMenu,
  type MiaSelection,
  type MiaTopping,
  type MiaSide,
} from "@/lib/pizza-mia";

export const sideLabel: Record<MiaSide, string> = {
  whole: "Completa",
  left: "Izquierda",
  right: "Derecha",
};
export const folder = "/media/mia/";
export const emptyMia: MiaSelection = { name: "", toppings: [] };
const allowed = [
  "pepperoni",
  "olive",
  "funghi",
  "salmon",
  "serrano",
  "tonno",
  "arugula",
  "fresca",
  "vegan",
];
const sides: MiaSide[] = ["whole", "left", "right"];
export function validMia(value: unknown): value is MiaSelection {
  const mia = value as MiaSelection;
  return (
    !!mia &&
    typeof mia.name === "string" &&
    mia.name.length <= 32 &&
    Array.isArray(mia.toppings) &&
    mia.toppings.length <= 17 &&
    mia.toppings.every(
      (t) =>
        t &&
        allowed.includes(t.key) &&
        sides.includes(t.side) &&
        [1, 2].includes(t.quantity),
    )
  );
}
export function summary(t: MiaTopping) {
  return (
    (t.side === "whole" ? "" : sideLabel[t.side] + " · ") +
    miaNames[t.key] +
    (t.quantity === 2 ? " × 2" : "")
  );
}

// La versión del enlace y las claves son estables aunque cambie el orden en Studio.
// Nunca se serializan nombres, precios, datos de cuenta ni textos del formulario.
export function shareHash(mia: MiaSelection) {
  return (
    "#mia-1-" +
    mia.toppings
      .map((t) => t.key + sides.indexOf(t.side) + t.quantity)
      .join(".")
  );
}
export function fromHash(hash: string): MiaSelection | null {
  if (!hash.startsWith("#mia-1-") || hash.length > 240) return null;
  const parts = hash.slice(7);
  const toppings = parts
    ? parts.split(".").map((x) => ({
        key: x.slice(0, -2),
        side: sides[Number(x.at(-2))],
        quantity: Number(x.at(-1)),
      }))
    : [];
  const result = { name: "", toppings };
  return validMia(result) && shareHash(result) === hash ? result : null;
}

export type Piece = {
  id: string;
  src: string;
  x: number;
  y: number;
  width: number;
  rotate: number;
  delay: number;
  z: number;
};
// Centros y diámetros en % de la toma. Posiciones propias para cada ingrediente,
// sin volver a distribuir los demás al cambiar porción, lado u orden de los clics.
const forms: Record<string, [number, number, number, number[][]]> = {
  pepperoni: [
    17,
    4,
    2,
    [
      [39, 23],
      [24, 37],
      [41, 43],
      [22, 56],
      [38, 62],
      [40, 78],
    ],
  ],
  funghi: [
    14,
    4,
    3,
    [
      [32, 29],
      [42, 36],
      [22, 45],
      [33, 53],
      [24, 65],
      [42, 71],
    ],
  ],
  olive: [
    7.4,
    4,
    4,
    [
      [40, 19],
      [28, 32],
      [19, 51],
      [44, 50],
      [33, 42],
      [34, 64],
      [30, 74],
      [45, 80],
      [19, 60],
    ],
  ],
  tonno: [
    21,
    2,
    5,
    [
      [37, 30],
      [25, 54],
      [39, 68],
    ],
  ],
  serrano: [
    23,
    4,
    6,
    [
      [35, 30],
      [24, 52],
      [37, 68],
    ],
  ],
  salmon: [
    24,
    4,
    6,
    [
      [33, 33],
      [32, 62],
    ],
  ],
  fresca: [
    12,
    2,
    7,
    [
      [42, 29],
      [25, 42],
      [39, 56],
      [29, 69],
    ],
  ],
  arugula: [
    14,
    2,
    8,
    [
      [34, 26],
      [20, 42],
      [40, 47],
      [25, 61],
      [38, 73],
      [36, 39],
      [42, 62],
    ],
  ],
};
// Studio puede sustituir una foto por un único recorte. En ese caso sólo se
// utiliza su URL y no se anticipan variantes de la fotografía anterior.
export function layerSources(option: MiaMenu["ingredients"][number]) {
  const prefix = folder + option.key;
  if (option.asset !== prefix + ".webp" || !forms[option.key]) return [option.asset];
  return Array.from({ length: forms[option.key][1] }, (_, index) =>
    prefix + (index || "") + ".webp",
  );
}

export function composition(menu: MiaMenu, mia: MiaSelection) {
  const pieces: Piece[] = [];
  function add(t: MiaTopping) {
    const option = menu.ingredients.find((i) => i.key === t.key);
    if (!option || !forms[t.key]) return;
    const [diameter, , z, coordinates] = forms[t.key];
    const sources = layerSources(option);
    const seed = t.key.charCodeAt(1) + t.key.length;
    for (let portion = 0; portion < t.quantity; portion++) {
      for (const right of [false, true]) {
        if ((right && t.side === "left") || (!right && t.side === "right"))
          continue;
        coordinates.forEach(([cx, cy], j) => {
          const n = j * 2 + Number(right) + portion * 17;
          const src = sources[(n + seed) % sources.length];
          const width = diameter * (0.97 + 0.085 * Math.cos(seed + 7 * n));
          const dx = portion ? Math.sin(3 * j + seed) * 8 : 0;
          const dy = portion ? Math.cos(3 * j + seed) * 8 : 0;
          const x = Math.max(
            12 + width / 2,
            Math.min(49 - width / 2, cx + dx + 1.5 * Math.cos(n * 4 + seed)),
          );
          const y = (right ? 100 - cy : cy) + dy + 1.6 * Math.sin(n * 3 + seed);
          const radius = 38.5 - width / 2;
          const yLimit = Math.sqrt(Math.max(0, radius ** 2 - (50 - x) ** 2));
          pieces.push({
            id: [t.key, right, portion, j].join("-"),
            src,
            x: right ? 100 - x : x,
            y: Math.max(50 - yLimit, Math.min(50 + yLimit, y)),
            width,
            rotate: (seed * 33 + n * 137) % 360,
            delay: (n % 12) * 25,
            z,
          });
        });
      }
    }
  }
  mia.toppings.forEach(add);
  pieces.push({
    id: "basil",
    src: folder + "basil.webp",
    x: 50,
    y: 50,
    width: 15,
    rotate: 21,
    delay: 0,
    z: 9,
  });
  return pieces.sort((a, b) => a.z - b.z || a.id.localeCompare(b.id));
}
export function bases(menu: MiaMenu, mia: MiaSelection) {
  const vegan = mia.toppings.some((t) => t.key === "vegan");
  if (!vegan && menu.baseImage !== folder + "base.webp")
    return [menu.baseImage];
  return [
    folder + "rim.webp",
    folder + "tomato.webp",
    folder + (vegan ? "plant" : "cheese") + ".webp",
  ];
}
