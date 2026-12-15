import type { MiaPart } from "../pizza-mia";
import { miaSummary } from "../mia-preparation";
import { miaSelectionSchema, quoteMia, readMia } from "./pizza-mia";
import { queueDirectLabels } from "./label-jobs";
import { checkTakingPayments, gateway, simulator, webCheckoutFlow } from "../integrations/mp-config";
import { platformIds, platformNames, storefrontChannels } from "../sales-channels";
import { discountAmount } from "../price";
import { canCustomizePizza } from "../dolci";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { db, webDb, type DB } from "../db";
import type {
  CheckoutInput,
  CheckoutResult,
  PaymentUpdate,
  Tracking,
  Settings,
} from "../contracts";
import {
  arr,
  clean,
  doughSQL,
  doughRefresh,
  id,
  list,
  lock,
  money,
  notify,
  publicSettings,
  products,
  promotions,
  recipes,
  requireState,
  settings,
  signal,
  stockSQL,
  ts,
  txt,
  zones,
} from "./common";
const line = z
  .object({
    productId: id,
    mia: miaSelectionSchema.optional(),
    quantity: z.number().int().min(1).max(50),
    cheese: z.literal("vegan").optional(),
    removed: z.array(clean(120)).max(40).default([]),
    note: txt(350).default(""),
  })
  .strict();
const orderInput = z
  .object({
    expectedTotal: money.optional(),
    items: z.array(line).min(1).max(50),
    name: clean(100),
    phone: z
      .string()
      .regex(/^\+?[\d ()-]{8,22}$/)
      .refine((v) => v.replace(/\D/g, "").length >= 8),
    email: z
      .string()
      .email()
      .max(254)
      .transform((v) => v.toLowerCase()).optional(),
    mode: z.enum(["pickup", "delivery"]),
    address: txt(350).optional(),
    postcode: txt(12).optional(),
    zoneId: id.optional(),
    references: txt(300).optional(),
    notes: txt(350).optional(),
    promoCode: txt(40).optional(),
  })
  .strict();
const fields = `checkout_flow as flow,id,token,number,total,subtotal,fee,discount,expires_at as "expiresAt",status`;
const project = (d: DB, idValue: string) =>
  d
    .query<CheckoutResult>(`select ${fields} from orders where id=$1`, [
      idValue,
    ])
    .then(list);
export async function getOrderForPayment(idValue: string) {
  return project(await webDb(), id.parse(idValue));
}
export async function getPendingByToken(token: string) {
  if (!/^[\w-]{40,80}$/.test(token)) return null;
  return list(
    await (
      await webDb()
    ).query<CheckoutResult>(`select ${fields} from orders where token=$1`, [
      token,
    ]),
  );
}
export async function tracking(token: string): Promise<Tracking | null> {
  if (!/^[\w-]{40,80}$/.test(token)) return null;
  type StoredItem = Omit<Tracking["products"][number], "mia"> & { mia: MiaPart[] | null };
  const order = list(
    await (
      await webDb()
    ).query<Omit<Tracking, "products"> & { products: StoredItem[] }>(
      `select number,checkout_flow as flow,estimated_at as "estimatedAt",case when status='pending' and expires_at<=now() then 'cancelled' else status end as status,mode,
      case when status='pending' and expires_at<=now() and payment_status='pending' then 'expired' else payment_status end as "paymentStatus",
      updated_at as "updatedAt",address,
      coalesce((select amount from payments where id=o.settled_payment_id and order_id=o.id and currency='MXN'),0) paid,
      coalesce((select refunded from payments where id=o.settled_payment_id and order_id=o.id),0) refunded,
      (select jsonb_agg(jsonb_build_object('name',name,'quantity',quantity,'cheese',cheese,'note',note,'mia',mia->'items') order by id) from order_items where order_id=o.id) products,
      (select payment_id from mp_attempts where order_id=o.id) as "paymentId",
      (select challenge from mp_attempts where order_id=o.id and o.payment_status in ('pending','processing')) challenge,
      exists(select from stripe_attempts where order_id=o.id and status<>'cancelled') as "stripeAttempt",
      (exists(select from mp_attempts where order_id=o.id) or
       exists(select from stripe_attempts where order_id=o.id and status<>'cancelled')) attempt,
      (select max(u.ends_at) from order_item_units u join order_items i on i.id=u.item_id where i.order_id=o.id having bool_and(u.status in ('baking','ready')) and bool_or(u.status='baking')) eta
      from orders o where token=$1`,
      [token],
    ),
  );
  if (!order) return null;
  // El enlace del cliente sólo muestra nombres y distribución, sin la ficha interna.
  return {
    ...order,
    products: (order.products ?? []).map(({ mia, ...item }) =>
      mia ? { ...item, mia: miaSummary(mia) } : item),
  };
}
export async function getMenu() {
  const d = await db();
  const s = await settings(d);
  const doughRefreshMs = s.limitDough ? await doughRefresh(d) : null;
  const catalog = await products(d, true, s.limitDough);
  return {
    doughRefreshMs,
    mia: process.env.PIZZA_MIA_ENABLED === "true" ? (await readMia(await webDb(), s, catalog))?.menu : undefined,
    commercial: storefrontChannels(
      await d.query<{
        id: string;
        presentation: object;
        productPrices: Record<string, number>;
      }>(
        'select id,presentation,product_prices as "productPrices" from sales_channels',
      ),
      catalog,
    ),
    settings: publicSettings(s),
    products: catalog,
    zones: (await zones(d)).filter((v) => v.enabled),
    promotions: (await promotions(d)).filter((v) => v.enabled),
  };
}
export async function expire(d: DB) {
  const expired = await d.query<{ id: string }>(
    `update orders set status='cancelled',payment_status=case when payment_status in ('processing','disputed','rejected','cancelled') then payment_status else 'expired' end,updated_at=now() where status='pending' and expires_at<=now() returning id`,
  );
  if (expired.length) {
    await d.query(
      "update inventory_reservations set status='released' where status='held' and order_id=any($1::uuid[])",
      [arr(expired.map((x) => x.id))],
    );
    await signal(d, "public", "staff");
  }
  return expired.length;
}
export async function expireReservations() {
  return (await webDb()).tx(async (d) => {
    await lock(d);
    return expire(d);
  });
}
export async function quote(
  d: DB,
  v: Pick<z.infer<typeof orderInput>, "items" | "mode" | "address" | "postcode" | "zoneId" | "promoCode" | "expectedTotal">,
  excludeOrder: string | null = null,
  source: "store" | "whatsapp" | "marketplace" | "pos" = "store",
) {
  const web = source === "store";
  if (web || source === "whatsapp") await checkTakingPayments(d);
  const s = await settings(d);
  if (web) requireState(s.directEnabled ?? simulator(), "El canal de pedidos directos está cerrado.");
  requireState(s.open, "La cocina está cerrada.");
  if (source !== "pos") requireState(s[v.mode], "La modalidad de entrega está desactivada.");
  const quantity = v.items.reduce((sum, x) => sum + x.quantity, 0);
  requireState(quantity <= 50, "El pedido supera el máximo de 50 pizzas.", 422);
  const busy = await d.query<{ n: number }>(
    `select coalesce(sum(i.quantity),0)::int n from order_items i join orders o on o.id=i.order_id where o.id is distinct from $1::uuid and o.status in ('pending','confirmed','preparing','baking')`,
    [excludeOrder],
  );
  requireState(
    busy[0].n + quantity <= s.maxActiveUnits,
    "La cocina alcanzó su capacidad de pedidos.",
  );
  let fee = 0;
  if (v.mode === "delivery" && source !== "marketplace") {
    requireState(
      v.address && v.postcode && v.zoneId,
      "Completa la dirección y la zona.",
      422,
    );
    const zone = (await zones(d)).find(
      (z) =>
        z.id === v.zoneId && z.enabled && z.postcodes.includes(v.postcode!),
    );
    requireState(zone, "Este código postal no está cubierto.");
    fee = zone.fee;
  }
  const catalog = await products(d, false, s.limitDough),
    costs = await recipes(d);
  const mia = v.items.some(x => x.mia) ? await readMia(d, s, catalog, !!excludeOrder) : undefined;
  const lines = v.items.map((x) => {
    const p = catalog.find((p) => p.id === x.productId);
    requireState(
      p && p.available && !p.archived,
      "Una pizza ya no está disponible.",
    );
    requireState(
      canCustomizePizza(p) || (!x.mia && !x.cheese && !x.removed.length),
      "Las pizzas dulces todavía no admiten personalización.",
      422,
    );
    const c = costs.find(r => r.productId === p.id);
    if (x.mia) {
      requireState(web && mia, "PIZZA MIA no está disponible.");
      const custom = quoteMia(mia, x, !!c?.complete);
      return {
        x, p: { ...p, name: custom.name, price: custom.price, image: custom.image },
        supplement: 0, c, snapshot: custom.snapshot,
      };
    }
    requireState(
      x.removed.every((i) => p.removable.includes(i)) &&
        new Set(x.removed).size === x.removed.length,
      "Personalización no permitida.",
      422,
    );
    if (x.cheese) {
      requireState(
        p.canSwap &&
          !x.removed.some((label) => p.cheeseLabels?.includes(label)),
        "La sustitución de queso no es compatible con esta pizza.",
        422,
      );
      requireState(
        Number.isSafeInteger(s.veganSurcharge),
        "Falta configurar el suplemento de queso.",
      );
    }
    requireState(p.stockPortions?.standard.length, "Esta pizza no tiene una receta de inventario.");
    const supplement = x.cheese ? s.veganSurcharge! : 0;
    return { x, p, supplement, c, snapshot: null };
  });
  const subtotal = lines.reduce(
    (sum, { x, p, supplement }) => sum + x.quantity * (p.price + supplement),
    0,
  );
  let discount = 0;
  if (v.promoCode?.trim()) {
    const promo = (await promotions(d)).find(
      (p) => p.enabled && (!p.webOnly || web) && p.code === v.promoCode!.trim().toUpperCase(),
    );
    requireState(promo, "La promoción ya no está disponible.");
    discount = discountAmount(subtotal, promo.percent);
  }
  if (mia && mia.config.minMargin > 0) {
    for (const { snapshot, p } of lines) {
      if (!snapshot) continue;
      const net = Math.floor(p.price * (subtotal - discount) / subtotal);
      requireState(!snapshot.partial && net > 0 &&
        (net - snapshot.cost) * 100 >= net * mia.config.minMargin,
        "Esta combinación no está disponible con los precios y descuentos actuales.");
    }
  }
  if (web) requireState(subtotal - discount >= (s.minimumWeb ?? 0), "No se alcanza el pedido mínimo después del descuento.");
  const total = subtotal + fee - discount;
  requireState(
    v.expectedTotal === undefined || v.expectedTotal === total,
    "El total cambió. Revisa tu carrito antes de pagar.",
  );
  requireState(total > 0, "El total debe ser mayor que cero.", 422);
  return { s, quantity, fee, lines, subtotal, discount, total };
}
async function reserveStock(
  d: DB,
  orderId: string,
  quantity: number,
  s: Settings,
) {
  // Dough flour was charged to the batch when it was mixed.
  const needs = await d.query<{ id: string; need: string; enough: boolean }>(
    `select ri.ingredient_id as id,sum(ri.base_quantity*i.quantity) as need,sum(ri.base_quantity*i.quantity)<=s.free as enough from order_items i
       cross join lateral (
         select r.ingredient_id,r.base_quantity,r.category from pl_line_recipe(i.product_id,i.removed,i.cheese is not distinct from 'swap') r
           where i.mia is null
         union all
         select m."ingredientId",m.quantity,m.category from jsonb_to_recordset(i.mia->'items')
           as m("ingredientId" uuid,quantity numeric,category text)
       ) ri join (${stockSQL}) s on s.id=ri.ingredient_id where i.order_id=$1 and (not $2::boolean or ri.category<>'masa') group by ri.ingredient_id,s.free`,
    [orderId, s.limitDough],
  );
  for (const n of needs) {
    requireState(n.enough, "No hay insumos suficientes para este carrito.");
    await d.query(
      "insert into inventory_reservations(order_id,ingredient_id,quantity,status) values($1,$2,$3,'held')",
      [orderId, n.id, n.need],
    );
  }
  if (s.limitDough) {
    let remaining = quantity;
    const batches = await d.query<{ id: string; free: string }>(
      `select id,free from (${doughSQL}) b where free>=1 order by expires_at,id`,
    );
    for (const b of batches) {
      const take = Math.min(remaining, Number(b.free));
      await d.query(
        "insert into inventory_reservations(order_id,batch_id,quantity,status) values($1,$2,$3,'held')",
        [orderId, b.id, take],
      );
      remaining -= take;
      if (!remaining) break;
    }
    requireState(remaining === 0, "Ya no quedan suficientes bolas de masa.");
  }
}
// Se ejecuta bajo el mismo bloqueo de comercio que checkout y los cambios del ERP.
export async function renewPaymentReservation(d: DB, orderId: string) {
  const [o] = await d.query<
    CheckoutInput & {
      channel: string;
      total: number;
      subtotal: number;
      discount: number;
      fee: number;
    }
  >(
    `select channel,mode,address,postcode,zone_id as "zoneId",promo_code as "promoCode",total,subtotal,discount,fee
     from orders where id=$1 and status='pending' and expires_at>clock_timestamp()`,
    [orderId],
  );
  requireState(o, "La reserva venció o ya fue procesada.");
  const items = await d.query<
    CheckoutInput["items"][number] & { unitPrice: number; version: string | null }
  >(
    `select product_id as "productId",quantity,removed,note,case when cheese='swap' then 'vegan' end as cheese,
      mia->'selection' as mia,mia->>'version' as version,unit_price as "unitPrice" from order_items where order_id=$1 order by id`,
    [orderId],
  );
  const q = await quote(
    d,
    { ...o, items, expectedTotal: o.total } as z.infer<typeof orderInput>,
    orderId, o.channel === "store" ? "store" : "whatsapp",
  );
  requireState(
    q.fee === o.fee &&
      q.subtotal === o.subtotal &&
      q.discount === o.discount &&
      q.lines.every(
        ({ p, supplement, snapshot }, i) => p.price + supplement === items[i].unitPrice &&
          (snapshot?.version ?? null) === items[i].version,
      ),
    "Cambió el desglose del pedido. Vuelve al carrito.",
  );
  await d.query(
    "delete from inventory_reservations where order_id=$1 and status='held'",
    [orderId],
  );
  await reserveStock(d, orderId, q.quantity, q.s);
}
export async function writeOrderItems(
  d: DB, orderId: string, { lines, quantity, s }: Pick<Awaited<ReturnType<typeof quote>>, "lines" | "quantity" | "s">,
  prices?: number[],
) {
  for (const [index, { x, p, c, supplement, snapshot }] of lines.entries()) {
    const adjusted = snapshot
      ? { cost: snapshot.partial ? null : snapshot.cost, partial: snapshot.cost }
      : (await d.query<{ cost: number | null; partial: number }>(
        `select case when $3::boolean and count(*)=count(i.unit_cost) then coalesce(round(sum(ri.base_quantity*i.unit_cost)),0)::int end cost, coalesce(round(sum(ri.base_quantity*i.unit_cost)),0)::int partial
    from pl_line_recipe($1,$2::text[],$4) ri join ingredients i on i.id=ri.ingredient_id`,
        [p.id, arr(x.removed), c?.cost != null, !!x.cheese],
      ))[0];
    const row = await d.query<{ id: string }>(
      `insert into order_items(order_id,product_id,name,image,unit_price,unit_cost,partial_cost,quantity,removed,note,cheese,cheese_supplement,mia) values($1,$2,$3,$4,$5,$6,$7,$8,$9::text[],$10,$11,$12,$13::text::jsonb) returning id`,
      [
        orderId,
        p.id,
        p.name,
        p.image,
        prices?.[index] ?? (p.price + supplement),
        adjusted.cost,
        adjusted.partial,
        x.quantity,
        arr(x.removed),
        x.note,
        x.cheese ? "swap" : p.cheeseMode === "native" ? "native" : null,
        supplement,
        snapshot ? JSON.stringify(snapshot) : null,
      ],
    );
    await d.query(
      "insert into order_item_units(item_id,ordinal) select $1,generate_series(1,$2::integer)",
      [row[0].id, x.quantity],
    );
  }
  await reserveStock(d, orderId, quantity, s);
}
export async function checkout(
  raw: CheckoutInput,
  key: string,
  channel: "store" | "whatsapp" = "store",
): Promise<CheckoutResult> {
  const v = orderInput.parse(raw);
  requireState(
    channel === "store" || channel === "whatsapp",
    "Canal inválido.",
    422,
  );
  requireState(
    typeof key === "string" && /^[a-zA-Z0-9_-]{12,160}$/.test(key),
    "Clave de pedido inválida.",
    422,
  );
  const hash = createHash("sha256")
    .update(JSON.stringify(channel === "store" ? v : { channel, order: v }))
    .digest("hex");
  return (await webDb()).tx(async (d) => {
    await lock(d);
    await expire(d);
    const existing = list(
      await d.query<CheckoutResult & { hash: string }>(
        `select ${fields},request_hash as hash from orders where request_key=$1`,
        [key],
      ),
    );
    if (existing) {
      requireState(
        existing.hash === hash,
        "La clave ya pertenece a otro carrito.",
      );
      const { hash: _, ...res } = existing;
      return res;
    }
    const { s, quantity, fee, lines, subtotal, discount, total } = await quote(
      d,
      v, null, channel,
    );
    const created = (
      await d.query<CheckoutResult>(
        `insert into orders(token,request_key,request_hash,status,mode,customer_name,phone,email,address,postcode,delivery_references,notes,subtotal,fee,discount,total,channel,payment_gateway,zone_id,promo_code,expires_at,checkout_flow,estimated_at)
    values($1,$2,$3,'pending',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,now()+interval '15 minutes',$20,now()+$21::int*interval '1 minute') returning ${fields}`,
        [
          randomBytes(32).toString("base64url"),
          key,
          hash,
          v.mode,
          v.name,
          v.phone,
          v.email ?? "",
          v.address ?? "",
          v.postcode ?? "",
          v.references ?? "",
          v.notes ?? "",
          subtotal,
          fee,
          discount,
          total,
          channel,
          gateway(),
          v.zoneId ?? null,
          v.promoCode ?? null,
          channel === "store" ? webCheckoutFlow() : "bricks",
          (v.mode === "pickup" ? s.pickupMinutes : s.deliveryMinutes) || null,
        ],
      )
    )[0];
    await writeOrderItems(d, created.id, { lines, quantity, s });
    await signal(d, "public", "staff");
    return created;
  });
}
export async function orderNotify(
  d: DB,
  s: Settings,
  orderId: string,
  type: string,
  subject: string,
  internal = false,
  suffix = "",
) {
  const r = (
    await d.query<{
      email: string;
      number: number;
      token: string;
      total: number;
      mode: "pickup" | "delivery";
      products: string[];
    }>(
      `select email,number,token,total,mode,array(select quantity::text||' × '||name from order_items where order_id=o.id order by id) products from orders o where o.id=$1`,
      [orderId],
    )
  )[0];
  const { email, ...payload } = r;
  if (!internal && !email) return;
  await notify(d, s, {
    key: [type, orderId, suffix].join("/"),
    type,
    to: internal ? s.notificationEmail : email,
    subject,
    orderId,
    payload,
  });
}
const eventSchema = z.object({
  provider: z.enum(["stripe", "mercadopago"]).optional(),
  attemptId: id.optional(),
  eventId: clean(200),
  paymentId: clean(200),
  orderId: id,
  status: z.enum([
    "approved",
    "pending",
    "rejected",
    "cancelled",
    "refunded",
    "charged_back",
    "processing",
    "disputed",
  ]),
  amount: money,
  currency: z.string().length(3),
  refunded: money.optional(),
  fee: money.optional(),
  net: z.number().int().optional(),
  taxes: money.optional(),
  method: clean(80).optional(),
  creditedAt: ts.optional(),
  providerCreatedAt: ts.optional(),
  environment: z.enum(["test", "production"]).optional(),
  challenge: z
    .object({ externalResourceURL: z.url(), creq: z.string() })
    .optional(),
  updatedAt: ts,
});
export async function consumeReservations(d: DB, orderId: string, reason: string) {
  await d.query(
    "update ingredients i set stock=stock-r.quantity from inventory_reservations r where r.ingredient_id=i.id and r.order_id=$1 and r.status='held'",
    [orderId],
  );
  await d.query(
    "update dough_batches b set remaining=remaining-r.quantity::int from inventory_reservations r where r.batch_id=b.id and r.order_id=$1 and r.status='held'",
    [orderId],
  );
  await d.query(
    `insert into inventory_movements(ingredient_id,batch_id,quantity,type,reason,order_id,reservation_id) select ingredient_id,batch_id,-quantity,'consumption',$2,order_id,id from inventory_reservations where order_id=$1 and status='held' on conflict(reservation_id) do nothing`,
    [orderId, reason],
  );
  await d.query(
    "update inventory_reservations set status='consumed' where order_id=$1 and status='held'",
    [orderId],
  );
}
async function recordOrderSale(d: DB, orderId: string, refunded: number, fee: number | null, saleDate?: string | Date) {
  await d.query(
    `insert into finance_sales(order_id,date,channel,gross,discount,refund,fee,cost,units,product_sales)
     select o.id,coalesce(o.paid_at,$4::timestamptz),coalesce(o.external_platform,o.channel),o.subtotal+o.fee+o.pos_surcharge,o.discount,$2,$3,
       case when count(i.id)=count(i.unit_cost) then sum(i.quantity*i.unit_cost)::integer end,
       sum(i.quantity)::integer,jsonb_agg(jsonb_build_object('name',i.name,'quantity',i.quantity,'amount',i.quantity*i.unit_price))
     from orders o join order_items i on i.order_id=o.id where o.id=$1 group by o.id
     on conflict(order_id) do nothing`,
    [orderId, refunded, fee, saleDate ?? null],
  );
}

// Reevaluar las reservas congeladas, sin volver a cotizar una venta cobrada.
// Si algo impide cocinar, emitir la incidencia dentro de la misma transacción.
async function validReservation(d: DB, orderId: string, limitDough: boolean) {
  const [r] = await d.query<{ valid: boolean }>(
    `select count(*)>0
       and exists(select from orders where id=$1 and expires_at>clock_timestamp())
       and bool_and(r.status='held' and case when r.batch_id is null then i.stock>=r.quantity
         else b.expires_at>clock_timestamp() and b.status='ready' and b.remaining>=r.quantity end)
       and (not $2::boolean or coalesce(sum(r.quantity) filter(where r.batch_id is not null),0)=
         (select sum(quantity) from order_items where order_id=$1)) as valid
     from inventory_reservations r
     left join dough_batches b on b.id=r.batch_id
     left join ingredients i on i.id=r.ingredient_id
     where r.order_id=$1`, [orderId, limitDough],
  );
  return r.valid;
}

export async function applyPayment(raw: PaymentUpdate) {
  const v = eventSchema.parse(raw);
  requireState((v.refunded ?? 0) <= v.amount, "Reembolso inválido.", 422);
  return (await webDb()).tx(async (d) => {
    await lock(d);
    await expire(d);
    const o = list(
      await d.query<{
        id: string;
        total: number;
        status: string;
        paid_at: Date | null;
        payment_status: string;
        checkout_flow: string;
        settled_payment_id: string | null;
        payment_gateway: string;
      }>(
        `select id,total,status,paid_at,payment_status,checkout_flow,settled_payment_id,payment_gateway from orders where id=$1 for update`,
        [v.orderId],
      ),
    );
    requireState(o, "Pedido desconocido.", 404);
    requireState(o.payment_gateway !== "manual", "El cobro de mostrador se registró manualmente.", 422);
    const stripe = v.provider === "stripe";
    const localStripe = stripe && o.payment_gateway === "simulator" && simulator() && v.environment === "test";
    if (v.environment && o.payment_gateway !== "legacy" && !localStripe) {
      requireState(
        o.payment_gateway === v.environment,
        "El entorno del pedido no coincide.",
        422,
      );
    }
    const hosted = !!v.environment && o.checkout_flow === "pro";
    let differentAttempt = false;
    let previousAttemptStatus: string | null = null;
    if (stripe) {
      requireState(v.environment && v.attemptId && /^pi_[A-Za-z0-9_]{1,96}$/.test(v.paymentId),
        "Falta el intento verificado de Stripe.", 422);
      const [attempt] = await d.query<{ payment_id: string | null; status: string; method: string }>(
        `select payment_id,status,method from stripe_attempts
         where id=$1 and order_id=$2 and environment=$3 for update`,
        [v.attemptId, o.id, v.environment],
      );
      requireState(attempt && (!attempt.payment_id || attempt.payment_id === v.paymentId),
        "El intento de Stripe no coincide con el pago.", 422);
      requireState(!v.method || v.method === attempt.method, "El método de Stripe no coincide.", 422);
      v.method = attempt.method;
      previousAttemptStatus = attempt.status;
    } else if (v.environment && o.payment_gateway !== "legacy") {
      const [attempt] = await d.query<{ payment_id: string | null; status: string | null }>(
        "select a.payment_id,(select p.status from payments p where p.id=a.payment_id) status from mp_attempts a where a.order_id=$1 for update",
        [o.id],
      );
      requireState(attempt, "Falta el intento de pago de este pedido.", 422);
      previousAttemptStatus = attempt.status;
      differentAttempt =
        attempt.payment_id !== null && attempt.payment_id !== v.paymentId;
    } else if (!v.environment) {
      requireState(["legacy", "simulator"].includes(o.payment_gateway) && simulator(),
        "Este pedido requiere confirmación del proveedor.", 422);
      const [active] = await d.query(
        "select 1 from stripe_attempts where order_id=$1 and status<>'cancelled'", [o.id],
      );
      requireState(!active, "Este pedido ya tiene un pago express en curso.");
    }
    const seen = await d.query(
      "insert into payment_events(id,payment_id,order_id,status) values($1,$2,$3,$4) on conflict do nothing returning id",
      [v.eventId, v.paymentId, o.id, v.status],
    );
    if (!seen.length) return { status: o.status, duplicate: true };
    const s = await settings(d);
    if (stripe && previousAttemptStatus === "cancelled") {
      // La cancelación de un Intent es irreversible. Un evento tardío jamás
      // modifica al siguiente intento ni vuelve a abrir el carrito.
      if (v.status === "approved") {
        await orderNotify(d, s, o.id, "intervention", "Aprobación de un intento cancelado", true, v.paymentId);
        await signal(d, "staff");
        return { status: "review" };
      }
      return { status: o.status, stale: true };
    }
    const previous = list(
      await d.query<{
        order_id: string;
        provider: string | null;
        status: string;
        updated_at: string;
        refunded: number;
      }>(
        "select order_id,provider,status,updated_at,refunded from payments where id=$1 for update",
        [v.paymentId],
      ),
    );
    if (previous) {
      requireState(
        previous.order_id === o.id && (previous.provider === "stripe") === stripe,
        "La referencia del pago no coincide.",
      );
      if (new Date(previous.updated_at) > new Date(v.updatedAt)) {
        // Stripe usa la hora local de inicio de la consulta y una huella sin fecha.
        // Deshacer también el INSERT del evento permite releer la misma huella.
        requireState(!stripe, "Lectura de Stripe fuera de orden. Reintenta la conciliación.", 503);
        return { status: o.status, stale: true };
      }
      if (
        (["refunded", "charged_back"].includes(previous.status) &&
          !["refunded", "charged_back"].includes(v.status)) ||
        (["approved", "disputed"].includes(previous.status) &&
          ["pending", "processing", "rejected", "cancelled"].includes(v.status))
      )
        return { status: o.status, stale: true };
    }
    const refunded = Math.max(
      previous?.refunded ?? 0,
      v.refunded ??
        (["refunded", "charged_back"].includes(v.status) ? v.amount : 0),
    );
    const otherPaid =
      o.settled_payment_id !== null && o.settled_payment_id !== v.paymentId;
    await d.query(
      `insert into payments(id,order_id,amount,currency,status,refunded,fee,updated_at,provider) values($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict(id) do update set status=excluded.status,refunded=excluded.refunded,fee=coalesce(excluded.fee,payments.fee),updated_at=excluded.updated_at`,
      [
        v.paymentId,
        o.id,
        v.amount,
        v.currency,
        v.status,
        refunded,
        v.fee ?? null,
        v.updatedAt,
        stripe ? "stripe" : v.environment ? "mercadopago" : null,
      ],
    );
    await d.query(
      `update payments set method=coalesce($2,method),net=coalesce($3,net),taxes=coalesce($4,taxes),
      credited_at=coalesce($5,credited_at),provider_created_at=coalesce($6,provider_created_at) where id=$1`,
      [
        v.paymentId,
        v.method ?? null,
        v.net ?? null,
        v.taxes ?? null,
        v.creditedAt ?? null,
        v.providerCreatedAt ?? null,
      ],
    );
    if (hosted && differentAttempt && !o.paid_at && ["pending", "processing", "disputed"].includes(previousAttemptStatus || "") &&
        ["rejected","cancelled"].includes(v.status)) return {status:o.status};
    if (differentAttempt && (!hosted || !!o.settled_payment_id)) {
      await orderNotify(
        d,
        s,
        o.id,
        "intervention",
        "Segundo ID de Mercado Pago para el mismo pedido",
        true,
        v.paymentId,
      );
      await signal(d, "staff");
      return { status: "review" };
    }
    if (stripe) {
      await d.query(
        "update stripe_attempts set payment_id=$2,status=$3,checked_at=now(),error=null where id=$1",
        [v.attemptId, v.paymentId, v.status],
      );
    } else if (v.environment) {
      await d.query(
        `update mp_attempts set payment_id=$2,checked_at=now(),error=null,
        challenge=case when $3 in ('pending','processing') then coalesce($4::text::jsonb,challenge) end where order_id=$1`,
        [
          o.id,
          v.paymentId,
          v.status,
          v.challenge ? JSON.stringify(v.challenge) : null,
        ],
      );
    }
    if (
      v.amount !== o.total ||
      v.currency !== "MXN" ||
      (!o.paid_at && v.status === "approved" && refunded > 0) ||
      (otherPaid && v.status === "approved")
    ) {
      await orderNotify(
        d,
        s,
        o.id,
        "intervention",
        "Pago que requiere revisión",
        true,
        v.paymentId,
      );
      if (!o.paid_at) {
        await d.query(
          "update orders set status='review',payment_status='review',updated_at=now() where id=$1",
          [o.id],
        );
        await release(d, o.id);
      }
      await signal(d, "staff", "public");
      return { status: o.paid_at ? o.status : "review" };
    }
    if (otherPaid) return { status: o.status };
    if (v.status === "approved") {
      if (!o.paid_at) {
        if (o.status !== "pending" || !s.open || !(await validReservation(d, o.id, s.limitDough))) {
          await d.query(
            "update orders set status='review',payment_status='approved_review',updated_at=now() where id=$1",
            [o.id],
          );
          await release(d, o.id);
          await orderNotify(
            d,
            s,
            o.id,
            "intervention",
            s.open ? "Pago recibido sin reserva vigente" : "Pago recibido con cocina cerrada",
            true,
            v.paymentId,
          );
          await signal(d, "staff", "public");
          return { status: "review" };
        }
        await consumeReservations(d, o.id, "Pedido pagado");
        await d.query(
          "update orders set status='confirmed',payment_status='approved',settled_payment_id=$2,paid_at=now(),estimated_at=now()+(estimated_at-created_at),updated_at=now() where id=$1",
          [o.id, v.paymentId],
        );
        await recordOrderSale(d, o.id, refunded, v.fee ?? null);
        if (o.checkout_flow === "bricks" || o.checkout_flow === "pro") await queueDirectLabels(d, o.id);
        await orderNotify(
          d,
          s,
          o.id,
          "paid_internal",
          "Nuevo pedido pagado",
          true,
        );
        await orderNotify(
          d,
          s,
          o.id,
          "order_confirmed",
          "Tu pedido está confirmado",
        );
        await orderNotify(d, s, o.id, "payment_confirmed", "Recibimos tu pago");
        const low = await d.query<{ id: string; name: string }>(
          "select i.id,i.name from ingredients i join inventory_reservations r on r.ingredient_id=i.id where r.order_id=$1 and i.stock<=i.minimum",
          [o.id],
        );
        for (const i of low)
          await notify(d, s, {
            key: `low_stock/${i.id}/${o.id}`,
            type: "low_stock",
            to: s.notificationEmail,
            subject: "Inventario bajo",
            payload: { detail: i.name },
          });
      }
      await d.query("update orders set payment_status=$2 where id=$1", [
        o.id,
        refunded
          ? refunded === v.amount
            ? "refunded"
            : "partial_refund"
          : "approved",
      ]);
      await d.query(
        "update finance_sales set refund=greatest(refund,$2),fee=coalesce($3,fee) where order_id=$1",
        [o.id, refunded, v.fee ?? null],
      );
    } else if (v.status === "disputed") {
      await d.query(
        "update orders set payment_status='disputed',updated_at=now() where id=$1",
        [o.id],
      );
    } else if (v.status === "pending" || v.status === "processing") {
      if (!o.paid_at && o.status === "pending")
        await d.query(
          "update orders set payment_status=$2,updated_at=now() where id=$1",
          [o.id, v.status],
        );
    } else if (stripe && !o.paid_at && ["rejected","cancelled"].includes(v.status)) {
      // Mantener el mismo pedido y el vencimiento original al cambiar de método.
      // Un rechazo con Intent todavía reutilizable no libera la exclusión.
      if (o.status === "pending" || o.payment_status === "processing")
        await d.query(
          `update orders set payment_status=case when status='pending' then $2::text else 'expired' end,
             updated_at=now() where id=$1`,
          [o.id, v.status === "cancelled" ? "pending" : "processing"],
        );
    } else if (hosted && o.status === "pending" && ["rejected","cancelled"].includes(v.status)) {
      // Checkout Pro permite otro medio dentro de la misma preferencia hasta el vencimiento.
      await d.query("update orders set payment_status=$2,updated_at=now() where id=$1", [o.id, v.status]);
    } else {
      await release(d, o.id);
      if (o.checkout_flow === "bricks" || o.checkout_flow === "pro") await d.query(
        "update sandbox_label_jobs set state='cancelled' where order_id=$1 and state in ('queued','leased')", [o.id]);
      const terminal = ["refunded", "charged_back"].includes(v.status);
      // Cooked food is never put back into usable stock automatically.
      await d.query(
        "update orders set status=case when status in ('picked_up','delivered') then status else 'cancelled' end,payment_status=$2,updated_at=now() where id=$1",
        [o.id, v.status],
      );
      await d.query(
        "update order_item_units u set status='ready',finished_at=now() from order_items i where i.id=u.item_id and i.order_id=$1 and u.status='baking'",
        [o.id],
      );
      if (terminal)
        await d.query(
          "update finance_sales set refund=greatest(refund,$2) where order_id=$1",
          [o.id, refunded],
        );
      await orderNotify(d, s, o.id, "cancelled", "Actualización de tu pedido");
      if (!terminal)
        await orderNotify(
          d,
          s,
          o.id,
          "payment_error",
          "Incidencia de pago",
          true,
          v.paymentId,
        );
    }
    await signal(d, "public", "staff", "kitchen");
    return { status: (await project(d, o.id))!.status };
  });
}
async function release(d: DB, orderId: string) {
  await d.query(
    "update inventory_reservations set status='released' where order_id=$1 and status='held'",
    [orderId],
  );
}

const posInput = z.object({
  requestId: id,
  items: orderInput.shape.items,
  name: txt(100).default(""),
  expectedSubtotal: money,
  collected: money,
  confirmedFee: money.optional(),
  percentBasisPoints: z.number().int().min(0).max(10000).optional(),
  method: z.enum(["cash", "transfer", "card", "mercadopago", "platform_external"]),
  external: z.object({
    platform: z.enum(platformIds),
    folio: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/i).transform(value => value.toUpperCase()),
    gross: money,
    commission: money.optional(),
  }).strict().optional(),
}).strict();

// mutate ya comprobó el rol y adquirió el bloqueo de comercio en esta transacción.
export async function createPosSale(d: DB, raw: unknown, actor: string, canEditIncome: boolean) {
  const v = posInput.parse(raw);
  const source = v.external;
  requireState((v.method === "platform_external") === Boolean(source), "Revisa el origen y el método de liquidación.", 422);
  if (source) {
    requireState(v.confirmedFee === undefined && v.percentBasisPoints === undefined && v.collected === v.expectedSubtotal,
      "Usa el importe bruto y la comisión de la plataforma.", 422);
    requireState(source.commission === undefined || canEditIncome, "Solo ADMIN puede indicar la comisión de la plataforma.", 403);
    requireState(source.commission === undefined || source.commission <= source.gross,
      "La comisión no puede superar el importe bruto.", 422);
  }
  requireState(v.confirmedFee === undefined || (v.method !== "cash" && v.confirmedFee <= v.collected),
    "Revisa la comisión confirmada para este cobro.", 422);
  requireState(canEditIncome || (v.collected === v.expectedSubtotal && v.percentBasisPoints === undefined),
    "Solo ADMIN puede modificar el importe.", 403);
  const key = "pos/" + v.requestId;
  const hash = createHash("sha256").update(JSON.stringify(v)).digest("hex");
  const [previous] = await d.query<{id: string; number: number; hash: string}>(
    "select id,number,request_hash as hash from orders where request_key=$1", [key],
  );
  if (previous) {
    requireState(previous.hash === hash, "Esta cuenta ya se cobró con otros datos.");
    return { ok: true, id: previous.id, number: previous.number };
  }
  if (source) {
    const [duplicate] = await d.query<{ number: number }>(
      "select number from orders where external_platform=$1 and external_folio=$2", [source.platform, source.folio]);
    if (duplicate) requireState(false, `El folio ${source.folio} ya está registrado en ${platformNames[source.platform]} (pedido #${duplicate.number}).`);
  }
  const q = await quote(d, { items: v.items, mode: "pickup", expectedTotal: v.expectedSubtotal }, null, "pos");
  if (v.percentBasisPoints !== undefined)
    requireState(v.collected === q.subtotal - discountAmount(q.subtotal, v.percentBasisPoints / 100),
      "El descuento no corresponde al porcentaje indicado.", 422);
  const discount = source ? 0 : Math.max(0, q.subtotal - v.collected);
  const surcharge = source ? 0 : Math.max(0, v.collected - q.subtotal);
  const total = source?.gross ?? v.collected;
  const origin = source ? platformNames[source.platform] : "Venta directa";
  const [order] = await d.query<{ id: string; number: number; createdAt: Date }>(
    `insert into orders(token,request_key,request_hash,status,payment_status,mode,customer_name,phone,email,
      address,postcode,delivery_references,notes,subtotal,fee,discount,pos_surcharge,total,channel,payment_gateway,pos_operator,
      paid_at,expires_at,external_platform,external_folio)
     values($1,$2,$3,'preparing',$10,'pickup',$4,'','','','','','',$5,0,$6,$7,$8,'pos','manual',$9,
       case when $11::text is null then now() end,now(),$11,$12)
     returning id,number,created_at as "createdAt"`,
    [randomBytes(32).toString("base64url"), key, hash, v.name || (source ? origin : "Mostrador"),
      source?.gross ?? q.subtotal, discount, surcharge, total, actor,
      source ? "external_pending_settlement" : "manual", source?.platform ?? null, source?.folio ?? null],
  );
  await writeOrderItems(d, order.id, q);
  await consumeReservations(d, order.id, origin);
  await d.query(
    `update order_item_units u set started_at=now(), ends_at=now()+interval '9 minutes'
     from order_items i where u.item_id=i.id and i.order_id=$1`, [order.id],
  );
  if (source) {
    await recordOrderSale(d, order.id, 0, source.commission ?? null, order.createdAt);
  } else {
    const paymentId = "pos/" + order.id;
    const fee = v.method === "cash" ? 0 : v.confirmedFee ?? null;
    await d.query(
      "insert into payments(id,order_id,amount,currency,status,method,fee,updated_at) values($1,$2,$3,'MXN','manual',$4,$5,now())",
      [paymentId, order.id, v.collected, v.method, fee],
    );
    await d.query("update orders set settled_payment_id=$2 where id=$1", [order.id, paymentId]);
    await recordOrderSale(d, order.id, 0, fee);
  }
  await queueDirectLabels(d, order.id);
  await d.query("insert into audit_logs(actor,action,entity) values($1,'pos.charge',$2)", [actor, order.id]);
  await signal(d, "staff", "kitchen", "public");
  return { ok: true, id: order.id, number: order.number };
}
