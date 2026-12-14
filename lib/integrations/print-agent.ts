import { createHash, timingSafeEqual } from "node:crypto";
import type { PizzaLabel } from "../domain/label-jobs";
import { marketplaceQr } from "../label-studio/order";
import { orderPdf } from "../label-studio/pdf";
import { z } from "zod";
import { catalogPosEnabled } from "@/lib/mode";
import { db } from "@/lib/db";
import { api, HttpError, json, rawBody } from "@/lib/http";
const request = z.discriminatedUnion("action", [
  z.object({ action: z.literal("health") }),
  z.object({ action: z.literal("claim"), labelStudio: z.literal(true).optional() }),
  z.object({ action: z.literal("status"), id: z.uuid() }),
  z.object({
    action: z.literal("report"),
    id: z.uuid(),
    state: z.enum(["submitted", "completed", "attention"]),
    cupsId: z.number().int().positive().nullable(),
    error: z.string().max(300).optional(),
  }),
]);
export function printHandler(liveWeb: boolean, afterClaim?: () => void) {
  return api(async (req) => {
    const active = liveWeb
      ? process.env.COMMERCE_MODE === "live" || catalogPosEnabled()
      : ["sandbox", "online-sandbox"].includes(process.env.COMMERCE_MODE || "");
    if (!active) throw new HttpError(404, "Agente inactivo.");
    const environment = liveWeb ? "PRODUCCION" : "SANDBOX";
    const secret = liveWeb
      ? process.env.WEB_PRINT_AGENT_TOKEN
      : process.env.PRINT_AGENT_TOKEN;
    if (!secret || secret.length < 32)
      throw new HttpError(503, "Agente sin configurar.");
    const hash = (v: string) => createHash("sha256").update(v).digest();
    if (
      !timingSafeEqual(
        hash("Bearer " + secret),
        hash(req.headers.get("authorization") || ""),
      )
    )
      throw new HttpError(401, "Acceso denegado.");
    const input = request.parse(
      JSON.parse((await rawBody(req)).toString("utf8")),
    );
    return (await db()).tx(async (d) => {
      if (liveWeb && catalogPosEnabled())
        await d.query("select set_config('pl.print_agent','production',true)");
      if (input.action === "health") {
        // Diagnóstico para el agente autenticado. No reclama ni renueva trabajos.
        const [queue] = await d.query(
          `select count(*) filter (where state='queued')::int queued,
             count(*) filter (where state='leased')::int leased,
             count(*) filter (where state='submitted')::int submitted,
             count(*) filter (where state='attention')::int attention
           from sandbox_label_jobs where payload->>'environment'=$1
             and state in ('queued','leased','submitted','attention')`, [environment]);
        return json({ environment, version: 2, queue,
          marketplaceQr: { uber: marketplaceQr("UBER EATS"), rappi: marketplaceQr("RAPPI"), didi: marketplaceQr("DIDI FOOD") } });
      }
      if (input.action === "claim") {
        const [job] = await d.query<{ id: string; payload: PizzaLabel | { channel: string; version?: never } }>(
          `update sandbox_label_jobs set state='leased',lease_until=now()+interval '2 minutes'
          where id=(select id from sandbox_label_jobs where payload->>'environment'=$1 and ($2 or (payload->>'channel' is distinct from 'LABEL STUDIO' and payload->>'version' is distinct from '2')) and available_at<=now() and
            (state='queued' or (state='leased' and lease_until<now())) order by created_at,box limit 1 for update skip locked)
          returning id,payload`,
          [environment, input.labelStudio === true],
        );
        if (job?.payload.channel !== "LABEL STUDIO") afterClaim?.();
        if (job?.payload.version === 2) {
          // Solo en el transporte: el agente existente acepta PDF mediante LABEL STUDIO.
          // La cola conserva el canal, la orden y las claves de reimpresión originales.
          const pdf = await orderPdf([job.payload]);
          const { channel: source, box, boxes, external } = job.payload;
          return json({ job: { id: job.id, payload: {
            environment, channel: "LABEL STUDIO", source, box, boxes, external, pdf: pdf.toString("base64"),
          } } });
        }
        return json({ job: job ?? null });
      }
      if (input.action === "status") {
        const [job] = await d.query(
          "select state from sandbox_label_jobs where id=$1 and payload->>'environment'=$2",
          [input.id, environment],
        );
        return json({ job: job ?? null });
      }
      const rows = await d.query(
        `update sandbox_label_jobs set state=$2,cups_id=coalesce(cups_id,$3),error=$4,lease_until=null
        where id=$1 and payload->>'environment'=$5 and state in ('leased','submitted',$2) and (cups_id is null or cups_id=$3)
        returning id`,
        [input.id, input.state, input.cupsId, input.error || null, environment],
      );
      if (!rows.length) throw new HttpError(409, "Estado incompatible.");
      return json({ ok: true });
    });
  });
}
