import { defaultCard, socialMetadata } from "@/lib/social-card";
import { currentCard } from "@/lib/social-store";
import { isPublicCatalog, isVisualPreview } from "@/lib/mode";

export async function storefrontMetadata() {
  if (isVisualPreview() || isPublicCatalog()) return socialMetadata(defaultCard);
  try { return socialMetadata(await currentCard()); }
  catch {
    console.error("[seo-social] No se pudo leer la tarjeta publicada.");
    return socialMetadata(defaultCard);
  }
}
