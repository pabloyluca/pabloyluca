import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { webDb, type DB } from "./db";
import { usesLocalData } from "./mode";

const cookieName = "pl_guest";
const cookieOptions = () => ({
  path: "/api/checkout",
  httpOnly: true,
  secure: !usesLocalData() || process.env.APP_URL?.startsWith("https:") === true,
  sameSite: "strict" as const,
});
async function device(d: DB, value?: string) {
  if (!value || !/^[\w-]{43}$/.test(value)) return null;
  const hash = createHash("sha256").update(value).digest("hex");
  await d.query("select set_config('pl.checkout_device',$1,true)", [hash]);
  return hash;
}
export async function checkoutProfile() {
  const value = (await cookies()).get(cookieName)?.value;
  if (!value) return null;
  return (await webDb()).tx(async d => {
    const hash = await device(d, value);
    if (!hash) return null;
    const [row] = await d.query<{
      name: string; phone: string; email: string; mode: "delivery" | "pickup";
      address: string; postcode: string; zoneId: string | null;
    }>(
      `select o.customer_name as name,o.phone,o.email,o.mode,o.address,o.postcode,o.zone_id as "zoneId"
       from checkout_profiles c join orders o on o.id=c.order_id
       where c.token_hash=$1 and c.expires_at>now() and o.channel='store'
       and o.paid_at is not null and o.payment_status='approved'`,
      [hash],
    );
    if (!row) return null;
    const { name, phone, email, mode } = row;
    const parts = row.address?.match(/^(.+), Ext\. (.+?)(?:, Int\. (.+))?$/);
    return {
      name, phone, email, mode,
      ...(mode === "delivery" && parts ? {
        address: parts[1], exterior: parts[2], interior: parts[3] || "",
        postcode: row.postcode, zoneId: row.zoneId,
      } : {}),
    };
  });
}

// Un token de seguimiento no da derecho a activar la recuperación. Sólo el
// checkout original puede consentirla. El vínculo no sirve antes del pago.
export async function rememberCheckout(orderId?: string) {
  const jar = await cookies();
  const previous = jar.get(cookieName)?.value;
  const next = orderId ? randomBytes(32).toString("base64url") : "";
  if (!next && !previous) return;
  await (await webDb()).tx(async d => {
    const oldHash = await device(d, previous);
    await d.query("delete from checkout_profiles where token_hash=$1 or expires_at<=now()", [oldHash]);
    if (next) {
      const hash = await device(d, next);
      await d.query("insert into checkout_profiles(token_hash,order_id) values($1,$2)", [hash, orderId]);
    }
  });
  jar.set(cookieName, next, { ...cookieOptions(), maxAge: next ? 30 * 86400 : 0 });
}
