import "server-only";
import type { Menu } from "./contracts";
import published from "./published-menu.json";
import {
  paymentSettings,
  simulator,
  duringService,
} from "./integrations/mp-config";
import { db } from "./db";
import { getMenu } from "./domain";
import { isCatalogCMS, isPublicCatalog, isVisualPreview } from "./mode";

export async function storefrontMenu(): Promise<Menu> {
  if (isPublicCatalog() || isVisualPreview()) {
    return {
      ...published,
      settings: { ...published.settings, open: false },
    } as Menu;
  }
  const menu = await getMenu();
  if (isCatalogCMS())
    return { ...menu, settings: { ...menu.settings, open: false } };
  const cfg = await paymentSettings(await db());
  const simulated = simulator();
  const taking =
    (menu.settings.directEnabled ?? simulated) &&
    ((simulated && !cfg.opens) || (cfg.enabled && duringService(cfg)));
  return {
    ...menu,
    settings: {
      ...menu.settings,
      directEnabled: taking,
      open: menu.settings.open && taking,
    },
  };
}
