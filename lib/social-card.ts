import type { Metadata } from "next";

export interface SocialCard {
  revision: number;
  title: string;
  description: string;
  alt: string;
  image: string;
}

export const originalCard: SocialCard = {
  revision: -1,
  title: "Pablo & Luca | Pizza Artesanal en Cancún",
  description: "Pizza artesanal de masa de fermentación lenta, ingredientes frescos y horneada al momento. Ordena directo o encuéntranos en Rappi. Cancún · Huayacán.",
  alt: "Pablo & Luca Pizza Artesanal en Cancún · Huayacán. Vespa, paisaje italiano y pizza Margherita con el distintivo de Rappi.",
  image: "/branding/og-pabloyluca-v21.jpg",
};
export const defaultCard: SocialCard = {
  revision: 0,
  title: "Pablo & Luca | Pizza Artesanal",
  description: "Pizza de inspiración italiana, elaborada artesanalmente con ingredientes premium en Cancún.",
  alt: "Pablo & Luca, pizza artesanal de inspiración italiana.",
  image: "/branding/og-pizza-artesanal-832f49aa5c70.jpg",
};

export function socialMetadata(card: SocialCard): Metadata {
  const url = new URL(card.image, "https://www.pabloyluca.com");
  if (card.revision > 0) url.searchParams.set("v", String(card.revision));
  const copy = { title: card.title, description: card.description };
  const image = { url: url.href, alt: card.alt };
  return {
    openGraph: {
      ...copy, url: "https://pabloyluca.com", type: "website", locale: "es_MX", siteName: "Pablo & Luca",
      images: [{ ...image, secureUrl: url.href, type: "image/jpeg", width: 1200, height: 630 }],
    },
    twitter: { ...copy, card: "summary_large_image", images: [image] },
  };
}
