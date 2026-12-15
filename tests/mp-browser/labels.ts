import { expect, test, type APIRequestContext } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { writeFileSync } from "node:fs";

// La cola y el renderizador son reales en el sandbox local. Sólo se simulan
// el consumidor de la cola y los acuses de CUPS. No se envía nada a impresoras.
export function sandboxLabels(request: APIRequestContext) {
  const agent = async (action: string, extra: object = {}) => {
    const response = await request.post("/api/sandbox/print-agent", {
      headers: { authorization: "Bearer " + process.env.PL_QA_PRINT_TOKEN },
      data: { action, ...extra },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const claim = async () => (await agent("claim", { labelStudio: true })).job;
  const verify = async (boxes: number) => {
    const health = await agent("health");
    expect(health).toMatchObject({ environment: "SANDBOX", version: 2,
      queue: { queued: boxes, leased: 0, submitted: 0, attention: 0 } });
    // El agente antiguo no puede apropiarse por accidente de un PDF v2.
    expect((await agent("claim")).job).toBeNull();
    for (let box = 1; box <= boxes; box++) {
      const job = await claim();
      expect(job).not.toBeNull();
      expect(job.payload).toMatchObject({
        channel: "LABEL STUDIO", source: "PEDIDO DIRECTO / WEB", environment: "SANDBOX",
        box, boxes, pdf: expect.stringMatching(/^JVBER/),
      });
      const bytes = Buffer.from(job.payload.pdf, "base64");
      const pdf = await PDFDocument.load(bytes);
      expect(pdf.getPageCount()).toBe(1);
      expect(pdf.getPage(0).getSize()).toEqual({ width: 288, height: 432 });
      writeFileSync(test.info().outputPath("etiqueta-" + box + ".pdf"), bytes);
      const id = job.id;
      expect((await agent("status", { id })).job.state).toBe("leased");
      for (const state of ["submitted", "completed", "completed"]) {
        expect(await agent("report", { id, state, cupsId: box })).toMatchObject({ ok: true });
        expect((await agent("status", { id })).job.state).toBe(state);
      }
    }
    expect(await claim()).toBeNull();
    expect((await agent("health")).queue).toEqual({ queued: 0, leased: 0, submitted: 0, attention: 0 });
  };
  return { claim, verify };
}
