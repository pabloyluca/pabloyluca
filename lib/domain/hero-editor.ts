import { z } from "zod";
import type { DB } from "../db";
import { initialHero, initialHeroVersions, type HeroVersions } from "../hero";
import { requireState, settings, signal, txt } from "./common";

const integer = (min: number, max: number) => z.number().int().min(min).max(max);
const localFile = /^\/api\/files\/product-[a-f0-9-]{36}\.webp$/;
const storageFile = /^\/storage\/v1\/object\/public\/pl-products\/product-[a-f0-9-]{36}\.webp$/;
function allowedImage(value: string) {
  if (value === initialHero.image.url || localFile.test(value)) return true;
  try {
    const url = new URL(value);
    return url.origin === process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") &&
      storageFile.test(url.pathname) && !url.search && !url.hash;
  } catch { return false; }
}
function allowedLink(value: string) {
  if (!value) return true;
  if (/[\s\\\u0000-\u001f]/.test(value) || value.startsWith("//")) return false;
  if (value.startsWith("/") || value.startsWith("#")) return true;
  try { const u = new URL(value); return u.protocol === "https:" && !u.username && !u.password; }
  catch { return false; }
}
const image = z.object({
  url: z.string().max(1800).refine(allowedImage),
  width: integer(1, 10000), height: integer(1, 10000),
}).strict();
const content = z.object({
  enabled: z.boolean(), image, imageEnabled: z.boolean(),
  mobileImage: image.nullable(), mobileImageEnabled: z.boolean(),
  title: txt(140), titleEnabled: z.boolean(), subtitle: txt(240), subtitleEnabled: z.boolean(),
  font: z.enum(["allura", "serif", "sans"]),
  desktopSize: integer(16, 140), mobileSize: integer(10, 72),
  color: z.string().regex(/^#[\da-f]{6}$/i), x: integer(0, 100), y: integer(0, 100),
  underline: z.boolean(), ctaEnabled: z.boolean(), ctaText: txt(60),
  ctaHref: txt(1200).refine(allowedLink),
}).strict();
const version = z.number().int().nonnegative();
export const heroActions = ["hero.draft", "hero.publish", "hero.restore"];

export async function editHero(d: DB, action: string, payload: unknown, actor: string): Promise<{ ok: boolean; id?: never }> {
  const request = action === "hero.restore"
    ? { ...z.object({ revision: version }).strict().parse(payload), content: null }
    : z.object({ revision: version, content }).strict().parse(payload);
  const current = (await settings(d)).heroVersions ?? initialHeroVersions;
  requireState(current.revision === request.revision, "Otra sesión cambió la portada. Recarga el editor para ver la versión actual.");
  const next: HeroVersions = { ...current, revision: current.revision + 1 };
  if (request.content) {
    if (action === "hero.draft") next.draft = request.content;
    else {
      requireState(!request.content.ctaEnabled || (request.content.ctaText && request.content.ctaHref),
        "Completa el texto y el destino del botón antes de publicar.", 422);
      next.previous = current.published;
      next.published = request.content;
      next.draft = null;
    }
  } else {
    requireState(current.previous, "Aún no hay una publicación anterior.");
    next.published = current.previous;
    next.previous = current.published;
    next.draft = null;
  }
  const rows = await d.query("update store_settings set value=jsonb_set(value,'{heroVersions}',$1::text::jsonb) where singleton returning singleton", [JSON.stringify(next)]);
  requireState(rows.length === 1, "La base no permitió guardar la portada.", 403);
  await d.query("insert into audit_logs(actor,action,entity) values($1,'settings.save',$2)", [actor, action]);
  if (action === "hero.draft") await signal(d, "staff");
  else await signal(d, "staff", "public");
  return { ok: true };
}
