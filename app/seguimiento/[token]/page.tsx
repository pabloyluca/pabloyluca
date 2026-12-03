import { configuration, simulator } from "@/lib/integrations/mp-config";
import { TrackingView } from "@/components/store/TrackingView";
import type { Metadata } from "next";
import "@/styles/store.css";

export const metadata: Metadata = {
  title: "Seguimiento del pedido · Pablo & Luca",
  robots: { index: false, follow: false },
  referrer: "same-origin",
};
export default async function OrderPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  let publicKey: string | undefined;
  try { if (!simulator()) publicKey=configuration().publicKey; } catch { /* El recibo también funciona sin el SDK. */ }
  return <TrackingView token={token} publicKey={publicKey} />;
}
