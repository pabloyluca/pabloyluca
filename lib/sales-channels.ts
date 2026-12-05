export const platformNames = {
  rappi: "Rappi",
  uber: "Uber Eats",
  didi: "DiDi Food",
} as const;
export type PlatformId = keyof typeof platformNames;
export const platformIds = ["rappi", "uber", "didi"] as const;

export const rappiChannel = {
  storeId: "1930501691",
  publicRestaurantId: "717312",
  operation: "Registro manual · API pendiente",
} as const;

export const defaultDirect = {
  visible: true,
  eyebrow: "De nuestro horno a tu mesa",
  heading: "Ordena aquí y ahorra hasta",
  percent: 0,
  showPercent: true,
  promo: "Los mejores precios, directo con nosotros.",
  coverage: "Entregas limitadas en zona Huayacán.",
  cta: "Ordenar ahora",
  closed: "Cocina cerrada · Puedes consultar el menú.",
};
export type DirectBanner = typeof defaultDirect;

export function defaultPlatform(id: PlatformId) {
  return {
    visible: true,
    enabled: id === "rappi",
    url: id === "rappi"
      ? `https://www.rappi.com.mx/restaurantes/delivery/${rappiChannel.publicRestaurantId}-pablo-luca`
      : "",
    description: "Entrega a domicilio",
    cta: "Ordenar en " + platformNames[id],
    includesShipping: false,
    legend: "",
    position: platformIds.indexOf(id),
  };
}
export type PlatformCard = ReturnType<typeof defaultPlatform>;
type ChannelRow = {
  id: string;
  productPrices?: Record<string, number>;
  presentation?: Partial<DirectBanner & PlatformCard>;
};
export function storefrontChannels(rows: ChannelRow[], products: {id:string;price:number;archived:boolean}[] = []) {
  const direct = rows.find((row) => row.id === "store")?.presentation;
  const platforms = platformIds
    .map((id) => {
      const card = {
        ...defaultPlatform(id),
        ...rows.find((row) => row.id === id)?.presentation,
      };
      return { ...card, id, url: card.enabled ? card.url : "" };
    })
    .filter((card) => card.visible)
    .sort((a, b) => a.position - b.position);
  const maximum = savingsRange(products, platforms.map(card => rows.find(row => row.id === card.id)?.productPrices ?? {}));
  const percent = maximum == null ? 0 : Math.max(0, Math.floor(maximum * 100) / 100);
  return { direct: { ...defaultDirect, ...direct, percent, showPercent: (direct?.showPercent ?? true) && percent > 0 }, platforms };
}
export type StorefrontChannels = ReturnType<typeof storefrontChannels>;

export function savingsRange(
  products: { id: string; price: number; archived: boolean }[],
  prices: Record<string, number>[],
) {
  const values = products
    .filter((p) => !p.archived)
    .flatMap((p) =>
      prices
        .map((list) => list[p.id])
        .filter((price) => price > 0)
        .map((price) => (100 * (price - p.price)) / price),
    );
  return values.length ? Math.max(...values) : null;
}
