import { z } from "zod";
import { type DB, webDb } from "../db";
import { requireState } from "./common";

const common = { id: z.uuid(), session: z.uuid() };
const browserEvent = z.discriminatedUnion("event", [
  z.object({
    ...common,
    event: z.enum(["pizza_mia_viewed", "pizza_mia_started", "half_and_half_enabled",
      "pizza_named", "pizza_mia_added_to_cart", "pizza_mia_shared"]),
  }).strict(),
  z.object({
    ...common, event: z.enum(["ingredient_added", "ingredient_removed"]),
    ingredient: z.enum(["pepperoni", "funghi", "olive", "fresca", "serrano", "salmon", "tonno", "arugula", "vegan"]),
  }).strict(),
  z.object({ ...common, event: z.literal("pizza_mia_checkout_started"), checkout: z.uuid() }).strict(),
]);

export async function collectMia(raw: unknown) {
  requireState(process.env.PIZZA_MIA_ENABLED === "true", "Experiencia desactivada.", 404);
  const v = browserEvent.parse(raw);
  await (await webDb()).query(
    `insert into pizza_mia_events(id,session_id,event,ingredient,checkout_id)
     values($1,$2,$3,$4,$5) on conflict do nothing`,
    [v.id, v.session, v.event, "ingredient" in v ? v.ingredient : null, "checkout" in v ? v.checkout : null],
  );
}

export type MiaMetrics = {
  sessions: {
    views: number; starts: number; carts: number; purchases: number; checkouts: number;
    shares: number; eligible: number; abandoned: number;
  };
  sales: {
    custom: boolean; orders: number; tickets: number; units: number;
    revenue: number; extras: number; cost: number; partial: boolean;
  }[];
  favorites: { key: string; portions: number }[];
};

export async function miaMetrics(d: DB): Promise<MiaMetrics> {
  const [sessions] = await d.query<MiaMetrics["sessions"]>(`
    with visits as (
      select session_id,
        bool_or(event='pizza_mia_viewed') viewed, bool_or(event='pizza_mia_started') started,
        bool_or(event='pizza_mia_added_to_cart') cart, bool_or(event='pizza_mia_checkout_started') checkout,
        bool_or(event='pizza_mia_purchase_completed') purchased, bool_or(event='pizza_mia_shared') shared,
        max(at) < now()-interval '30 minutes' idle
      from pizza_mia_funnel
      where at>=now()-interval '30 days' and session_id is not null
      group by session_id
    )
    select count(*)::int views, count(*) filter(where started)::int starts,
      count(*) filter(where cart)::int carts, count(*) filter(where checkout)::int checkouts,
      count(*) filter(where purchased)::int purchases, count(*) filter(where shared)::int shares,
      count(*) filter(where started and idle)::int eligible,
      count(*) filter(where started and idle and not cart and not purchased)::int abandoned
    from visits where viewed`);

  // Repartir descuentos y devoluciones proporcionalmente, sin atribuir el envío a ingredientes.
  const sales = await d.query<MiaMetrics["sales"][number]>(`
    with paid as (
      select o.id, i.mia is not null custom, i.quantity, i.unit_price,
        coalesce(i.unit_cost,i.partial_cost) unit_cost, i.unit_cost is null
          or coalesce((i.mia->>'partial')::boolean,false) partial,
        (i.mia->>'extraPrice')::int extra,
        greatest(0,f.gross-f.discount-f.refund) total,
        (o.subtotal-o.discount)::numeric/nullif(o.subtotal,0)
          *greatest(0,f.gross-f.discount-f.refund)/nullif(f.gross-f.discount,0) factor
      from orders o join order_items i on i.order_id=o.id join finance_sales f on f.order_id=o.id
      where o.channel='store' and o.paid_at>=now()-interval '30 days'
    ), tickets as (
      select id,custom, max(total) total, sum(quantity) units, sum(quantity*unit_price*factor) revenue,
        sum(quantity*unit_cost) cost, bool_or(partial) partial, sum(quantity*extra*factor) extras
      from paid group by id,custom
    )
    select custom, count(*)::int orders, round(avg(total))::float8 tickets,
      sum(units)::float8 units, round(sum(revenue))::float8 revenue,
      round(coalesce(sum(extras),0))::float8 extras, sum(cost)::float8 cost, bool_or(partial) partial
    from tickets group by custom`);

  const favorites = await d.query<MiaMetrics["favorites"][number]>(`
    select part->>'key' as key, sum(i.quantity*(part->>'quantity')::int*
      case when part->>'side'='whole' then 1 else 0.5 end)::float8 portions
    from orders o join order_items i on i.order_id=o.id
    cross join lateral jsonb_array_elements(i.mia->'selection'->'toppings') part
    where o.channel='store' and o.paid_at>=now()-interval '30 days' and i.mia is not null
    group by 1 order by 2 desc,1 limit 5`);
  return { sessions, sales, favorites };
}
