import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
export async function proxy(request: NextRequest) {
  if (/^\/(pago|seguimiento)\//.test(request.nextUrl.pathname)) {
    const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
    const sdk = "https://*.stripe.com https://*.stripe.network https://*.link.com https://*.mercadopago.com https://*.mercadopago.com.mx https://*.mlstatic.com https://*.mercadolibre.com https://*.mercadolibre.com.mx";
    const csp = [
      "default-src 'self'", "base-uri 'self'", "frame-ancestors 'none'", "object-src 'none'",
      "script-src 'self' 'nonce-" + nonce + "' 'strict-dynamic' " + sdk +
        (process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""),
      "style-src 'self' 'unsafe-inline' https:", "img-src 'self' data: blob: https:",
      "font-src 'self' data: https:", "connect-src 'self' " + sdk + " https://*.stripeassets.com https://*.supabase.co wss://*.supabase.co https://*.meli.la https://*.mercadopago.com.ar",
      // Los bancos emisores alojan los desafíos de 3DS en sus propios dominios.
      "frame-src 'self' https:", "worker-src 'self' blob:",
    ].join("; ");
    const headers = new Headers(request.headers);
    headers.set("Content-Security-Policy", csp);
    headers.set("x-nonce", nonce);
    const response = NextResponse.next({ request: { headers } });
    response.headers.set("Content-Security-Policy", csp);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
  let res = NextResponse.next({ request });
  if (
    !["live","online-sandbox","catalog-cms"].includes(process.env.COMMERCE_MODE || "") ||
    !request.cookies.getAll().some((c) => c.name.startsWith("sb-"))
  )
    return res;
  const sb = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(items) {
          for (const c of items) request.cookies.set(c.name, c.value);
          res = NextResponse.next({ request });
          for (const c of items) res.cookies.set(c.name, c.value, c.options);
        },
      },
    },
  );
  await sb.auth.getClaims();
  return res;
}
export const config = {
  matcher: [
    "/pago/:path*",
    "/seguimiento/:path*",
    "/admin/:path*",
    "/kitchen/:path*",
    "/api/admin/:path*",
    "/api/kitchen",
    "/api/ops",
    "/api/live",
    "/api/reports",
    "/api/upload",
    "/api/files/:path*",
  ],
};
