import { cookies } from "next/headers";
import { z } from "zod";
import { api, body, budget, json, sameOrigin, HttpError } from "@/lib/http";
import {
  customer,
  enabled,
  marker,
  cookieOptions,
  signOutCustomer,
} from "@/lib/customer-auth";
import { profile, preferences, receipt, reorder } from "@/lib/domain/customer";

export const GET = api(async (req) => {
  const user = await customer();
  const returning =
    req.headers.get("sec-gpc") !== "1" && (await cookies()).has(marker);
  return json({
    enabled: enabled(),
    returning,
    profile: user ? await profile(user) : null,
  });
});
const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), data: preferences }).strict(),
  z.object({ action: z.literal("reorder"), id: z.uuid() }).strict(),
  z
    .object({
      action: z.literal("remember"),
      token: z.string().regex(/^[\w-]{43}$/),
      key: z.uuid(),
    })
    .strict(),
  z.object({ action: z.enum(["forget", "logout"]) }).strict(),
]);
export const POST = api(async (req) => {
  sameOrigin(req);
  await budget(req, "customer", 90, 600);
  const input = action.parse(await body(req));
  const jar = await cookies();
  if (input.action === "logout") {
    await signOutCustomer();
    return json({ ok: true });
  }
  if (input.action === "forget") {
    jar.delete(marker);
    return json({ ok: true });
  }
  if (input.action === "remember") {
    if (req.headers.get("sec-gpc") === "1")
      throw new HttpError(403, "Tu navegador limita el reconocimiento.");
    jar.set(marker, await receipt(input.token, input.key), {
      ...cookieOptions(),
      maxAge: 180 * 86400,
    });
    return json({ ok: true });
  }
  const user = await customer();
  if (!user) throw new HttpError(401, "Vuelve a entrar con Google.");
  if (input.action === "save") return json(await profile(user, input.data));
  if (input.action === "reorder") return json(await reorder(user, input.id));
  throw new HttpError(400, "Acción inválida.");
});
