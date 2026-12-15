import { createHash } from "node:crypto";
import { z } from "zod";
import type { CartLine, Product, Settings } from "../contracts";
import type { DB } from "../db";
import { usesLocalData } from "../mode";
import published from "../published-menu.json";
import {
  miaAdjustment, miaIssue, miaName, miaNames, miaPrice,
  type MiaConfig, type MiaMenu, type MiaPart, type MiaSelection,
} from "../pizza-mia";
import { clean, doughSQL, requireState, stockSQL } from "./common";

// Referencias estables del ERP. Sólo se admiten los complementos aprobados.
const initial: Record<string, [number, number, MiaPart["stage"]]> = {
  //           id, gramos, montaje
  pepperoni: [3, 50, "bake"],
  funghi: [13, 56.7, "bake"],
  olive: [14, 30, "bake"],
  serrano: [19, 50, "fresh"],
  salmon: [6, 40, "fresh"],
  tonno: [7, 50, "fresh"],
  fresca: [20, 42.5, "fresh"],
  arugula: [15, 15, "fresh"],
  vegan: [10, 113.4, "base"],
};
const ingredientId = (id: number) => "00000000-0000-4000-8002-" + String(id).padStart(12, "0");
const productId = (id: number) => "00000000-0000-4000-8001-" + String(id).padStart(12, "0");
const keys = Object.keys(initial);
const keySchema = z.enum(keys);
const price = z.number().int().min(0).max(100000);
const asset = z.string().max(1800).refine(value => {
  if (/^\/media\/mia\/[a-z0-9-]+\.webp$/.test(value) || /^\/api\/files\/product-[a-f0-9-]{36}\.webp$/.test(value)) return true;
  try {
    const url = new URL(value);
    return !url.username && !url.password && !url.search && !url.hash &&
      url.origin === process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") &&
      /^\/storage\/v1\/object\/public\/pl-products\/product-[a-f0-9-]{36}\.webp$/.test(url.pathname);
  } catch { return false; }
});
export const miaConfigSchema = z.object({
  enabled: z.boolean(), hero: z.boolean(), title: clean(32), subtitle: clean(100), cta: clean(36),
  baseImage: asset, basePrice: price.positive(), halves: z.boolean(), names: z.boolean(),
  // Las configuraciones anteriores de Studio aún pueden incluir este campo.
  maxToppings: z.number().int().min(1).max(8).optional(),
  minMargin: z.number().min(0).max(100),
  allowUndercut: z.boolean(),
  ingredients: z.array(z.object({
    key: keySchema, enabled: z.boolean(), price, halfPrice: price,
    grams: z.number().min(0.1).max(300).multipleOf(0.001),
    maxQuantity: z.number().int().min(1).max(2),
    asset, incompatible: z.array(keySchema).max(keys.length - 1),
  }).strict().refine(i => !i.incompatible.includes(i.key) && (i.key !== "vegan" || i.maxQuantity === 1)))
    .length(keys.length).refine(items => new Set(items.map(i => i.key)).size === keys.length),
}).strict().transform(({ maxToppings: _legacyLimit, ...config }) => config);
export const miaSelectionSchema = z.object({
  name: z.string().max(32).transform(miaName).default(""),
  toppings: z.array(z.object({
    key: keySchema, quantity: z.number().int().min(1).max(2), side: z.enum(["whole", "left", "right"]),
  }).strict()).max(17),
}).strict();

const previewRates = z.object({
  basePrice: price.positive(),
  extras: z.record(keySchema, z.tuple([price, price])),
}).strict();

function readPreviewRates() {
  if (process.env.VERCEL_ENV === "production" ||
      !["sandbox", "visual-preview"].includes(process.env.COMMERCE_MODE ?? "")) return;
  const raw = process.env.PIZZA_MIA_PREVIEW_RATES;
  if (!raw) return;
  try {
    return previewRates.parse(JSON.parse(raw));
  } catch {
    throw new Error("Formato de tarifas de prueba incorrecto.");
  }
}

export function defaultMiaConfig(enabled = false): MiaConfig {
  // QA sin tabla privada usa valores ficticios. El borrador comercial comienza
  // desactivado, sin complementos a la venta y con la base pública del catálogo.
  const rates = enabled ? readPreviewRates() : undefined;
  const basePrice = enabled ? (rates?.basePrice ?? 15000) :
    published.products.find(p => p.id === productId(1))!.price;
  return {
    enabled, hero: true, title: "PIZZA MIA!", subtitle: "Tu imaginación. Nuestra masa artesanal.",
    cta: "Agregar al carrito", baseImage: "/media/mia/base.webp",
    basePrice, halves: true, names: true,
    minMargin: 0, allowUndercut: false,
    ingredients: keys.map(key => {
      const [, grams] = initial[key];
      const [price, halfPrice] = rates?.extras[key] ?? (enabled ? [1700, 900] : [0, 0]);
      return {
        key, enabled, grams, price, halfPrice,
        maxQuantity: ["pepperoni", "funghi", "olive", "fresca"].includes(key) ? 2 : 1,
        asset: "/media/mia/" + key + ".webp",
        incompatible: key === "vegan" ? ["fresca"] : [],
      };
    }),
  };
}

// Equivalencias comerciales en medias porciones, incluso si el cliente las
// repartió en dos mitades o añadió otro ingrediente. Los precios son del CMS.
const equivalents: [number, Record<string, number>][] = [
  [1, {}], [2, { pepperoni: 2 }], [3, { pepperoni: 2, olive: 2 }],
  [4, { salmon: 1, serrano: 1, fresca: 2, arugula: 2 }],
  [5, { salmon: 2, arugula: 2 }], [6, { tonno: 2, arugula: 2 }],
  [7, { vegan: 2, funghi: 2, olive: 2, arugula: 2 }], [8, { olive: 2 }],
  [9, { funghi: 2 }], [10, { pepperoni: 2, funghi: 2 }],
  [11, { serrano: 2, fresca: 2, arugula: 2 }],
];

type Resource = {
  id: string; name: string; unit: string; free: number; cost: number | null;
  role: string | null; category: string | null; amount: number | null;
};
type MiaContext = {
  config: MiaConfig;
  menu: MiaMenu;
  inventory: Resource[];
};

function project(config: MiaConfig, catalog: Product[], inventory?: Resource[]): MiaMenu {
  const base = catalog.find(p => p.id === productId(1));
  const { hero, title, subtitle, cta, baseImage, basePrice, names, halves } = config;
  const vegan = config.ingredients.find(i => i.key === "vegan" && i.enabled);
  return {
    hero, title, subtitle, cta, baseImage, basePrice, names, halves,
    productId: productId(1), sizeCm: base?.sizeCm ?? 25,
    available: !!base && !base.archived && base.available && base.standardAvailable !== false,
    veganAvailable: !!vegan && !!base?.veganAvailable && !!base.canSwap &&
      (!inventory || inventory.some(r => r.role === "vegan" && r.cost !== null && r.free >= vegan.grams)),
    floors: config.allowUndercut ? [] : equivalents.flatMap(([id, halves]) => {
      const p = catalog.find(p => p.id === productId(id) && !p.archived);
      return p ? [{price: p.price, halves}] : [];
    }),
    ingredients: config.ingredients.filter(i => i.enabled).map(({ grams, enabled, ...i }) => {
      const item = inventory?.find(r => r.id === ingredientId(initial[i.key][0]));
      const valid = item?.unit === "g" && item.cost !== null &&
        (i.key !== "vegan" || (base?.canSwap && item.role === "vegan"));
      const portions = Math.min(i.maxQuantity * 2, inventory ?
        (valid ? Math.floor(Math.max(0, Math.round(item.free * 10000)) / Math.round(grams * 5000)) : 0)
        : Infinity);
      return {
        ...i, name: miaNames[i.key], portions, available: portions >= 2,
        halfAvailable: portions >= 1 && halves && i.key !== "vegan",
      };
    }),
  };
}

export function previewMia(catalog: Product[]) {
  return project(defaultMiaConfig(true), catalog);
}

export async function readMia(d: DB, s: Settings, products: Product[], renewing = false): Promise<MiaContext | undefined> {
  if (process.env.PIZZA_MIA_ENABLED !== "true") return;
  const parsed = miaConfigSchema.safeParse(s.mia ?? defaultMiaConfig(usesLocalData()));
  if (!parsed.success || !parsed.data.enabled) return;
  const inventory = await d.query<Resource>(`select s.id,s.name,s.unit,s.free::float8,
    i.unit_cost::float8 cost, i.cheese_role as role, ri.category, ri.base_quantity::float8 amount
    from (${stockSQL}) s join ingredients i on i.id=s.id
    left join recipe_items ri on ri.ingredient_id=i.id and ri.product_id=$1 order by s.id,ri.category`, [productId(1)]);
  const menu = project(parsed.data, products, inventory);
  // El menú tradicional sustituye la mozzarella gramo por gramo. Si Studio
  // utiliza menos GÜD, comprobar el resto de la base con su propia porción.
  if (!renewing && !menu.veganAvailable && menu.ingredients.some(i => i.key === "vegan" && i.available)) {
    const enough = inventory.every(r => r.amount === null || r.role === "base" ||
      (r.cost !== null && ((r.category === "masa" && s.limitDough) || r.free >= r.amount)));
    if (enough) {
      const [active] = await d.query(`select id from products where id=$1 and available and not archived
        and (not $2::boolean or exists(select from (${doughSQL}) b where b.free>=1))`, [menu.productId, s.limitDough]);
      menu.veganAvailable = !!active;
    }
  }
  // Al renovar, la disponibilidad aún descuenta la reserva del propio comprador.
  // Se vuelve a reservar contra existencias reales al liberar la previa bajo lock.
  if (renewing) {
    menu.available = true;
    for (const option of menu.ingredients) {
      if (option.key !== "vegan" || products.find(p => p.id === menu.productId)?.canSwap)
        option.portions = option.maxQuantity * 2;
    }
  }
  return { menu, config: parsed.data, inventory };
}

export function quoteMia(context: MiaContext, line: CartLine, complete: boolean) {
  const { menu, config, inventory } = context;
  const selection: MiaSelection = miaSelectionSchema.parse(line.mia);
  requireState(line.productId === menu.productId && !line.cheese && !line.removed.length && !line.note,
    "Personalización incompatible con PIZZA MIA.", 422);
  const issue = miaIssue(menu, selection);
  requireState(!issue, issue);
  const replacing = selection.toppings.some(t => t.key === "vegan");
  const base = inventory.filter(r => r.amount && r.category);
  const cheese = base.find(r => r.role === "base");
  requireState(cheese && base.filter(r => r.role === "base").length === 1 && base.filter(r => r.category === "masa").length === 1 &&
    base.some(r => r.category === "salsa") && base.some(r => r.category === "empaque"),
    "La receta base requiere revisión.");
  const items: MiaPart[] = [];
  let sum = 0;
  function add(r: Resource, part: Omit<MiaPart, "ingredientId" | "name" | "unit">, name = r.name) {
    requireState(r.cost !== null, "Falta el costo de un insumo.");
    sum += r.cost * part.quantity;
    items.push({ingredientId: r.id, name, unit: r.unit, ...part});
  }
  for (const r of base) {
    if (replacing && r === cheese) continue;
    add(r, {
      side: "whole", quantity: r.amount!, category: r.category!, servings: 1,
      stage: r.category === "empaque" ? "box" : [ingredientId(5),ingredientId(18)].includes(r.id) ? "fresh" : "base",
    });
  }
  for (const t of selection.toppings) {
    const [id, , stage] = initial[t.key];
    const r = inventory.find(r => r.id === ingredientId(id));
    const option = config.ingredients.find(i => i.key === t.key)!;
    requireState(r && r.unit === "g" && (t.key !== "vegan" || r.role === "vegan"), "Insumo incompatible.");
    add(r, {
      stage, side: t.side, category: "toppings", servings: t.quantity,
      quantity: Math.round(option.grams * 10000) * t.quantity / (t.side === "whole" ? 10000 : 20000),
      ...(t.key === "vegan" && { replacement: cheese.name }),
    }, miaNames[t.key]);
  }
  const price = miaPrice(menu, selection);
  const sizeCm = menu.sizeCm;
  const version = "PL-PIZZAMIA-001/" + createHash("sha256")
    .update(JSON.stringify({ sizeCm, items })).digest("hex").slice(0, 16);
  const snapshot = {
    version, sizeCm, selection, items, cost: Math.round(sum), partial: !complete,
    basePrice: menu.basePrice, extraPrice: price - menu.basePrice, adjustment: miaAdjustment(menu, selection),
    charges: selection.toppings.map(t => {
      const i = config.ingredients.find(i => i.key === t.key)!;
      return { ...t, unitPrice: t.side === "whole" ? i.price : i.halfPrice };
    }),
  };
  return { price, snapshot, image: menu.baseImage, name: "PIZZA MIA" + (selection.name ? " · " + selection.name : "") };
}
