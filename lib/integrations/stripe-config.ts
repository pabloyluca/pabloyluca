import "server-only";
import Stripe from "stripe";
import { isCatalogCMS, isSandbox } from "../mode";
import { gateway, webCheckoutFlow } from "./mp-config";
import { HttpError } from "../errors";
import type { CheckoutFlags } from "../checkout-types";
import type { StripeMethod } from "../domain/express";
import type { Staff } from "../auth";

export const wallets = ["apple_pay", "google_pay", "link"] as const;

// El alcance del piloto pertenece al servidor. Nunca se obtiene del navegador.
export function stripeRelease() {
  const setting = process.env.ENABLE_STRIPE_LIVE;
  if (setting?.startsWith("pilot:")) {
    const match = /^pilot:([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}):(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)$/.exec(setting);
    if (match && Date.parse(match[2]) > Date.now() &&
        new Date(match[2]).toISOString() === match[2].replace("Z", ".000Z"))
      return { mode: "pilot" as const, staffId: match[1], until: match[2] };
    return { mode: "off" as const };
  }
  return isSandbox() || setting === "true" ? { mode: "public" as const } : { mode: "off" as const };
}

export async function stripeAccess(session: () => Promise<Staff | null>, method?: StripeMethod) {
  const release = stripeRelease();
  if (release.mode !== "pilot") return release.mode === "public";
  if (method && method !== "apple_pay") return false;
  try {
    const user = await session();
    return user?.id === release.staffId && (user.role === "ADMIN" || user.role === "OWNER") &&
      Date.parse(release.until) > Date.now();
  } catch { return false; }
}

export function stripeConfig(write = false) {
  const live = !isSandbox();
  const key = live ? "LIVE" : "TEST";
  const read = (name: string) => process.env["STRIPE_" + key + "_" + name]?.trim() || "";
  const publicKey = read("PUBLIC_KEY"), secret = read("SECRET_KEY"),
    signing = read("WEBHOOK_SECRET"), account = read("ACCOUNT_ID");
  const origin = isCatalogCMS() ? "https://www.pabloyluca.com" : process.env.APP_URL;
  const url = origin && URL.canParse(origin) ? new URL(origin) : null;
  if (!url || url.protocol !== "https:" || !/^acct_[a-zA-Z0-9]+$/.test(account) ||
      !publicKey.startsWith(live ? "pk_live_" : "pk_test_") ||
      !(live ? /^(sk|rk)_live_/ : /^(sk|rk)_test_/).test(secret) ||
      !signing.startsWith("whsec_") ||
      live !== (gateway() === "production") ||
      (!live && process.env.VERCEL_ENV === "production") ||
      (write && (webCheckoutFlow() !== "bricks" || stripeRelease().mode === "off")) ||
      (live && (process.env.VERCEL_ENV !== "production" ||
        !["https://www.pabloyluca.com","https://pabloyluca.com"].includes(url.origin) ||
        (write && process.env.ENABLE_REAL_PAYMENTS !== "true"))))
    throw new HttpError(503, "Pago express no disponible en este entorno.");
  return { publicKey, secret, signing, account, live, origin: url.origin, domain: url.hostname };
}
export type StripeConfig = ReturnType<typeof stripeConfig>;
export function clientFor(cfg: StripeConfig) {
  return new Stripe(cfg.secret, { timeout: 6000, maxNetworkRetries: 1 });
}
type Capabilities = { connected: boolean; verified: boolean; methods: StripeMethod[] };
let cached: { cfg: StripeConfig; until: number; result: Promise<Capabilities> } | undefined;
export async function checkAccount(cfg: StripeConfig, client = clientFor(cfg)): Promise<Capabilities> {
  const [account, domains] = await Promise.all([
    client.accounts.retrieveCurrent({}, { timeout: 2500, maxNetworkRetries: 0 }),
    client.paymentMethodDomains.list({ domain_name: cfg.domain, limit: 5 }, { timeout: 2500, maxNetworkRetries: 0 }),
  ]);
  const connected = account.id === cfg.account && account.country === "MX" &&
    account.default_currency === "mxn" && account.charges_enabled && account.payouts_enabled &&
    account.capabilities?.card_payments === "active";
  const domain = domains.data.find(d => d.domain_name === cfg.domain && d.enabled && d.livemode === cfg.live);
  return { connected, verified: Boolean(domain),
    methods: connected && domain ? wallets.filter(m => domain[m]?.status === "active") : [] };
}
export async function capabilities(cfg: StripeConfig) {
  if (!cached || cached.until <= Date.now() || cached.cfg.secret !== cfg.secret ||
      cached.cfg.account !== cfg.account || cached.cfg.domain !== cfg.domain) {
    cached = { cfg, until: Date.now() + 60000, result: checkAccount(cfg) };
  }
  return cached.result;
}
export async function publicMethods(flags: CheckoutFlags, origin: string, session: () => Promise<Staff | null> = async () => null) {
  const off = { brick: flags.brick, stripe: null };
  if (!flags.express || !wallets.some(k => flags[k]) || !await stripeAccess(session)) return off;
  try {
    const cfg = stripeConfig(true);
    if (origin !== cfg.origin) return off;
    const { methods } = await capabilities(cfg);
    const release = stripeRelease();
    const enabled = (name: StripeMethod) => flags[name] && methods.includes(name) &&
      (release.mode === "public" || (release.mode === "pilot" && name === "apple_pay"));
    if (!wallets.some(enabled)) return off;
    return { brick: flags.brick, stripe: { publicKey: cfg.publicKey,
      apple_pay: enabled("apple_pay"), google_pay: enabled("google_pay"), link: enabled("link") } };
  } catch { return off; }
}
