import { isSandbox, usesLocalData } from "../mode";
import { HttpError } from "../errors";
import type { DB } from "../db";

export interface PaymentSettings {
  enabled: boolean;
  debit: boolean;
  credit: boolean;
  opens: string | null;
  closes: string | null;
  weekdays: number[];
}
export function simulator() {
  return isSandbox() && usesLocalData() && !process.env.MP_ENVIRONMENT;
}
export function gateway() {
  if (simulator()) return "simulator";
  const env = process.env.MP_ENVIRONMENT;
  if (!["test", "production"].includes(env || ""))
    throw new HttpError(503, "Configura el entorno de Mercado Pago.");
  return env === "test" ? "test" : "production";
}
export function configuration(write = false) {
  const env = gateway();
  const prod = env === "production";
  const prefix = prod ? "MP_PROD_" : "MP_TEST_";
  const publicKey = process.env[prefix + "PUBLIC_KEY"],
    token = process.env[prefix + "ACCESS_TOKEN"];
  const collector = process.env[prefix + "COLLECTOR_ID"],
    secret = process.env[prefix + "WEBHOOK_SECRET"];
  const origin = process.env.APP_URL;
  if (
    env === "simulator" ||
    !token ||
    !secret ||
    !collector ||
    (process.env.MP_CHECKOUT_FLOW === "bricks" && !publicKey) ||
    !origin?.startsWith("https://") ||
    (prod &&
      (process.env.COMMERCE_MODE !== "live" ||
        process.env.VERCEL_ENV === "preview" ||
        process.env.VERCEL_ENV === "development" ||
        (write && process.env.ENABLE_REAL_PAYMENTS !== "true"))) ||
    (!prod && (!isSandbox() || !/^(TEST|APP_USR)-/.test(token))) ||
    (prod && (token.startsWith("TEST-") || publicKey?.startsWith("TEST-")))
  )
    throw new HttpError(
      503,
      "Verifica las credenciales y el entorno de Mercado Pago.",
    );
  return {
    publicKey: publicKey || "",
    token,
    collector,
    secret,
    prod,
    origin: new URL(origin).origin,
  };
}
export async function paymentSettings(d: DB) {
  return (
    await d.query<PaymentSettings>(
      "select enabled,credit,debit,opens,closes,weekdays from mp_settings where singleton",
    )
  )[0];
}
export function duringService(settings: PaymentSettings, now = new Date()) {
  if (!settings.opens || !settings.closes) return false;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Cancun",
    weekday: "short",
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(now);
  const part = (key: string) => parts.find((p) => p.type === key)?.value;
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
    part("weekday") || "",
  );
  const time = part("hour") + ":" + part("minute");
  if (settings.closes <= settings.opens && time < settings.closes)
    return settings.weekdays.includes((day + 6) % 7);
  return (
    settings.weekdays.includes(day) &&
    time >= settings.opens &&
    (settings.closes <= settings.opens || time < settings.closes)
  );
}
export async function checkTakingPayments(d: DB) {
  const cfg = await paymentSettings(d);
  if (simulator() && !cfg.opens) return cfg;
  if (!cfg.enabled || (!cfg.credit && !cfg.debit))
    throw new HttpError(409, "Mercado Pago está desactivado.");
  if (!duringService(cfg))
    throw new HttpError(409, "La cocina está fuera del horario de pedidos.");
  return cfg;
}
