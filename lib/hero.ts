export interface HeroImage {
  url: string;
  width: number;
  height: number;
}

export interface HeroContent {
  enabled: boolean;
  image: HeroImage;
  imageEnabled: boolean;
  mobileImage: HeroImage | null;
  mobileImageEnabled: boolean;
  title: string;
  titleEnabled: boolean;
  subtitle: string;
  subtitleEnabled: boolean;
  font: "allura" | "serif" | "sans";
  desktopSize: number;
  mobileSize: number;
  color: string;
  x: number;
  y: number;
  underline: boolean;
  ctaEnabled: boolean;
  ctaText: string;
  ctaHref: string;
}

export const initialHero: HeroContent = {
  enabled: true,
  image: { url: "/media/hero-artesanal.webp", width: 1774, height: 887 },
  imageEnabled: true, mobileImage: null, mobileImageEnabled: true,
  title: "Pizza artesanal\ncomo en Italia.", titleEnabled: true,
  subtitle: "", subtitleEnabled: false,
  font: "allura", desktopSize: 68, mobileSize: 20,
  color: "#000000", x: 52, y: 53, underline: true,
  ctaEnabled: false, ctaText: "Ver el menú", ctaHref: "#menu",
};

export interface HeroVersions {
  revision: number;
  published: HeroContent;
  draft: HeroContent | null;
  previous: HeroContent | null;
}
export const initialHeroVersions: HeroVersions = {
  revision: 0, published: initialHero, draft: null, previous: null,
};
