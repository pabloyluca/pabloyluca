import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { staffRole } from "./domain";
import { isPublicCatalog, isVisualPreview } from "./mode";

export const marker = "pl_return";
export const cookieOptions = () => ({
  httpOnly: true,
  secure:
    !!process.env.VERCEL || process.env.APP_URL?.startsWith("https:") === true,
  sameSite: "lax" as const,
  path: "/",
});
export function enabled() {
  return (
    !isPublicCatalog() &&
    !isVisualPreview() &&
    process.env.CUSTOMER_GOOGLE_ENABLED === "true" &&
    !!process.env.NEXT_PUBLIC_SUPABASE_URL &&
    !!process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY &&
    !!process.env.APP_URL
  );
}
const sessionName = "pl_customer";
export async function customerClient() {
  const jar = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookieOptions: { name: sessionName, ...cookieOptions() },
      cookies: {
        getAll: () => jar.getAll(),
        setAll: (items) => {
          for (const { name, value, options } of items)
            jar.set(name, value, { ...options, ...cookieOptions() });
        },
      },
    },
  );
}
export async function customer(
  client?: Awaited<ReturnType<typeof customerClient>>,
) {
  if (
    !enabled() ||
    (!client &&
      !(await cookies())
        .getAll()
        .some(
          (c) => c.name === sessionName || c.name.startsWith(sessionName + "."),
        ))
  )
    return null;
  const sb = client ?? (await customerClient());
  // getUser valida la sesión con Auth y renueva tokens desde la ruta de servidor.
  const {
    data: { user },
    error,
  } = await sb.auth.getUser();
  if (error || !user?.email_confirmed_at || !user.email) return null;
  const email = user.email.toLowerCase();
  const google = user.identities?.some(
    (i) =>
      i.provider === "google" &&
      i.identity_data?.email_verified === true &&
      i.identity_data.email?.toLowerCase() === email,
  );
  if (!google || (await staffRole(user.id))) return null;
  return { id: user.id, email };
}
export async function signOutCustomer() {
  const jar = await cookies();
  if (enabled()) {
    const sb = await customerClient();
    await sb.auth.signOut({ scope: "local" });
  }
  for (const c of jar.getAll())
    if (c.name.startsWith(sessionName)) jar.delete(c.name);
  jar.delete(marker);
}
export function go(location: string) {
  return new Response(null, {
    status: 303,
    headers: {
      Location: location,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
