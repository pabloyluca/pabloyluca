import { shortages } from "../stock-availability";
import { z } from "zod";
import type { DB } from "../db";
import type {
  Settings,
  Product,
  Recipe,
  Zone,
  Promotion,
  Ingredient,
  Dough,
  FinanceSale,
  AdminOrder,
  KitchenOrder,
  Notification,
  Purchase,
  Expense,
  Movement,
  ChannelConfig,
} from "../contracts";
export class DomainError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export function requireState(
  value: unknown,
  message: string,
  status = 409,
): asserts value {
  if (!value) throw new DomainError(message, status);
}
export const id = z.string().uuid();
export const money = z.number().int().min(0).max(100000000);
export const pos = z.number().finite().positive().max(10000000);
export const txt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(
      (s) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s),
      "Texto no válido",
    );
export const clean = (max: number) =>
  txt(max).refine(Boolean, "Campo obligatorio");
export const identifier = z.object({ id });
export const ts = z.string().datetime({ offset: true });
export const arr = (v: string[]) =>
  "{" +
  v
    .map((s) => '"' + s.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"')
    .join(",") +
  "}";
export const list = <T>(rows: T[]) => rows[0] ?? null;
export async function lock(d: DB) {
  await d.query(
    "select singleton from store_settings where singleton for update",
  );
}
export async function signal(d: DB, ...topics: string[]) {
  await d.query(
    "update store_signals set version=version+1 where topic=any($1::text[])",
    [arr(topics)],
  );
}
export async function settings(d: DB): Promise<Settings> {
  const r = await d.query<{ value: Settings }>(
    "select value from store_settings where singleton",
  );
  const s = r[0].value;
  // El 1 inicial de la instalación no era un límite elegido por cocina.
  if (!s.ovenCapacityConfigured && s.ovenCapacity === 1) s.ovenCapacity = 0;
  return s;
}
export const publicSettings = (s: Settings) => ({
  open: s.open,
  directEnabled: s.directEnabled,
  minimumWeb: s.minimumWeb,
  pickupMinutes: s.pickupMinutes,
  deliveryMinutes: s.deliveryMinutes,
  pickupLocation: s.pickupLocation,
  pickup: s.pickup,
  delivery: s.delivery,
  veganSurcharge: s.veganSurcharge,
  hero: s.heroVersions?.published,
  homeTitle: s.homeTitle,
  homeDescription: s.homeDescription,
  banner: s.banner,
  hours: s.hours,
  businessName: s.businessName,
});
export const ovenSettings = (s: Settings) => ({
  open: s.open,
  ovenMinutes: s.ovenMinutes,
  // Las pantallas abiertas antes del hotfix aún comparan el conteo con este número.
  ovenCapacity: s.ovenCapacity || Number.MAX_SAFE_INTEGER,
  temperature: s.temperature,
});
export const baseUnit = (unit: string) =>
  (
    ({
      g: ["g", 1],
      kg: ["g", 1000],
      oz: ["g", 28.349523125],
      ml: ["ml", 1],
      L: ["ml", 1000],
      l: ["ml", 1000],
      fl_oz: ["ml", 29.5735295625],
      pz: ["pz", 1],
    }) as const
  )[unit as "g" | "kg" | "oz" | "ml" | "L" | "l" | "fl_oz" | "pz"];
export function convert(quantity: number, unit: string, base: string) {
  const factor = baseUnit(unit);
  requireState(
    factor && factor[0] === base,
    "Las unidades son incompatibles.",
    422,
  );
  const v = Math.round(quantity * factor[1] * 10000) / 10000;
  requireState(v > 0 && Number.isFinite(v), "Cantidad fuera de rango.", 422);
  return v;
}
export const stockSQL = `select i.id,i.name,i.unit,i.stock-coalesce(h.quantity,0) as free
  from ingredients i left join pl_stock.active_holds() h on h.resource_id=i.id and not h.is_batch`;
// Estado operativo y cantidad vendible al instante de la transacción.
export const doughSQL = `select b.*, b.xmin::text as revision, coalesce(h.quantity,0)::int held,
  case when b.status='ready' and b.expires_at>now()
    then greatest(0,b.remaining-coalesce(h.quantity,0))::int else 0 end as free,
  case when b.status='waste' then 'waste' when b.expires_at<=now() then 'expired'
    when b.remaining=0 then 'empty' else b.status end as effective_status
  from dough_batches b left join pl_stock.active_holds() h on h.resource_id=b.id and h.is_batch`;
export async function doughRefresh(d: DB) {
  const [row] = await d.query<{ms:number|null}>(`select ceil(extract(epoch from (min(expires_at)-now()))*1000)::float8 ms
    from dough_batches where status<>'waste' and expires_at>now() and remaining>0`);
  return row.ms;
}
export async function products(d: DB, publicOnly = false, limitDough = false) {
  const rows = await d.query<Product & { portions: NonNullable<Product["stockPortions"]> }>(
    `with stock as materialized ( ${stockSQL} ), dough as (
      select coalesce(sum(greatest(free,0)),0) as free from (${doughSQL}) b
    ), catalog as (
      select p.*, array(select l.label from product_ingredient_labels l join ingredients i on i.id=l.ingredient_id
        where l.product_id=p.id and i.cheese_role='base') as cheese_labels,
      p.cheese_mode='swap' and exists(select 1 from ingredients where cheese_role='vegan')
        and exists(select 1 from recipe_items r join ingredients i on i.id=r.ingredient_id
        where r.product_id=p.id and i.cheese_role='base') and not exists(select 1 from recipe_items r join ingredients i on i.id=r.ingredient_id
        where r.product_id=p.id and i.cheese_role='vegan') as compatible
      from products p where not $2::boolean or not p.archived
    )
    select p.id,p.name,p.description,p.price,p.image,p.ingredients,p.removable,p.archived,p.position,p.available,
      p.promo_image as "promoImage",p.is_new as "isNew",p.slug,p.category,p.size_cm as "sizeCm",p.cheese_mode as "cheeseMode",p.diet_class as "dietClass",p.diet_verified as "dietVerified",
      p.compatible as "canSwap",p.cheese_labels as "cheeseLabels",variants.portions
    from catalog p cross join lateral (
      select jsonb_object_agg(case when swap then 'vegan' else 'standard' end, parts) as portions
      from (values (false),(true)) v(swap) cross join lateral (
        select coalesce(jsonb_agg(to_jsonb(part) order by part.name), '[]'::jsonb) as parts from (
          select s.id::text,s.name,s.unit,r.base_quantity as portion,s.free,
            array(select l.label from product_ingredient_labels l where l.product_id=p.id and l.ingredient_id=s.id) as labels
          from pl_line_recipe(p.id,'{}',v.swap) r join stock s on s.id=r.ingredient_id
          where not $1::boolean or r.category<>'masa'
          union all select 'dough','Masa lista','bolas',1,free,'{}'::text[] from dough
            where $1 and exists(select 1 from recipe_items where product_id=p.id)
        ) part
      ) recipe where not swap or p.compatible
    ) variants order by p.position,p.name`,
    [limitDough, publicOnly],
  );
  return rows.map(({ portions, ...p }) => {
    const enough = (parts = [] as typeof portions.standard) =>
      p.available && parts.length > 0 && !shortages([{ portions: parts, quantity: 1, removed: [] }]).length;
    const standardAvailable = enough(portions.standard), veganAvailable = enough(portions.vegan);
    return { ...p, standardAvailable, veganAvailable,
      ...(publicOnly ? { available: standardAvailable || veganAvailable } : { stockPortions: portions }),
    };
  });
}
export const zones = (d: DB) =>
  d.query<Zone>("select * from delivery_zones order by name");
export const promotions = (d: DB) =>
  d.query<Promotion>(
    "select id,code,percent::float8,enabled,web_only as \"webOnly\" from promotions order by code",
  );
export const ingredients = (d: DB) =>
  d.query<Ingredient>(
    `select id,name,mother_formula as "motherFormula",cheese_role as "cheeseRole",reference_price as "referencePrice",unit,stock::float8,minimum::float8,supplier,purchase_quantity::float8 as "purchaseQuantity",purchase_price as "purchasePrice",purchase_unit as "purchaseUnit",purchase_date::text as "purchaseDate",presentation,unit_cost::float8 as "unitCost" from ingredients order by name`,
  );
export const purchases = (d: DB) =>
  d.query<Purchase>(
    `select id,ingredient_id as "ingredientId",quantity::float8,unit,price,date::text,supplier from ingredient_purchases order by date desc,id desc limit 300`,
  );
export const recipes = (d: DB) =>
  d.query<Recipe>(`select r.product_id as "productId",r.complete,(r.cost_pending or coalesce(bool_or(i.mother_formula->>'costStatus'='provisional'),false)) as "costPending",
 coalesce(jsonb_agg(jsonb_build_object('ingredientId',i.id,'quantity',x.quantity,'unit',x.unit,'category',x.category) order by i.name) filter(where i.id is not null),'[]') as items,
 greatest(r.cost_updated_at,max(i.cost_updated_at)) as "costUpdatedAt",
 coalesce(sum(x.base_quantity*i.unit_cost) filter(where x.category in ('masa','salsa')),0)::float8 as "motherCost",
 coalesce(sum(x.base_quantity*i.unit_cost) filter(where x.category='empaque'),0)::float8 as "packagingCost",
 coalesce(sum(x.base_quantity*i.unit_cost) filter(where x.category in ('toppings','otros')),0)::float8 as "toppingCost",
 case when r.complete and count(i.id)>0 and count(x.base_quantity)=count(i.unit_cost) then round(sum(x.base_quantity*i.unit_cost))::integer end as cost,
 coalesce(round(sum(x.base_quantity*i.unit_cost)),0)::integer as "partialCost"
 from recipes r left join recipe_items x on x.product_id=r.product_id left join ingredients i on x.ingredient_id=i.id group by r.product_id,r.complete,r.cost_pending`);
export const dough = (d: DB, batchId?: string) =>
  d.query<Dough>(`select id,revision,free as "available",effective_status as "effectiveStatus",held,prepared_at as "preparedAt",flour::float8,hydration::float8,yeast::float8,salt::float8,ball_weight::float8 as "ballWeight",balls,remaining,
 (select coalesce(sum(r.quantity),0)::int from inventory_reservations r where r.batch_id=b.id and r.status='consumed') used,
 (select coalesce(-sum(m.quantity),0)::int from inventory_movements m where m.batch_id=b.id and m.type='waste') waste,
 ferment_start as "fermentStart",ferment_hours::float8 as "fermentHours",expires_at as "expiresAt",status from (${doughSQL}) b where ($1::uuid is null or b.id=$1) order by expires_at desc`,[batchId ?? null]);
export const sales = (d: DB) =>
  d.query<FinanceSale>(
    `select id,date,channel,gross,discount,refund,fee,cost,units,product_sales as "productSales" from finance_sales order by date desc`,
  );
export const expenses = (d: DB) =>
  d.query<Expense>(
    "select id,name,category,amount,date::text,receipt from expenses order by date desc",
  );
export const movements = (d: DB) =>
  d.query<Movement>(
    `select id,ingredient_id as "ingredientId",batch_id as "batchId",type,quantity::float8,date,reason from inventory_movements order by date desc limit 300`,
  );
export const channels = (d: DB) =>
  d.query<ChannelConfig>(
    'select id,name,commission::float8,presentation,product_prices as "productPrices" from sales_channels order by name',
  );
export async function orders(d: DB, privateData: true): Promise<AdminOrder[]>;
export async function orders(
  d: DB,
  privateData: false,
): Promise<KitchenOrder[]>;
export async function orders(d: DB, privateData: boolean) {
  const sandbox = ["sandbox","online-sandbox"].includes(process.env.COMMERCE_MODE || "");
  const joined = sandbox ? "left join uber_sandbox_orders ux on ux.local_id=o.id" : "";
  const manual = "case when o.channel='pos' and o.external_platform is not null then o.created_at end";
  const accepted = `coalesce(o.paid_at,${manual}${sandbox ? ",ux.accepted_at" : ""})`;
  const uber = sandbox ? ",case when ux.local_id is not null then jsonb_build_object('code',ux.display_id,'readyAt',ux.ready_at,'source',ux.source,'readySync',ux.ready_sync) end as uber" : "";
  const extra = privateData
    ? `,case when o.channel='pos' and o.external_platform is null then jsonb_build_object('subtotal',o.subtotal,'discount',o.discount,
        'surcharge',o.pos_surcharge,'operator',o.pos_operator,'method',(select method from payments where id=o.settled_payment_id)) end as "posReceipt",
        case when o.channel='pos' and o.external_platform is not null then (select fee from finance_sales where order_id=o.id) end as "externalCommission",
        (select jsonb_agg(jsonb_build_object('actor',h.actor,'date',h.created_at,'previous',h.previous_amount,
          'amount',h.new_amount,'reason',h.reason) order by h.id) from pl_finance.pos_income_history h where h.order_id=o.id) as "incomeHistory",
        o.total,o.customer_name as name,o.phone,o.email,o.address,o.delivery_references as "references",o.notes,o.created_at as "createdAt"`
    : "";
  // En cocina sólo se necesitan la receta y el tamaño. El costeo queda en el ERP.
  const miaFinance = privateData
    ? `, 'miaFinance', jsonb_build_object('version',i.mia->'version','basePrice',i.mia->'basePrice',
         'extraPrice',i.mia->'extraPrice','cost',i.mia->'cost','partial',i.mia->'partial')`
    : "";
  return d.query<
    KitchenOrder | AdminOrder
  >(`select o.id,o.number,o.status,o.mode,o.channel,o.payment_status as "paymentStatus",${accepted} as "paidAt"${extra}${uber},
 case when o.status in ('ready','dispatched') then o.updated_at end as "stageEndedAt",
 case when o.channel='pos' and o.external_platform is not null then jsonb_build_object('platform',o.external_platform,'folio',o.external_folio) end as "externalPos",
 coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'productId',i.product_id,'name',i.name,'image',i.image,'removed',i.removed,'note',i.note,'cheese',i.cheese,'cheeseSupplement',i.cheese_supplement,'status',u.status,'startedAt',u.started_at,'endsAt',u.ends_at)
  || case when i.mia is null then '{}'::jsonb else jsonb_build_object(
    'mia',i.mia->'items','miaSizeCm',i.mia->'sizeCm'${miaFinance}) end order by i.id,u.ordinal) from order_items i join order_item_units u on u.item_id=i.id where i.order_id=o.id),'[]') as units
 from orders o ${joined} ${privateData ? "" : `where ${accepted} is not null and o.status in ('confirmed','preparing','baking','ready','dispatched')`} order by o.created_at ${privateData ? "desc limit 300" : "asc"}`);
}
export async function notify(
  d: DB,
  s: Settings,
  opts: {
    key: string;
    type: string;
    to: string;
    subject: string;
    orderId?: string;
    payload: Notification["payload"];
  },
) {
  const state = s.notifications[opts.type] === false ? "skipped" : "pending";
  // En KDS, nombrar dedupe exige una política SELECT sobre el aviso del cliente.
  // Sin destino explícito PostgreSQL sigue aplicando su índice único al insertar.
  const conflict = opts.type === "ready" || opts.type === "dispatched" ? "" : "(dedupe)";
  await d.query(
    `insert into notification_events(dedupe,type,recipient,subject,order_id,payload,state) values($1,$2,$3,$4,$5,$6::text::jsonb,$7) on conflict${conflict} do nothing`,
    [
      opts.key,
      opts.type,
      opts.to,
      opts.subject,
      opts.orderId ?? null,
      JSON.stringify(opts.payload),
      state,
    ],
  );
}
