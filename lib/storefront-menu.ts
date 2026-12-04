import "server-only";
import type { Menu } from "./contracts";
import published from "./published-menu.json";
import {
  paymentSettings,
  simulator,
  duringService, configuration, scheduleMessage, webCheckoutFlow,
} from "./integrations/mp-config";
import { webDb as db } from "./db";
import { getMenu } from "./domain";
import { isPublicCatalog, isVisualPreview } from "./mode";

export async function storefrontMenu(): Promise<Menu> {
  if (isPublicCatalog() || isVisualPreview()) {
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
