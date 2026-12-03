import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

export function uberSource() {
  const mode = process.env.COMMERCE_MODE;
  if (mode !== "sandbox" && mode !== "online-sandbox") return null;
  if (
    process.env.UBER_EATS_SANDBOX_SOURCE === "fixture" &&
    mode === "sandbox" &&
    !process.env.VERCEL &&
    process.env.UBER_EATS_FIXTURE_DIR
  )
    return "fixture";
  return process.env.UBER_EATS_SANDBOX_SOURCE === "api" ? "api" : null;
}

const title = z.string().trim().min(1).max(120);
const modifier = z.object({
  id: title,
  title,
  quantity: z.number().int().min(0).max(50),
  selected_modifier_groups: z.array(z.unknown()).nullish(),
});
const group = z.object({
  id: title,
  selected_items: z.array(modifier).nullish(),
  removed_items: z.array(modifier).nullish(),
});
const amount = z.object({
  amount: z.number().int().nonnegative().max(100000000),
  currency_code: z.literal("MXN"),
});
export const uberOrder = z.object({
  id: z.uuid(),
  display_id: z.string().min(1).max(20),
  current_state: z.string(),
  type: z.enum(["PICK_UP", "DELIVERY_BY_UBER"]),
  store: z.object({ id: z.uuid() }),
  estimated_ready_for_pickup_at: z.iso.datetime({ offset: true }).nullish(),
  cart: z.object({
    items: z
      .array(
        z.object({
          id: title,
          title,
          quantity: z.number().int().min(1).max(50),
          special_instructions: z.string().trim().max(350).nullish(),
          selected_modifier_groups: z.array(group).nullish(),
          price: z.object({ total_price: amount }),
        }),
      )
      .min(1)
      .max(50),
  }),
});
export type UberOrder = z.infer<typeof uberOrder>;

let token: { value: string; until: number } | undefined;
async function api(path: string, body?: object) {
  if (uberSource() !== "api") throw Error("API de Uber sandbox inactiva");
  if (!token || token.until <= Date.now()) {
    const clientId = process.env.UBER_EATS_SANDBOX_CLIENT_ID,
      secret = process.env.UBER_EATS_SANDBOX_CLIENT_SECRET;
    if (!clientId || !secret) throw Error("Faltan credenciales del sandbox");
    const res = await fetch("https://sandbox-login.uber.com/oauth/v2/token", {
      method: "POST",
      redirect: "error",
      body: new URLSearchParams({
        grant_type: "client_credentials",
        scope: "eats.order",
        client_id: clientId,
        client_secret: secret,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) throw Error("OAuth de sandbox HTTP " + res.status);
    const result = z
      .object({
        access_token: z.string().min(1),
        expires_in: z.number().positive(),
      })
      .parse(await res.json());
    token = {
      value: result.access_token,
      until: Date.now() + (result.expires_in - 60) * 1000,
    };
  }
  const response = await fetch("https://test-api.uber.com" + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    headers: {
      authorization: "Bearer " + token.value,
      "content-type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(6500),
  });
  if (response.status === 401) token = undefined;
  if (!response.ok) throw Error("Uber sandbox HTTP " + response.status);
  return response;
}
export async function fetchUberOrder(id: string) {
  z.uuid().parse(id);
  if (uberSource() === "fixture")
    return JSON.parse(
      await readFile(
        join(process.env.UBER_EATS_FIXTURE_DIR!, id + ".json"),
        "utf8",
      ),
    ) as unknown;
  return (await api("/v2/eats/order/" + id)).json() as Promise<unknown>;
}
export async function acceptUber(id: string, readyAt: string) {
  if (uberSource() === "fixture") return;
  if (process.env.UBER_EATS_SANDBOX_ACCEPT !== "true")
    throw Error("Aceptación del sandbox pendiente de habilitar");
  await api("/v1/eats/orders/" + z.uuid().parse(id) + "/accept_pos_order", {
    pickup_time: Math.ceil(Date.parse(readyAt) / 1000),
  });
}

export async function markUberReady(id: string) {
  if (uberSource() === "fixture") return "simulado";
  if (process.env.UBER_EATS_SANDBOX_ACCEPT !== "true")
    throw Error("Escrituras de sandbox desactivadas.");
  const endpoint = "/v1/delivery/order/" + z.uuid().parse(id);
  const status = await (await api(endpoint)).json();
  if (status?.order?.preparation_status !== "READY_TO_HANDOFF")
    await api(endpoint + "/ready", {});
  return "confirmado por Uber sandbox";
}
