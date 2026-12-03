import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import type { Template } from "../lib/label-studio/model";

const endpoint = "/api/admin/etiquetas";
test("plantillas del POS, persistencia, PDF y trabajo Beeprt independiente", async ({page, request}, info) => {
  const login = await page.request.post("/api/auth/login", { form: {
    email: process.env.SANDBOX_OWNER_EMAIL!, password: process.env.SANDBOX_OWNER_PASSWORD!,
  }, maxRedirects: 0 });
  expect(login.headers().location).toContain("/admin");
  const templates = async (): Promise<Template[]> => (await page.request.get(endpoint)).json();
  const admin = async () => (await page.request.get("/api/admin")).json();
  const before = await admin();
  expect((await request.get(endpoint)).status()).toBe(401);
  await request.post("/api/auth/login", {form: {
    email:process.env.SANDBOX_KITCHEN_EMAIL!,password:process.env.SANDBOX_KITCHEN_PASSWORD!,
  },maxRedirects:0});
  expect((await request.get(endpoint)).status()).toBe(403);
  expect((await request.post(endpoint,{data:{action:"print",id:crypto.randomUUID(),blocks:[]}})).status()).toBe(403);
  const seeds = await templates();
  expect(seeds.map(t=>t.name)).toEqual(expect.arrayContaining(["Promoción 2x1 — Pedido #1","Instrucciones de recalentado","Agradecimiento al cliente","Etiqueta promocional en blanco"]));
  for (const seed of seeds) {
    const pdf = await page.request.post(endpoint,{data:{action:"pdf",blocks:seed.blocks}});
    expect(pdf.status()).toBe(200);
    if (seed.name === "Promoción 2x1 — Pedido #1")
      await writeFile(info.outputPath("promocion-2x1.pdf"), await pdf.body());
  }
  await page.goto("/admin");
  await page.getByRole("link",{name:"POS · Venta directa"}).click();
  const open = () => page.getByRole("button",{name:"Editor de etiquetas"}).click();
  await open();
  const modal = page.getByRole("dialog");
  await expect(modal.getByLabel("Nombre interno de plantilla")).toHaveValue("Promoción 2x1 — Pedido #1");
  await modal.screenshot({path:info.outputPath("editor.png")});
  await modal.getByRole("button",{name:"Nueva etiqueta"}).click();
  await modal.getByLabel("Nombre interno de plantilla").fill("Etiqueta de QA");
  await modal.getByRole("button",{name:"Agregar texto"}).click();
  const content = modal.getByLabel("Texto del bloque 1");
  await content.fill("¡Gracias, Cancún!");
  await modal.getByLabel("Tamaño (pt)").selectOption("25");
  await modal.getByLabel("Alineación").selectOption("center");
  await modal.getByLabel("Negritas").check();
  await modal.getByLabel("Espaciado (pt)").selectOption("12");
  await modal.getByRole("button",{name:"Agregar separador"}).click();
  await modal.getByLabel("Subir bloque 2").click();
  await modal.getByRole("button",{name:"Guardar",exact:true}).click();
  await expect(modal.getByRole("status")).toHaveText("Plantilla guardada.");
  const saved = (await templates()).find(t=>t.name==="Etiqueta de QA")!;
  expect(saved.blocks).toMatchObject([{kind:"rule"},{text:"¡Gracias, Cancún!",bold:true,size:25,align:"center",spacing:12}]);
  await page.reload(); await open();
  await modal.getByLabel("Plantillas guardadas").selectOption(saved.id);
  await modal.getByLabel("Texto del bloque 2").fill("Hecha para ti.");
  await modal.getByRole("button",{name:"Guardar",exact:true}).click();
  await expect(modal.getByRole("status")).toHaveText("Plantilla guardada.");
  const edited = (await templates()).find(t=>t.id===saved.id)!;
  expect(edited.revision).toBe(saved.revision+1);
  expect(edited.created_at).toBe(saved.created_at);
  expect(edited.updated_at).not.toBe(saved.updated_at);
  expect((await page.request.post(endpoint,{data:{action:"delete",id:saved.id,revision:saved.revision}})).status()).toBe(409);
  await modal.getByRole("button",{name:"Duplicar"}).click();
  await expect(modal.getByLabel("Nombre interno de plantilla")).toHaveValue("Etiqueta de QA (copia)");
  await modal.getByLabel("Texto del bloque 2").fill("Texto muy largo ".repeat(60));
  await expect(modal.getByRole("alert")).toContainText("excede");
  await expect(modal.getByRole("button",{name:"Imprimir"})).toBeDisabled();
  await expect(modal.getByRole("button",{name:"Descargar PDF"})).toBeDisabled();
  const long = {...edited.blocks[1],text:"Texto muy largo ".repeat(60)};
  expect((await page.request.post(endpoint,{data:{action:"print",id:crypto.randomUUID(),blocks:[long]}})).status()).toBe(422);
  await modal.getByLabel("Texto del bloque 2").fill("Hecha para ti.");
  const download = page.waitForEvent("download");
  await modal.getByRole("button",{name:"Descargar PDF"}).click();
  const path = info.outputPath("etiqueta.pdf");
  await (await download).saveAs(path);
  const bytes = await readFile(path);
  const doc = await PDFDocument.load(bytes);
  expect(doc.getPageCount()).toBe(1);
  expect(doc.getPage(0).getSize()).toEqual({width:288,height:432});
  const result = page.waitForResponse(r=>r.url().endsWith(endpoint) && r.request().postDataJSON()?.action==="print");
  await modal.getByRole("button",{name:"Imprimir"}).click();
  const job = await (await result).json();
  await expect(modal.getByRole("status")).toContainText("cola Beeprt");
  const agent = (data:object) => request.post("/api/sandbox/print-agent",{headers:{authorization:"Bearer "+process.env.PL_QA_STUDIO_TOKEN},data});
  expect((await page.request.post(endpoint,{data:{action:"print",id:job.id,blocks:edited.blocks}})).status()).toBe(200);
  // Un agente antiguo sigue reclamando exclusivamente etiquetas operativas.
  expect((await (await agent({action:"claim"})).json()).job).toBeNull();
  if (process.env.PL_STUDIO_VIRTUAL_CUPS === "1") {
    execFileSync("python3",["tests/label-studio-agent.py", job.id, path], {timeout:45000});
  } else {
    const claimed = (await (await agent({action:"claim",labelStudio:true})).json()).job;
    expect(claimed.id).toBe(job.id);
    expect(Buffer.from(claimed.payload.pdf,"base64").equals(bytes)).toBe(true);
    expect((await agent({action:"report",id:job.id,state:"completed",cupsId:1})).ok()).toBe(true);
  }
  expect((await (await agent({action:"status",id:job.id})).json()).job.state).toBe("completed");
  expect((await (await agent({action:"claim",labelStudio:true})).json()).job).toBeNull();
  page.once("dialog",d=>d.dismiss());
  await modal.getByRole("button",{name:"Eliminar plantilla"}).click();
  await expect(modal.getByLabel("Nombre interno de plantilla")).toHaveValue("Etiqueta de QA (copia)");
  page.once("dialog",d=>d.accept());
  await modal.getByRole("button",{name:"Eliminar plantilla"}).click();
  await expect(modal.getByRole("status")).toHaveText("Plantilla eliminada.");
  expect((await templates()).some(t=>t.name==="Etiqueta de QA (copia)")).toBe(false);
  await page.setViewportSize({width:390,height:844});
  expect(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  const after = await admin();
  for (const key of ["orders","sales","movements","ingredients","dough"]) expect(after[key]).toEqual(before[key]);
});
