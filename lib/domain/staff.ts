import { editStudio, studioState } from "./mia-studio";
import { miaMetrics } from "./mia-analytics";
import { editHero, heroActions } from "./hero-editor";
import { installSerrano, serranoId } from "../db/serrano";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { reprintOrder } from "./label-jobs";
import { saveChannelPresentation } from "./channel-editor";
import { discountAmount } from "../price";
import { isDolce, NOCCIOLA_ID } from "../dolci";
import { shortages } from "../stock-availability";
import { z } from "zod";
import { catalogPosEnabled, isCatalogCMS } from "../mode";
import { db, type DB } from "../db";
import type { AdminData, KitchenData, Role, Settings } from "../contracts";
import {
  arr,
  baseUnit,
  channels,
  clean,
  convert,
  DomainError,
  dough,
  doughRefresh,
  expenses,
  id,
  identifier,
  ingredients,
  list,
  lock,
  money,
  movements,
  notify,
  orders,
  ovenSettings,
  pos,
  products,
  promotions,
  purchases,
  recipes,
  requireState,
  sales,
  settings,
  signal,
  ts,
  txt,
  zones,
} from "./common";
import { createPosSale, expire, orderNotify } from "./commerce";

// Scope PostgreSQL row policies to the staff identity already verified by Supabase Auth.
async function asStaff<T>(actor: string | undefined, read: (d: DB) => Promise<T>) {
  const store = await db();
  if (!isCatalogCMS()) return read(store);
  return store.tx(async tx => {
    await tx.query("select set_config('pl.staff_id', $1, true)", [id.parse(actor)]);
    return read(tx);
  });
}

export async function staffRole(userId: string): Promise<Role | null> {
  const r = await asStaff(userId, d => d.query<{role: Role}>(
    "select role from profiles where id=$1", [id.parse(userId)]
  ));
  return r[0]?.role ?? null;
}

export async function adminData(actor?: string): Promise<AdminData> {
  return asStaff(actor, readAdmin);
}

export async function studioMetrics(actor: string) {
  requireState(process.env.PIZZA_MIA_ENABLED === "true", "Experiencia desactivada.", 404);
  return asStaff(actor, miaMetrics);
}

async function readAdmin(d: DB): Promise<AdminData> {
  const config = await settings(d);
  return {
    uberReviews: ["sandbox","online-sandbox"].includes(process.env.COMMERCE_MODE || "")
      ? await d.query<{id:string;code:string|null;issue:string}>("select external_id as id,display_id as code,issue from uber_sandbox_orders where state='review' order by created_at desc limit 50") : [],
    doughRefreshMs: await doughRefresh(d),
    purchases: await purchases(d),
    settings: config,
    mia: studioState(config),
    products: await products(d, false, config.limitDough),
    zones: await zones(d),
    promotions: await promotions(d),
    orders: await orders(d, true),
    ingredients: await ingredients(d),
    recipes: await recipes(d),
    dough: await dough(d),
    expenses: await expenses(d),
    sales: await sales(d),
    channels: await channels(d),
    movements: await movements(d),
  };
}
export async function kitchenData(actor?: string): Promise<KitchenData> {
  return asStaff(actor, async d => ({
    orders: await orders(d, false),
    settings: ovenSettings(await settings(d)),
  }));
}

const integer = (min: number, max: number) =>
  z.number().int().min(min).max(max);
const website = txt(1800).refine(
  (v) => v === "" || /^\/(?!\/)[\w./%-]+$/.test(v) || /^https:\/\//i.test(v),
  "URL no válida",
);
const settingSchema = z
  .object({
    open: z.boolean(),
    pickup: z.boolean(),
    delivery: z.boolean(),
    ovenMinutes: integer(1, 120),
    ovenCapacity: integer(0, 100),
    temperature: integer(30, 600),
    maxActiveUnits: integer(1, 1000),
    limitDough: z.boolean(),
    directEnabled: z.boolean(),
    minimumWeb: money,
    pickupLocation: txt(200),
    pickupMinutes: integer(0, 1440),
    deliveryMinutes: integer(0, 1440),
    veganSurcharge: money,
    homeTitle: clean(120),
    homeDescription: txt(650),
    banner: txt(500),
    hours: txt(500),
    businessName: clean(120),
    notificationEmail: z.string().email().max(250),
    notifications: z.record(z.string().max(64), z.boolean()),
  })
  .partial()
  .strict();
const productSchema = z
  .object({
    id: id.optional(),
    name: clean(100),
    description: txt(800),
    price: money,
    image: website,
    promoImage: website.optional(),
    isNew: z.boolean().optional(),
    confirmStock: z.boolean().optional(),
    ingredients: z.array(clean(100)).max(80),
    removable: z.array(clean(100)).max(80),
    available: z.boolean(),
    archived: z.boolean().default(false),
    position: integer(0, 10000).optional(),
    cheeseMode: z.enum(["none", "swap", "native"]).optional(),
    dietClass: z.enum(["plant", "option", "vegan"]).optional(),
    dietVerified: z.boolean().optional(),
  })
  .strip();
const quantity = z.number().finite().nonnegative().max(10000000);
const unit = z.enum(["g", "kg", "oz", "ml", "L", "l", "fl_oz", "pz"]);
const dates = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const kitchenActions = new Set([
  "order.reprint",
  "order.accept",
  "order.ready",
  "order.dispatch",
  "order.deliver",
  "order.pickup",
  "unit.start",
  "unit.extend",
  "unit.ready",
]);
async function kds(d: DB, action: string, key: string, s: Settings) {
  if (action.startsWith("unit.")) {
    const u = list(
      await d.query<{
        id: string;
        status: string;
        order_id: string;
        order_status: string;
        channel: string;
      }>(
        `select u.id,u.status,o.channel,o.id as order_id,o.status as order_status from order_item_units u join order_items i on i.id=u.item_id join orders o on o.id=i.order_id where u.id=$1`,
        [key],
      ),
    );
    requireState(u && (!isCatalogCMS() || ["pos", "store"].includes(u.channel)), "Unidad inexistente.", 404);
    requireState(
      ["preparing", "baking"].includes(u.order_status),
      "Acepta el pedido antes de manejar el horno.",
    );
    // mutate ya bloqueó store_settings hasta el fin de esta transacción.
    // Reanudar una pizza vencida también requiere un espacio disponible.
    if (s.ovenCapacity > 0 && action !== "unit.ready") {
      const [oven] = await d.query<{ space: boolean }>(
        `select bool_or(id=$2) or count(*) < $1::int as space from order_item_units
         where oven_id='primary' and status='baking' and ends_at > statement_timestamp()`,
        [s.ovenCapacity, u.id],
      );
      requireState(oven.space, "El horno está lleno. No hay espacios disponibles.");
    }
    if (action === "unit.start") {
      requireState(u.status === "queued", "Esta pizza ya se inició.");
      await d.query(
        `update order_item_units set status='baking',oven_id='primary',
         started_at=statement_timestamp(),ends_at=statement_timestamp()+$2::int*interval '1 minute'
         where id=$1`,
        [u.id, s.ovenMinutes],
      );
      await d.query(
        "update orders set status='baking',updated_at=now() where id=$1",
        [u.order_id],
      );
    } else {
      requireState(u.status === "baking", "Esta pizza no está en el horno.");
      if (action === "unit.extend")
        await d.query(
          "update order_item_units set ends_at=greatest(ends_at,statement_timestamp())+interval '1 minute' where id=$1",
          [u.id],
        );
      else
        await d.query(
          "update order_item_units set status='ready',finished_at=now() where id=$1",
          [u.id],
        );
    }
    return;
  }
  const o = list(
    await d.query<{ status: string; mode: string; channel: string; paid_at: string | null; external: boolean }>(
      "select status,mode,channel,paid_at,((channel='uber' and payment_gateway='uber-sandbox') or (channel='pos' and external_platform is not null and payment_status='external_pending_settlement')) as external from orders where id=$1",
      [key],
    ),
  );
  requireState(o && (!isCatalogCMS() || ["pos", "store"].includes(o.channel)) && (o.paid_at || o.external), "Pedido de cocina inexistente.", 404);
  const transition: Record<string, [string[], string]> = {
    "order.accept": [["confirmed"], "preparing"],
    "order.ready": [["preparing", "baking"], "ready"],
    "order.dispatch": [["ready"], "dispatched"],
    "order.deliver": [["dispatched"], "delivered"],
    "order.pickup": [["ready"], "picked_up"],
  };
  const [from, to] = transition[action];
  requireState(from.includes(o.status), "El pedido ya cambió de estado.");
  if (action === "order.ready") {
    const [units] = await d.query<{ complete: boolean }>(
      `select count(*) > 0 and bool_and(i.quantity = i.finished and i.total = i.finished) as complete
       from (select item.id,item.quantity,count(u.id) as total,count(u.id) filter (where u.status='ready') as finished
             from order_items item left join order_item_units u on u.item_id=item.id
             where item.order_id=$1 group by item.id,item.quantity) i`,
      [key],
    );
    requireState(units.complete, "Todavía hay pizzas pendientes.");
  }
  if (action === "order.dispatch" || action === "order.deliver")
    requireState(o.mode === "delivery", "Este pedido es para recolección.");
  if (action === "order.pickup")
    requireState(o.mode === "pickup", "Este pedido es a domicilio.");
  const changed = await d.query("update orders set status=$2,updated_at=now() where id=$1 and status=$3 returning id", [
    key,
    to,
    o.status,
  ]);
  requireState(changed.length === 1, "El pedido ya cambió de estado o no se pudo actualizar.");
  if (o.channel === "uber" && o.external && to === "ready")
    await d.query("update uber_sandbox_orders set ready_sync='pendiente' where local_id=$1",[key]);
  if (!o.external && (to === "ready" || to === "dispatched"))
    await orderNotify(
      d,
      s,
      key,
      to,
      to === "ready" ? "Tu pizza está lista" : "Tu pedido va en camino",
    );
}
const held = (d: DB, id: string) =>
  d
    .query<{
      n: number;
    }>(
      "select coalesce(sum(quantity),0)::float8 n from inventory_reservations where ingredient_id=$1 and status='held'",
      [id],
    )
    .then((r) => r[0].n);
// Las etiquetas vinculan la receta a insumos del ERP aunque el proveedor los renombre.
async function validateNocciolaRecipe(d: DB) {
  const [recipe] = await d.query<{ valid: boolean }>(`
    with required(label, category) as (values
      ('Masa artesanal','masa'), ('Nutella','toppings'), ('Avellanas tostadas','toppings'),
      ('Azúcar glass','toppings'), ('Caja','empaque')
    ), lines as (select * from recipe_items where product_id=$1)
    select (select count(*) from lines)=5 and count(distinct l.label)=5
      and count(distinct r.ingredient_id)=5 as valid
    from lines r join product_ingredient_labels l using (product_id,ingredient_id)
    join required x on x.label=l.label and x.category=r.category`, [NOCCIOLA_ID]);
  requireState(recipe.valid, "Revisa la receta de La Nocciola. Debe incluir masa, Nutella, avellanas, azúcar glass y caja.");
}

async function catalog(d: DB, action: string, raw: unknown, config: Settings) {
  if (action === "product.save") {
    const v = productSchema.parse(raw);
    requireState(
      v.removable.every((x) => v.ingredients.includes(x)),
      "Los ingredientes removibles deben figurar en la receta.",
      422,
    );
    let ingredientsChanged = false;
    if (v.id) {
      const current = list(
        await d.query<{ ingredients: string[]; category: string; available: boolean; archived: boolean }>(
          "select ingredients,category,available,archived from products where id=$1",
          [v.id],
        ),
      );
      requireState(current, "Producto desconocido.", 404);
      ingredientsChanged = JSON.stringify([...current.ingredients].sort()) !==
        JSON.stringify([...v.ingredients].sort());
      if (v.id === NOCCIOLA_ID) {
        requireState(!ingredientsChanged && !v.removable.length && (!v.cheeseMode || v.cheeseMode === "none")
          && !v.dietVerified, "La Nocciola se prepara sin queso ni personalizaciones.", 422);
      }
      if (isDolce(current) && v.available) {
        requireState(!v.archived && !current.archived, "Restaura primero la pizza como agotada.");
        if (!current.available) {
          requireState(v.confirmStock, "Confirma las existencias antes de habilitar la venta.");
          if (v.id === NOCCIOLA_ID) await validateNocciolaRecipe(d);
          // Mismo bloqueo de comercio y mismas porciones netas de reservas que el checkout.
          const product = (await products(d, false, config.limitDough)).find(p => p.id === v.id);
          const portions = product?.stockPortions?.standard;
          requireState(portions?.length, "Falta la receta de inventario.");
          const missing = shortages([{ portions, quantity: 1, removed: [] }]);
          requireState(!missing.length, "Faltan existencias de " + missing.map(m => m.name).join(", ") + ".");
        }
      }
      if (ingredientsChanged) {
        await d.query("update recipes set complete=false where product_id=$1", [
          v.id,
        ]);
      }
    }
    const p = (
      await d.query<{ id: string }>(
        `insert into products(id,name,description,price,image,ingredients,removable,available,archived,position)
  values(coalesce($1::uuid,gen_random_uuid()),$2,$3,$4,$5,$6::text[],$7::text[],$8,$9,coalesce($10::int,(select coalesce(max(position),0)+1 from products))) on conflict(id) do update set name=excluded.name,description=excluded.description,price=excluded.price,image=excluded.image,ingredients=excluded.ingredients,removable=excluded.removable,available=excluded.available,archived=excluded.archived,position=excluded.position returning id`,
        [
          v.id ?? null,
          v.name,
          v.description,
          v.price,
          v.image,
          arr(v.ingredients),
          arr(v.removable),
          v.available,
          v.archived,
          v.position ?? null,
        ],
      )
    )[0];
    await d.query(
      "insert into recipes(product_id) values($1) on conflict do nothing",
      [p.id],
    );
    await d.query(
      "insert into product_ingredient_labels select p.id,i.id,t.label from products p cross join lateral unnest(p.ingredients) t(label) join ingredients i on lower(i.name)=lower(t.label) where p.id=$1 on conflict do nothing",
      [p.id],
    );
    await d.query(
      `update products set cheese_mode=coalesce($2,cheese_mode),diet_class=coalesce($3,diet_class),diet_verified=case when $5 then false else coalesce($4,diet_verified) end,
        promo_image=coalesce($6,promo_image),is_new=coalesce($7,is_new) where id=$1`,
      [
        p.id,
        v.cheeseMode ?? null,
        v.dietClass ?? null,
        v.dietVerified ?? null,
        ingredientsChanged,
        v.promoImage ?? null,
        v.isNew ?? null,
      ],
    );
    return p;
  }
  if (action.startsWith("product.")) {
    const { id: key } = identifier.parse(raw);
    const a = list(
      await d.query<{ id: string; position: number }>(
        "select id,position from products where id=$1",
        [key],
      ),
    );
    requireState(a, "Producto desconocido.", 404);
    if (action === "product.archive")
      await d.query(
        "update products set archived=true,available=false where id=$1",
        [key],
      );
    else if (action === "product.duplicate") {
      const p = (
        await d.query<{ id: string }>(
          `insert into products(name,description,price,image,ingredients,removable,available,cheese_mode,diet_class,category,size_cm,position) select name||' (copia)',description,price,image,ingredients,removable,false,cheese_mode,diet_class,category,size_cm,(select max(position)+1 from products) from products where id=$1 returning id`,
          [key],
        )
      )[0];
      await d.query(
        "insert into recipes(product_id,complete,cost_pending) select $2,complete,cost_pending from recipes where product_id=$1",
        [key, p.id],
      );
      await d.query(
        "insert into recipe_items select $2,ingredient_id,quantity,unit,base_quantity,category from recipe_items where product_id=$1",
        [key, p.id],
      );
      await d.query(
        "insert into product_ingredient_labels select $2,ingredient_id,label from product_ingredient_labels where product_id=$1",
        [key, p.id],
      );
      return p;
    } else if (action === "product.up" || action === "product.down") {
      const sorted = await d.query<{ id: string }>(
        "select id from products where not archived order by position,name",
      );
      const ix = sorted.findIndex((p) => p.id === key),
        dst = ix + (action === "product.up" ? -1 : 1);
      if (ix >= 0 && dst >= 0 && dst < sorted.length) {
        [sorted[ix], sorted[dst]] = [sorted[dst], sorted[ix]];
        await d.query(
          "update products p set position=x.n::int from unnest($1::uuid[]) with ordinality x(id,n) where p.id=x.id",
          [arr(sorted.map((x) => x.id))],
        );
      }
    } else throw new DomainError("Acción desconocida.", 404);
    return { id: key };
  }
  if (action === "zone.save") {
    const v = z
      .object({
        id: id.optional(),
        name: clean(120),
        fee: money,
        postcodes: z
          .array(z.string().regex(/^\d{5}$/))
          .min(1)
          .max(250),
        enabled: z.boolean(),
      })
      .parse(raw);
    return (
      await d.query(
        "insert into delivery_zones values(coalesce($1::uuid,gen_random_uuid()),$2,$3,$4::text[],$5) on conflict(id) do update set name=excluded.name,fee=excluded.fee,postcodes=excluded.postcodes,enabled=excluded.enabled returning id",
        [v.id ?? null, v.name, v.fee, arr(v.postcodes), v.enabled],
      )
    )[0];
  }
  const v = z
    .object({
      id: id.optional(),
      code: z
        .string()
        .trim()
        .regex(/^[\w-]{1,40}$/),
      percent: z.number().min(0).max(100),
      webOnly: z.boolean().optional(),
      enabled: z.boolean(),
    })
    .parse(raw);
  requireState(!v.webOnly || v.percent <= 30, "El descuento máximo de venta directa es 30%.", 422);
  return (
    await d.query(
      "insert into promotions(id,code,percent,enabled,web_only) values(coalesce($1::uuid,gen_random_uuid()),$2,$3,$4,coalesce($5,false)) on conflict(id) do update set code=excluded.code,percent=excluded.percent,enabled=excluded.enabled,web_only=coalesce($5,promotions.web_only) returning id",
      [v.id ?? null, v.code.toUpperCase(), v.percent, v.enabled, v.webOnly ?? null],
    )
  )[0];
}
async function inventory(d: DB, action: string, raw: unknown, s: Settings) {
  if (action === "sauce.save") {
    const v = z.object({ id, basilGrams: pos.nullable(), oilMl: pos.nullable(), yieldGrams: pos.nullable() }).strict().parse(raw);
    const result = await d.query<{id: string}>(`update ingredients set mother_formula=mother_formula || $2::text::jsonb
      where id=$1 and mother_formula->>'kind'='salsa' returning id`, [v.id, JSON.stringify({ basilGrams: v.basilGrams, oilMl: v.oilMl, yieldGrams: v.yieldGrams })]);
    requireState(result.length, "Receta madre desconocida.");
    return result[0];
  }
  if (action === "recipe.save") {
    const v = z
      .object({
        productId: id,
        costPending: z.boolean().optional(),
        complete: z.boolean(),
        items: z
          .array(
            z.object({
              ingredientId: id,
              quantity: pos,
              unit,
              category: z.enum([
                "masa",
                "salsa",
                "toppings",
                "empaque",
                "otros",
              ]),
            }),
          )
          .max(100),
      })
      .parse(raw);
    requireState(
      !v.complete ||
        ["masa", "toppings", "empaque"].every((category) =>
          v.items.some((item) => item.category === category),
        ),
      "Antes de confirmar el costo completo, registra masa, toppings y empaque.",
    );
    const all = await ingredients(d);
    for (const ingredient of all) {
      const f = ingredient.motherFormula;
      if (f?.kind !== "salsa" || !v.items.some(item => item.ingredientId === ingredient.id)) continue;
      requireState(!v.items.some(item => item.category === "salsa" && [f.tomatoId,f.basilId,f.oilId].includes(item.ingredientId)),
        "Los ingredientes de la salsa se costean en su receta madre.");
    }
    await d.query(
      `update products set diet_verified=false where id=$1 and exists(
      select ingredient_id from recipe_items where product_id=$1
      except select unnest($2::uuid[])
    ) or (id=$1 and exists(select unnest($2::uuid[]) except select ingredient_id from recipe_items where product_id=$1))`,
      [v.productId, arr(v.items.map((item) => item.ingredientId))],
    );
    await d.query(
      "insert into recipes(product_id,complete,cost_updated_at) values($1,$2,now()) on conflict(product_id) do update set complete=excluded.complete,cost_updated_at=now()",
      [v.productId, v.complete],
    );
    if (v.costPending !== undefined)
      await d.query("update recipes set cost_pending=$2 where product_id=$1", [
        v.productId,
        v.costPending,
      ]);
    await d.query("delete from recipe_items where product_id=$1", [
      v.productId,
    ]);
    for (const row of v.items) {
      const i = all.find((x) => x.id === row.ingredientId);
      requireState(i, "Insumo desconocido.");
      requireState(
        !v.complete || i.unitCost !== null,
        "Falta el costo de un insumo.",
      );
      await d.query(
        "insert into recipe_items(product_id,ingredient_id,quantity,unit,category,base_quantity) values($1,$2,$3,$4,$5,$6)",
        [
          v.productId,
          i.id,
          row.quantity,
          row.unit,
          row.category,
          convert(row.quantity, row.unit, i.unit),
        ],
      );
    }
    if (v.productId === NOCCIOLA_ID) {
      const [product] = await d.query<{ available: boolean }>("select available from products where id=$1", [v.productId]);
      if (product.available || v.complete) await validateNocciolaRecipe(d);
    }
    return { id: v.productId };
  }
  if (action === "ingredient.save") {
    const v = z
      .object({
        id: id.optional(),
        name: clean(120),
        unit: z.enum(["g", "ml", "pz"]),
        stock: quantity.optional(),
        minimum: quantity,
        supplier: txt(180).optional(),
        purchaseQuantity: quantity.optional(),
        purchasePrice: money.optional(),
        purchaseDate: dates.nullish(),
        purchaseUnit: unit.optional(),
        presentation: txt(180).optional(),
        unitCost: z.number().nullable().optional(),
      })
      .parse(raw);
    const before = v.id
      ? (await ingredients(d)).find((i) => i.id === v.id)
      : null;
    requireState(!v.id || before, "Insumo desconocido.", 404);
    requireState(
      !before || v.unit === before.unit,
      "La unidad base de un insumo registrado es fija.",
    );
    const stock = v.stock ?? before?.stock ?? 0;
    requireState(
      !before || stock >= (await held(d, before.id)),
      "Hay inventario reservado para pedidos.",
    );
    const qty = v.purchaseQuantity ?? before?.purchaseQuantity ?? 0,
      price = v.purchasePrice ?? before?.purchasePrice ?? 0,
      pu = v.purchaseUnit ?? before?.purchaseUnit ?? v.unit;
    requireState(baseUnit(pu)?.[0] === v.unit, "Unidades incompatibles.");
    const base = qty ? convert(qty, pu, v.unit) : 0;
    const r = (
      await d.query<{ id: string }>(
        `insert into ingredients(id,name,unit,stock,minimum,supplier,purchase_quantity,purchase_price,purchase_date,purchase_unit,presentation,unit_cost) values(coalesce($1::uuid,gen_random_uuid()),$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$8::int::numeric/nullif($12::numeric,0)) on conflict(id) do update set name=excluded.name,stock=excluded.stock,minimum=excluded.minimum,supplier=excluded.supplier,purchase_quantity=excluded.purchase_quantity,purchase_price=excluded.purchase_price,purchase_date=excluded.purchase_date,purchase_unit=excluded.purchase_unit,presentation=excluded.presentation,unit_cost=excluded.unit_cost returning id`,
        [
          v.id ?? null,
          v.name,
          v.unit,
          stock,
          v.minimum,
          v.supplier ?? "",
          qty,
          price,
          v.purchaseDate ?? before?.purchaseDate ?? null,
          pu,
          v.presentation ?? "",
          base,
        ],
      )
    )[0];
    if (stock !== (before?.stock ?? 0))
      await d.query(
        "insert into inventory_movements(ingredient_id,quantity,type,reason) values($1,$2,'adjustment','Actualización de existencias')",
        [r.id, stock - (before?.stock ?? 0)],
      );
    if (
      base &&
      (qty !== before?.purchaseQuantity ||
        price !== before?.purchasePrice ||
        pu !== before?.purchaseUnit)
    )
      await d.query(
        "insert into ingredient_purchases(ingredient_id,quantity,unit,base_quantity,price,supplier,date) values($1,$2,$3,$4,$5,$6,coalesce($7::date,current_date))",
        [r.id, qty, pu, base, price, v.supplier ?? "", v.purchaseDate ?? null],
      );
    return r;
  }
  if (action === "purchase.create" || action === "opening.create") {
    const v = z.object({
      ingredientId: id,
      quantity: pos.refine(n => Number(n.toFixed(4)) === n, "Usa hasta cuatro decimales para la cantidad de adquisición."),
      unit,
      price: money,
      supplier: txt(180).optional(),
      date: z.iso.date().optional(),
      requestId: id.optional(),
    }).parse(raw);
    const i = (await ingredients(d)).find(x => x.id === v.ingredientId);
    requireState(i, "Insumo desconocido.", 404);
    const base = convert(v.quantity, v.unit, i.unit);
    const supplier = v.supplier ?? i.supplier;
    const purchase = action === "purchase.create";
    const entryId = v.requestId ?? randomUUID();
    const args = [entryId, i.id, v.quantity, v.unit, base, v.price, supplier, v.date ?? null];
    if (purchase) {
      await d.query(
        `insert into ingredient_purchases(id,ingredient_id,quantity,unit,base_quantity,price,supplier,date)
         values($1,$2,$3,$4,$5,$6,$7,coalesce($8::date,current_date))`, args,
      );
    }
    if (purchase && v.price > 0) {
      await d.query(
        `insert into expenses(id,name,category,amount,date)
         values($1,$2,'inventory',$3,coalesce($4::date,current_date))`,
        [entryId, "Compra de " + i.name, v.price, v.date ?? null],
      );
    }
    await d.query(
      "update ingredients set stock=stock+$2::numeric,purchase_quantity=$3,purchase_price=$4,purchase_unit=$5,unit_cost=$4::integer::numeric/$2::numeric,supplier=$6,purchase_date=coalesce($7::date,current_date) where id=$1",
      [i.id, base, v.quantity, v.price, v.unit, supplier, v.date ?? null],
    );
    await d.query(
      `insert into inventory_movements(id,ingredient_id,quantity,type,reason,entry_details)
       values($1,$2,$3,$4,$5,$6::text::jsonb)`,
      [entryId, i.id, base, purchase ? "purchase" : "opening",
        purchase ? "Compra " + entryId : "Existencia inicial",
        JSON.stringify({ ...(raw as object), action })],
    );
    return { id: entryId };
  }
  const v = z
    .object({
      ingredientId: id,
      quantity: z
        .number()
        .finite()
        .min(-10000000)
        .max(10000000)
        .refine((n) => n !== 0 && Number(n.toFixed(4)) === n, "Usa una cantidad distinta de cero con hasta cuatro decimales."),
      type: z.enum([
        "purchase",
        "consumption",
        "waste",
        "adjustment",
        "production",
        "reversal",
      ]),
      requestId: id.optional(),
      reason: clean(250),
    })
    .parse(raw);
  const i = (await ingredients(d)).find((x) => x.id === v.ingredientId);
  requireState(i, "Insumo desconocido.", 404);
  requireState(v.type !== "purchase", "Para una compra, usa Registrar compra e indica el costo de adquisición.", 422);
  const delta = ["consumption", "waste"].includes(v.type)
    ? -Math.abs(v.quantity)
    : v.quantity;
  requireState(
    delta > 0 || i.stock + delta >= (await held(d, i.id)),
    "Existencias insuficientes o reservadas.",
  );
  await d.query("update ingredients set stock=stock+$2 where id=$1", [
    i.id,
    delta,
  ]);
  const r = (
    await d.query<{ id: string }>(
      "insert into inventory_movements(id,ingredient_id,quantity,type,reason,entry_details) values($1,$2,$3,$4,$5,$6::text::jsonb) returning id",
      [v.requestId ?? randomUUID(), i.id, delta, v.type, v.reason, JSON.stringify({ ...(raw as object), action })],
    )
  )[0];
  if (i.stock + delta <= i.minimum)
    await notify(d, s, {
      key: "low_stock/" + r.id,
      type: "low_stock",
      to: s.notificationEmail,
      subject: "Inventario bajo",
      payload: { detail: i.name },
    });
  return r;
}
async function editBatch(d: DB, raw: unknown, actor: string) {
  const v = z.object({
    id, revision: clean(32), preparedAt: ts, fermentStart: ts, fermentHours: quantity,
    expiresAt: ts, status: z.enum(["preparing","fermenting","ready"]),
    movement: z.enum(["none","waste","adjustment"]), quantity: integer(0,10000),
    reason: txt(400).refine(r => r.length >= 5, "Indica el motivo de la corrección."),
  }).strict().parse(raw);
  const [before] = await dough(d, v.id);
  requireState(before, "Lote desconocido.", 404);
  requireState(before.revision === v.revision, "El lote cambió. Vuelve a abrirlo antes de guardar.");
  requireState(before.status !== "waste", "El lote ya se dio de baja por merma.");
  const prepared = Date.parse(v.preparedAt), start = Date.parse(v.fermentStart), expiry = Date.parse(v.expiresAt);
  requireState(prepared <= start && start < expiry, "Revisa el orden de preparación, fermentación y caducidad.", 422);
  const discarded = v.movement === "waste";
  const delta = discarded ? -v.quantity : v.movement === "adjustment" ? v.quantity - before.remaining : 0;
  requireState(v.movement === "none" ? !v.quantity : delta !== 0, "Revisa la cantidad del movimiento.", 422);
  const remaining = before.remaining + delta;
  const total = before.balls + (discarded ? 0 : delta);
  requireState(remaining >= (before.held ?? 0), "No puedes retirar bolas reservadas ni superar la existencia física.");
  requireState(total > 0 && total <= 10000, "Para descartar el lote completo registra una merma.", 422);
  const status = discarded && !remaining ? "waste" : v.status;
  const timingChanged = prepared !== new Date(before.preparedAt).getTime() ||
    start !== new Date(before.fermentStart).getTime() || expiry !== new Date(before.expiresAt).getTime() ||
    v.fermentHours !== before.fermentHours;
  requireState(delta || timingChanged || status !== before.status, "No hay cambios en el lote.");
  requireState(!before.held || (!timingChanged && status === before.status),
    "Hay reservas activas. Solo puedes ajustar las bolas libres.");
  requireState(!(status === "ready" && before.status !== "ready" && expiry <= Date.now()),
    "No se puede marcar como listo un lote caducado.");
  const updated = await d.query(`update dough_batches set prepared_at=$2,ferment_start=$3,
    ferment_hours=$4,expires_at=$5,status=$6,remaining=$7,balls=$8
    where id=$1 and xmin::text=$9 returning id`,
    [v.id,v.preparedAt,v.fermentStart,v.fermentHours,v.expiresAt,status,remaining,total,v.revision]);
  requireState(updated.length === 1, "El lote cambió. Vuelve a abrirlo antes de guardar.");
  const [after] = await dough(d, v.id);
  // El movimiento se inserta a continuación en esta misma transacción.
  if (discarded) after.waste = (before.waste ?? 0) + v.quantity;
  const details = JSON.stringify({ actor, reason: v.reason, movement: v.movement, before, after });
  if (delta) await d.query(`insert into inventory_movements(batch_id,quantity,type,reason,entry_details)
    values($1,$2,$3,$4,$5::text::jsonb)`,[v.id,delta,v.movement,v.reason,details]);
  await d.query("insert into audit_logs(actor,action,entity) values($1,'dough.edit',$2)",[actor,details]);
  return {ok:true,id:v.id};
}

async function production(d: DB, action: string, raw: unknown) {
  const status = z.enum(["preparing", "fermenting", "ready", "waste"]);
  if (action === "dough.status") {
    const v = z.object({ id, status }).parse(raw);
    const b = list(
      await d.query<{ remaining: number; status: string }>(
        "select remaining,status from dough_batches where id=$1",
        [v.id],
      ),
    );
    requireState(b, "Lote desconocido.", 404);
    if (b.status === v.status) return { id: v.id };
    requireState(b.status !== "waste", "El lote ya está en merma.");
    const allocated = list(
      await d.query(
        "select id from inventory_reservations where batch_id=$1 and status='held' limit 1",
        [v.id],
      ),
    );
    requireState(!allocated, "Este lote tiene bolas reservadas.");
    if (v.status === "waste" && b.remaining)
      await d.query(
        "insert into inventory_movements(batch_id,quantity,type,reason) values($1,$2,'waste','Merma del lote')",
        [v.id, -b.remaining],
      );
    await d.query(
      "update dough_batches set status=$2,remaining=case when $2='waste' then 0 else remaining end where id=$1",
      [v.id, v.status],
    );
    return { id: v.id };
  }
  const v = z
    .object({
      id: id.optional(),
      preparedAt: ts,
      flour: pos,
      hydration: z.number().min(0).max(150),
      yeast: quantity,
      salt: quantity,
      ballWeight: pos,
      balls: integer(1, 10000),
      fermentStart: ts,
      fermentHours: quantity,
      expiresAt: ts,
      status,
    })
    .parse(raw);
  requireState(
    !v.id,
    "Cambia el estado de los lotes registrados mediante la acción de estado.",
  );
  requireState(
    new Date(v.expiresAt) > new Date(v.preparedAt),
    "La caducidad debe ser posterior a la preparación.",
  );
  requireState(v.status !== "waste", "Registra primero la producción.");
  const flour = (await ingredients(d)).find(
    (i) => i.id === "00000000-0000-4000-8002-000000000001",
  );
  requireState(
    flour && flour.stock - v.flour >= (await held(d, flour.id)),
    "No hay suficiente harina disponible.",
  );
  const r = (
    await d.query<{ id: string }>(
      `insert into dough_batches(prepared_at,flour,hydration,yeast,salt,ball_weight,balls,remaining,ferment_start,ferment_hours,expires_at,status) values($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11) returning id`,
      [
        v.preparedAt,
        v.flour,
        v.hydration,
        v.yeast,
        v.salt,
        v.ballWeight,
        v.balls,
        v.fermentStart,
        v.fermentHours,
        v.expiresAt,
        v.status,
      ],
    )
  )[0];
  await d.query("update ingredients set stock=stock-$2 where id=$1", [
    flour.id,
    v.flour,
  ]);
  await d.query(
    "insert into inventory_movements(ingredient_id,quantity,type,reason) values($1,$2,'production',$3)",
    [flour.id, -v.flour, "Harina para lote " + r.id],
  );
  await d.query(
    "insert into inventory_movements(batch_id,quantity,type,reason) values($1,$2,'production','Lote de masa')",
    [r.id, v.balls],
  );
  return r;
}
async function financial(d: DB, action: string, raw: unknown) {
  const channel = z.enum([
    "store",
    "whatsapp",
    "uber",
    "rappi",
    "didi",
    "other",
  ]);
  if (action === "channel.save") {
    const v = z
      .object({
        id: channel,
        commission: z.number().min(0).max(100).nullable(),
      })
      .parse(raw);
    await d.query("update sales_channels set commission=$2 where id=$1", [
      v.id,
      v.commission,
    ]);
    return { id: v.id };
  }
  if (action === "expense.create") {
    const v = z
      .object({
        name: clean(150),
        category: clean(50),
        amount: money.refine((n) => n > 0),
        date: dates,
        receipt: txt(1800).default(""),
      })
      .parse(raw);
    return (
      await d.query(
        "insert into expenses(name,category,amount,date,receipt) values($1,$2,$3,$4,$5) returning id",
        [v.name, v.category, v.amount, v.date, v.receipt],
      )
    )[0];
  }
  const v = z
    .object({
      date: z.union([dates, ts]),
      channel,
      gross: money,
      discount: money.default(0),
      fee: money.nullish(),
      cost: money.nullish(),
      units: integer(0, 10000),
    })
    .parse(raw);
  requireState(v.gross >= v.discount, "El descuento supera el ingreso.");
  const ch = (await channels(d)).find((c) => c.id === v.channel)!;
  const fee =
    v.fee ??
    (ch.commission === null
      ? null
      : discountAmount(v.gross - v.discount, ch.commission));
  return (
    await d.query(
      `insert into finance_sales(date,channel,gross,discount,fee,cost,units,product_sales) values(case when length($1::text)=10 then $1::date::timestamp at time zone 'America/Cancun' else $1::timestamptz end,$2,$3,$4,$5,$6,$7,'[]') returning id`,
      [v.date, v.channel, v.gross, v.discount, fee, v.cost ?? null, v.units],
    )
  )[0];
}
const inventoryActions = new Set([
  "ingredient.save", "movement.create", "opening.create", "purchase.create", "dough.save", "dough.status", "dough.edit",
]);

export async function mutate(
  action: string,
  payload: unknown,
  role: Role,
  actor = role as string,
) {
  requireState(
    ["OWNER", "ADMIN", "KITCHEN"].includes(role),
    "Acceso denegado.",
    403,
  );
  requireState(
    role !== "KITCHEN" || kitchenActions.has(action),
    "Permisos insuficientes.",
    403,
  );
  if (action === "dough.edit" || action === "dough.status")
    requireState(role === "ADMIN", "Solo ADMIN puede editar lotes de masa.", 403);
  if (action === "pos.income" || action === "pos.externalCommission")
    requireState(role === "ADMIN", "Solo ADMIN puede editar el ingreso o la comisión.", 403);
  const studio = action === "mia.save" || action === "mia.restore";
  return (await db()).tx(async (d) => {
    if (isCatalogCMS()) {
      const posOperation = catalogPosEnabled() && (action === "pos.charge" || action === "pos.income" || action === "pos.externalCommission" || (kitchenActions.has(action) && (action !== "order.reprint" || role !== "KITCHEN")));
      requireState(role !== "KITCHEN" || posOperation, "Permisos insuficientes.", 403);
      const editable = studio || heroActions.includes(action) || inventoryActions.has(action) || action.startsWith("product.") || ["expense.create","sale.create","settings.save","channel.presentation","channel.save","zone.save","promotion.save","recipe.save","sauce.save"].includes(action);
      requireState(editable || posOperation,"Operación no disponible en este entorno.",409);
      await d.query("select set_config('pl.staff_id', $1, true)",[id.parse(actor)]);
      if (catalogPosEnabled() && (studio || action === "settings.save" || heroActions.includes(action)))
        await d.query("select set_config('pl.pos_settings','on',true)");
    }
    await lock(d);
    if (studio) return editStudio(d, action, payload, actor);
    if (heroActions.includes(action)) return editHero(d, action, payload, actor);
    if (action === "product.publishMareEMonte") {
      z.object({ confirm: z.literal("Mare e Monte") }).strict().parse(payload);
      await d.query(await readFile(resolve("supabase/catalog/mare-e-monte.sql"), "utf8"));
      return { ok: true };
    }
    if (action === "product.installSerrano") {
      z.object({ confirm: z.literal("SERRANO") }).strict().parse(payload);
      await installSerrano(d, actor);
      await signal(d, "staff", "public");
      return { ok: true, id: serranoId };
    }
    if (["purchase.create", "opening.create", "movement.create"].includes(action)) {
      const { requestId } = z.object({ requestId: id.optional() }).parse(payload);
      if (requestId) {
        const previous = await d.query<{ matches: boolean }>(
          "select entry_details=$2::text::jsonb as matches from inventory_movements where id=$1",
          [requestId, JSON.stringify({ ...(payload as object), action })],
        );
        if (previous.length) {
          requireState(previous[0].matches, "Este registro ya se guardó con otros valores.");
          return { ok: true, id: requestId };
        }
      }
    }
    if (action === "pos.externalCommission") {
      const v = z.object({id, previous: money.nullable(), commission: money}).strict().parse(payload);
      const [sale] = await d.query<{gross: number; fee: number | null}>(
        `select f.gross,f.fee from finance_sales f join orders o on o.id=f.order_id where o.id=$1
          and o.channel='pos' and o.external_platform is not null and o.payment_status='external_pending_settlement'`, [v.id]);
      requireState(sale && v.commission <= sale.gross, "Revisa la comisión del pedido externo.", 422);
      requireState(sale.fee === v.previous, "La comisión cambió. Actualiza el pedido.");
      if (sale.fee !== v.commission) {
        const changed = await d.query("update finance_sales set fee=$2 where order_id=$1 returning id", [v.id, v.commission]);
        requireState(changed.length === 1, "No se pudo guardar la comisión.", 403);
        await d.query("insert into audit_logs(actor,action,entity) values($1,'pos.externalCommission',$2)", [actor, v.id]);
        await signal(d, "staff");
      }
      return { ok: true, id: v.id };
    }
    if (action === "pos.income") {
      const v = z.object({id, previous: money, amount: money, reason: clean(300)}).strict().parse(payload);
      const [order] = await d.query<{total: number}>(
        "select total from orders where id=$1 and channel='pos' and payment_gateway='manual' and payment_status='manual' for update", [v.id]);
      requireState(order, "Esta orden no tiene un ingreso de venta directa.", 422);
      requireState(order.total === v.previous, "El importe cambió. Actualiza el pedido.");
      requireState(v.amount !== v.previous, "Indica un importe diferente.", 422);
      await d.query(`insert into pl_finance.pos_income_history(order_id,actor,previous_amount,new_amount,reason)
        values($1,$2,$3,$4,$5)`, [v.id, actor, v.previous, v.amount, v.reason]);
      await signal(d, "staff");
      return { ok: true, id: v.id };
    }
    if (!isCatalogCMS()) await expire(d);
    if (action === "dough.edit") {
      const result = await editBatch(d, payload, actor);
      await signal(d, "staff", "public");
      return result;
    }
    if (action === "pos.charge") return createPosSale(d, payload, actor, role === "ADMIN");
    const s = await settings(d);
    let result: { id?: unknown } | undefined;
    if (action === "order.reprint") {
      const v=z.object({id,requestId:id}).parse(payload);
      if (!await reprintOrder(d, v.id, v.requestId, role !== "KITCHEN")) return { ok: true, id: v.id };
      result={id:v.id};
    } else if (kitchenActions.has(action)) {
      const { id: key } = identifier.parse(payload);
      await kds(d, action, key, s);
      result = { id: key };
    } else if (action === "channel.presentation") {
      await saveChannelPresentation(d, payload);
    } else if (action === "settings.save") {
      const v = settingSchema.parse(payload),
        updated = {
          ...s,
          ...v,
          ...(v.ovenCapacity !== undefined && { ovenCapacityConfigured: true }),
          notifications: { ...s.notifications, ...v.notifications },
        };
      await d.query(
        "update store_settings set value=$1::text::jsonb where singleton",
        [JSON.stringify(updated)],
      );
    } else if (
      action.startsWith("product.") ||
      ["promotion.save", "zone.save"].includes(action)
    )
      result = await catalog(d, action, payload, s);
    else if (
      [
        "ingredient.save",
        "movement.create",
        "sauce.save",
        "purchase.create",
        "opening.create",
        "recipe.save",
      ].includes(action)
    )
      result = await inventory(d, action, payload, s);
    else if (["dough.save", "dough.status"].includes(action))
      result = await production(d, action, payload);
    else if (["channel.save", "sale.create", "expense.create"].includes(action))
      result = await financial(d, action, payload);
    else throw new DomainError("Acción desconocida.", 404);
    await d.query(
      "insert into audit_logs(actor,action,entity) values($1,$2,$3)",
      [actor, action, result?.id ?? null],
    );
    await signal(
      d,
      "staff",
      ...(["channel.save", "sale.create", "expense.create"].includes(action)
        ? []
        : ["public"]),
      ...(kitchenActions.has(action) || action === "settings.save"
        ? ["kitchen"]
        : []),
    );
    return { ok: true, ...result };
  }).catch((error: unknown) => {
    if (action === "product.publishMareEMonte" && error instanceof Error && "code" in error) {
      const code = String(error.code);
      if (code === "P0001") throw new DomainError(error.message, 409);
      if (/^[A-Z0-9]{5}$/.test(code))
        throw new DomainError(`No se pudo publicar Mare e Monte (PostgreSQL ${code}).`, 409);
    }
    if (inventoryActions.has(action)) {
      if (error instanceof z.ZodError) {
        const issue = error.issues[0];
        const fields: Record<string,string> = {
          quantity: "Cantidad", price: "Costo de adquisición", date: "Fecha", ingredientId: "Insumo",
          unit: "Unidad", supplier: "Proveedor", name: "Nombre", reason: "Motivo", type: "Tipo de movimiento",
          minimum: "Existencia mínima", purchaseQuantity: "Cantidad de presentación", purchasePrice: "Precio de compra",
          purchaseDate: "Fecha de referencia", purchaseUnit: "Unidad de compra", flour: "Harina", balls: "Bolas",
          preparedAt: "Fecha de preparación", fermentStart: "Inicio de fermentación", expiresAt: "Caducidad",
        };
        const field = String(issue.path[0] ?? "");
        throw new DomainError(issue.code === "custom" ? issue.message :
          `Revisa el campo «${fields[field] ?? field}».`, 422);
      }
      const code = (error as { code?: string })?.code;
      if (code === "42501") throw new DomainError("La base de datos denegó el permiso para registrar este cambio de inventario.", 403);
      if (code === "22003") throw new DomainError("La cantidad o el costo excede el límite de inventario.", 422);
      if (code === "22008") throw new DomainError("La fecha de inventario no es válida.", 422);
    }
    throw error;
  });
}
