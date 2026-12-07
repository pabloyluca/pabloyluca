import { cookies } from "next/headers";
import {
  customer,
  customerClient,
  enabled,
  go,
  marker,
} from "@/lib/customer-auth";
import { claimReceipt } from "@/lib/domain/customer";
export async function GET(req: Request) {
  const code = new URL(req.url).searchParams.get("code");
  if (!code || !enabled()) return go("/?perfil=error");
  const sb = await customerClient();
  try {
    const { error } = await sb.auth.exchangeCodeForSession(code);
    if (error) return go("/?perfil=error");
    const user = await customer(sb);
    if (user) {
      const proof = (await cookies()).get(marker)?.value;
      if (proof && req.headers.get("sec-gpc") !== "1")
        await claimReceipt(user, proof);
      return go("/?perfil=ok");
    }
  } catch {
    /* No transmitir errores ni códigos OAuth a la tienda. */
  }
  await sb.auth.signOut({ scope: "local" });
  return go("/?perfil=error");
}
