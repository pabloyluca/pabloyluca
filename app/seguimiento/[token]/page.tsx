import { configuration, simulator } from "@/lib/integrations/mp-config";
import { stripeAccess, stripeConfig } from "@/lib/integrations/stripe-config";
import { getStaff } from "@/lib/auth";
import { TrackingView } from "@/components/store/TrackingView";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import "@/styles/store.css";

export const metadata: Metadata = {
  title: "Seguimiento del pedido · Pablo & Luca",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export default async function OrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  if (Object.keys(await searchParams).length)
    redirect("/seguimiento/" + encodeURIComponent(token));
  let publicKey: string | undefined;
  try { if (!simulator()) publicKey=configuration().publicKey; } catch { /* El recibo también funciona sin el SDK. */ }
  let expressKey: string | undefined;
  try { if (await stripeAccess(getStaff)) expressKey = stripeConfig().publicKey; } catch { /* Seguimiento también sin wallets configuradas. */ }
  return <TrackingView token={token} publicKey={publicKey} expressKey={expressKey} />;
}
