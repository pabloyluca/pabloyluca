import { storefrontMenu } from "@/lib/storefront-menu";
import { Storefront } from "@/components/store/Storefront";
import { defaultCard, socialMetadata } from "@/lib/social-card";
import { currentCard } from "@/lib/social-store";
import { isPublicCatalog, isVisualPreview, isSandbox } from "@/lib/mode";
import "@/styles/store.css";
import "@/styles/pizza-mia.css";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  if (isVisualPreview() || isPublicCatalog()) return socialMetadata(defaultCard);
  try { return socialMetadata(await currentCard()); }
  catch {
    console.error("[seo-social] No se pudo leer la tarjeta publicada.");
    return socialMetadata(defaultCard);
  }
}
export default async function Home() {
  return <Storefront initial={await storefrontMenu()} sandbox={isSandbox()} />;
}
