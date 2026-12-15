import "server-only";
import type { Menu } from "./contracts";
import { previewMia } from "./domain/pizza-mia";
import published from "./published-menu.json";
import {
  paymentSettings,
  simulator,
  duringService, configuration, scheduleMessage, webCheckoutFlow,
} from "./integrations/mp-config";
import { db as catalogDb, webDb as db } from "./db";
import { settings as readSettings } from "./domain/common";
import { storefrontChannels } from "./sales-channels";
import { getMenu } from "./domain";
import { isPublicCatalog, isVisualPreview } from "./mode";

export async function storefrontMenu(): Promise<Menu> {
  if (isPublicCatalog() || isVisualPreview()) {
    if (isVisualPreview() && process.env.PIZZA_MIA_ENABLED === "true" && process.env.VERCEL_ENV !== "production") {
      const demo = published as Menu;
      return { ...demo, mia: previewMia(demo.products),
        settings: { ...demo.settings, open: true, directEnabled: true, pickup: true },
        paymentNotice: "Simulación privada. El pago está desactivado.",
      };
    }
    return {
      ...published,
      settings: { ...published.settings, open: false },
    } as Menu;
  }
  const menu = await getMenu();
  const simulated = simulator();
  const settings = { ...menu.settings, directEnabled: menu.settings.directEnabled ?? simulated };
  const result = { ...menu, settings };
  if (!settings.directEnabled) return result;
  const unavailable = "El pago en línea aún no está habilitado.";
  if (!simulated) {
    try { configuration(true, webCheckoutFlow() === "bricks"); }
    catch { return { ...result, paymentNotice: unavailable }; }
  }
  const cfg = await paymentSettings(await db());
  if (simulated && !cfg.opens) return result;
  if (!cfg.enabled || (!cfg.credit && !cfg.debit)) return { ...result, paymentNotice: unavailable };
  return duringService(cfg) ? result : { ...result, paymentNotice: scheduleMessage(cfg) };
}

// La portada solo necesita los horarios y el canal, sin cotizar la carta ni consultar pagos.
export async function orderChannels() {
  if (isPublicCatalog() || isVisualPreview()) {
    const { settings, commercial } = await storefrontMenu();
    return { settings, rappi: (commercial ?? storefrontChannels([])).platforms.find(p => p.id === "rappi") };
  }
  const catalog = await catalogDb();
  const [settings, channels] = await Promise.all([
    readSettings(catalog),
    catalog.query<{ id: string; presentation: object }>(
      "select id, presentation from sales_channels where id='rappi'",
    ),
  ]);
  return {
    settings: {
      open: settings.open, delivery: settings.delivery, pickup: settings.pickup,
      directEnabled: settings.directEnabled ?? simulator(),
    },
    rappi: storefrontChannels(channels).platforms.find(p => p.id === "rappi"),
  };
}
