import { z } from "zod";
import type { CartLine } from "../contracts";
import type { CustomerProfile, Preferences } from "../customer";
import { webDb, type DB } from "../db";
import { shortages } from "../stock-availability";
import { requireState, txt } from "./common";
import { quote } from "./commerce";

export type Customer = { id: string; email: string };
export const preferences = z
  .object({
    name: z.string().trim().min(2).max(100),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[\d ()-]{8,20}$/)
      .refine((v) => v.replace(/\D/g, "").length >= 8),
    addresses: z
      .array(
        z
          .object({
            address: z.string().trim().min(5).max(250),
            exterior: z.string().trim().min(1).max(20),
            interior: txt(20),
            postcode: z.string().regex(/^\d{5}$/),
            references: txt(250),
          })
          .strict(),
      )
      .max(8),
  })
  .strict();

async function owned<T>(user: Customer, fn: (d: DB) => Promise<T>) {
  return (await webDb()).tx(async (d) => {
    await d.query("select set_config('pl.customer_id',$1,true)", [user.id]);
    return fn(d);
  });
}
export async function profile(
  user: Customer,
  save?: Preferences,
): Promise<CustomerProfile> {
  return owned(user, async (d) => {
    if (save)
      await d.query(
        `insert into customer_preferences(user_id,name,phone,addresses) values($1,$2,$3,$4::jsonb)
 on conflict(user_id) do update set name=excluded.name,phone=excluded.phone,addresses=excluded.addresses`,
        [user.id, save.name, save.phone, JSON.stringify(save.addresses)],
      );
    const [prefs] = await d.query<Preferences>(
      "select name,phone,addresses from customer_preferences where user_id=$1",
      [user.id],
    );
    const orders = await d.query<CustomerProfile["orders"][number]>(
      `select o.id,o.number,o.created_at as date,o.status,
 (select string_agg(i.quantity::text||' × '||i.name,', ' order by i.id) from order_items i where i.order_id=o.id) description
 from customer_orders c join orders o on o.id=c.order_id where c.user_id=$1 and o.channel='store' and o.paid_at is not null order by o.created_at desc`,
      [user.id],
    );
    return {
      email: user.email,
      ...(prefs ?? { name: "", phone: "", addresses: [] }),
      orders,
    };
  });
}

// El comprobante se deriva de la clave aleatoria del checkout, nunca del enlace de seguimiento público.
export async function receipt(token: string, key: string) {
  const [row] = await (
    await webDb()
  ).query<{ proof: string }>(
    `select id::text||'.'||encode(sha256(convert_to(request_key,'UTF8')),'hex') proof
 from orders where token=$1 and request_key=$2 and channel='store' and paid_at is not null and payment_status='approved'`,
    [token, key],
  );
  requireState(row, "No se pudo verificar esta compra.", 403);
  return row.proof;
}
export async function claimReceipt(user: Customer, proof: string) {
  if (!/^[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(proof)) return;
  const [id, hash] = proof.split(".");
  if (!z.uuid().safeParse(id).success) return;
  await owned(user, async (d) => {
    const [order] = await d.query<{ name: string; phone: string }>(
      `with linked as (
 insert into customer_orders(order_id,user_id) select id,$1 from orders
 where id=$2 and channel='store' and lower(email)=$3 and paid_at is not null and payment_status='approved'
 and paid_at>now()-interval '180 days' and encode(sha256(convert_to(request_key,'UTF8')),'hex')=$4
 on conflict do nothing returning order_id)
 select customer_name as name,phone from orders join linked on orders.id=linked.order_id`,
      [user.id, id, user.email, hash],
    );
    if (order)
      await d.query(
        "insert into customer_preferences(user_id,name,phone) values($1,$2,$3) on conflict do nothing",
        [user.id, order.name, order.phone],
      );
  });
}

export async function reorder(user: Customer, id: string) {
  return owned(user, async (d) => {
    const items = await d.query<
      Omit<CartLine, "cheese"> & { cheese: string | null }
    >(
      `select i.product_id as "productId",i.quantity,i.removed,i.note,i.cheese
 from customer_orders c join orders o on o.id=c.order_id join order_items i on i.order_id=o.id
 where c.user_id=$1 and o.id=$2 and o.channel='store' and o.paid_at is not null order by i.id`,
      [user.id, id],
    );
    requireState(items.length, "Pedido no disponible.", 404);
    const cart: CartLine[] = items.map(({ cheese, ...line }) =>
      cheese === "swap" ? { ...line, cheese: "vegan" } : line,
    );

    // Cotizar sólo las pizzas. La dirección y el envío se eligen de nuevo en checkout.
    const { lines, subtotal } = await quote(
      d,
      { items: cart, mode: "pickup" },
      null,
      "store",
      true,
    );
    const selections = lines.map(({ x, p }) => {
      const portions = x.cheese
        ? p.stockPortions?.vegan
        : p.stockPortions?.standard;
      requireState(
        portions?.length && (x.cheese ? p.veganAvailable : p.standardAvailable),
        "Esta opción ya no está disponible.",
      );
      return { ...x, portions };
    });
    requireState(
      !shortages(selections).length,
      "No hay existencias suficientes para repetir este pedido.",
    );
    return { cart, subtotal };
  });
}
