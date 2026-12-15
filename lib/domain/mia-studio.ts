import { z } from "zod";
import type { AdminData, Settings } from "../contracts";
import type { DB } from "../db";
import { isSandbox, usesLocalData } from "../mode";
import { requireState, settings, signal } from "./common";
import { defaultMiaConfig, miaConfigSchema } from "./pizza-mia";

export function studioState(s: Settings): AdminData["mia"] {
  if (process.env.PIZZA_MIA_ENABLED !== "true") return;
  return {
    revision: s.miaRevision ?? 0,
    sandbox: isSandbox(),
    config: s.mia ?? defaultMiaConfig(usesLocalData()),
  };
}

const revision = z.number().int().nonnegative();

export async function editStudio(d: DB, action: string, raw: unknown, actor: string): Promise<{ ok: boolean; id?: never }> {
  const current = studioState(await settings(d));
  requireState(current, "PIZZA MIA no está habilitada en este entorno.", 409);
  const request = action === "mia.restore"
    ? { ...z.object({ revision }).strict().parse(raw), approved: false,
      config: { ...current.config, enabled: false, hero: false } }
    : z.object({ revision, approved: z.boolean().optional(), config: miaConfigSchema }).strict().parse(raw);
  requireState(request.revision === current.revision, "Otra sesión actualizó Studio. Revisa la última versión antes de guardar.");
  requireState(!request.config.enabled || current.sandbox || request.approved === true,
    "Confirma los precios, las recetas y los servicios antes de publicar.", 422);
  const next = request.revision + 1;
  const rows = await d.query(
    "update store_settings set value=value || $1::text::jsonb where singleton returning singleton",
    [JSON.stringify({ mia: request.config, miaRevision: next })],
  );
  requireState(rows.length === 1, "No tienes permiso para editar PIZZA MIA.", 403);
  // El registro 'settings.save' conserva las políticas operativas del editor de portada.
  await d.query("insert into audit_logs(actor,action,entity) values($1,'settings.save',$2)",
    [actor, JSON.stringify({ action, revision: next, enabled: request.config.enabled, approved: !!request.approved,
      allowUndercut: request.config.allowUndercut })]);
  await signal(d, "staff", "public");
  return { ok: true };
}
