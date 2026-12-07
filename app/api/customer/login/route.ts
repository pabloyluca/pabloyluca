import { api, budget, sameOrigin } from "@/lib/http";
import { customerClient, enabled, go } from "@/lib/customer-auth";
export const POST = api(async (req) => {
  sameOrigin(req);
  if (!enabled()) return go("/?perfil=error");
  await budget(req, "customer-login", 20, 600);
  const sb = await customerClient();
  const { data, error } = await sb.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: new URL("/api/customer/callback", process.env.APP_URL!).href,
      queryParams: { prompt: "select_account" },
    },
  });
  return go(error || !data.url ? "/?perfil=error" : data.url);
});
