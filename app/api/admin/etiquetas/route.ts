import { createHash } from "node:crypto";
import { z } from "zod";
import { db, type DB } from "@/lib/db";
import { api, body, HttpError, json, managers, sameOrigin, staff } from "@/lib/http";
import { catalogPosEnabled, isCatalogCMS } from "@/lib/mode";
import { blocksSchema, designSchema, type Template } from "@/lib/label-studio/model";
import type { PizzaLabel } from "@/lib/domain/label-jobs";
import { labelPdf, orderPdf, pizzaPng } from "@/lib/label-studio/pdf";

const identity = { id: z.uuid(), revision: z.number().int().positive() };
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("orderPreview"), number: z.number().int().positive() }),
  z.object({ action: z.literal("orderPdf"), number: z.number().int().positive() }),
  z.object({ action: z.literal("create"), id: z.uuid(), design: designSchema }),
  z.object({ action: z.literal("update"), ...identity, design: designSchema }),
  z.object({ action: z.literal("delete"), ...identity }),
  z.object({ action: z.literal("pdf"), blocks: blocksSchema }),
  z.object({ action: z.literal("print"), id: z.uuid(), blocks: blocksSchema }),
]);

async function manager() {
  const user = await staff(managers);
  if (isCatalogCMS() && !catalogPosEnabled()) throw new HttpError(409, "El POS está desactivado.");
  return user.id;
}
async function transaction<T>(actor: string, run: (d: DB) => Promise<T>) {
  return (await db()).tx(async d => {
    await d.query("select set_config('pl.staff_id',$1,true)", [actor]);
    return run(d);
  });
}

export const GET = api(async () => {
  const actor = await manager();
  return json(await transaction(actor, d => d.query<Template>("select * from label_templates order by created_at,id")));
});

export const POST = api(async req => {
  sameOrigin(req);
  const actor = await manager();
  const input = actionSchema.parse(await body(req));
  if (input.action === "orderPreview" || input.action === "orderPdf") {
    const environment = catalogPosEnabled() || process.env.COMMERCE_MODE === "live" ? "PRODUCCION" : "SANDBOX";
    const rows = await transaction(actor, d => d.query<{ id: string; payload: PizzaLabel }>(
      `select o.id,j.payload from orders o join sandbox_label_jobs j on o.id=j.order_id
       where o.number=$1 and j.original and j.payload->>'version'='2' and j.payload->>'environment'=$2
       and o.status<>'cancelled' and j.state<>'cancelled' order by j.box`, [input.number, environment]));
    if (!rows.length) throw new HttpError(404, "No hay etiquetas V2 disponibles para ese folio.");
    const labels = rows.map(row => row.payload);
    if (input.action === "orderPreview") {
      const pages = [];
      for (const label of labels) pages.push((await pizzaPng(label)).toString("base64"));
      return json({ id: rows[0].id, pages });
    }
    return new Response(new Uint8Array(await orderPdf(labels)), { headers: {
      "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="pedido-${input.number}.pdf"`,
      "Cache-Control": "private, no-store",
    } });
  }
  if (input.action === "pdf" || input.action === "print") {
    const pdf = await labelPdf(input.blocks);
    if (input.action === "pdf") {
      return new Response(new Uint8Array(pdf), { headers: {
        "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="etiqueta-4x6.pdf"',
        "Cache-Control": "private, no-store",
      } });
    }
    const environment = catalogPosEnabled() || process.env.COMMERCE_MODE === "live" ? "PRODUCCION" : "SANDBOX";
    const digest = createHash("sha256").update(JSON.stringify(input.blocks)).digest("hex");
    const payload = { channel: "LABEL STUDIO", environment, digest, pdf: pdf.toString("base64") };
    return transaction(actor, async d => {
      const inserted = await d.query("insert into sandbox_label_jobs(id,batch,original,box,payload) values($1,$1,false,1,$2::text::jsonb) on conflict(id) do nothing returning id",
        [input.id, JSON.stringify(payload)]);
      if (!inserted.length) {
        const existing = await d.query("select id from sandbox_label_jobs where id=$1 and order_id is null and payload->>'digest'=$2 and payload->>'environment'=$3", [input.id,digest,environment]);
        if (!existing.length) throw new HttpError(409, "La solicitud ya corresponde a otra etiqueta.");
      }
      return json({ id: input.id, message: "Etiqueta enviada a la cola Beeprt." });
    });
  }
  return transaction(actor, async d => {
    if (input.action === "create") {
      const args = [input.id, input.design.name, JSON.stringify(input.design.blocks)];
      const [row] = await d.query<Template>("insert into label_templates(id,name,blocks) values($1,$2,$3::text::jsonb) on conflict(id) do nothing returning *", args);
      if (row) return json(row, 201);
      const [existing] = await d.query<Template>("select * from label_templates where id=$1 and name=$2 and blocks=$3::text::jsonb", args);
      if (existing) return json(existing);
    } else {
      const rows = input.action === "delete"
        ? await d.query("delete from label_templates where id=$1 and revision=$2 returning id", [input.id, input.revision])
        : await d.query<Template>("update label_templates set name=$3,blocks=$4::text::jsonb,revision=revision+1,updated_at=now() where id=$1 and revision=$2 returning *",
          [input.id, input.revision, input.design.name, JSON.stringify(input.design.blocks)]);
      if (rows.length) return json(rows[0]);
    }
    throw new HttpError(409, "Otra sesión cambió la plantilla. Vuelve a abrir el editor para cargar la versión actual.");
  });
});
