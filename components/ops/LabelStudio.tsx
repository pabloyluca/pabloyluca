"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Copy, Plus, Trash2, X } from "lucide-react";
import { textBlock, type Block, type Design, type Template } from "@/lib/label-studio/model";
import { renderLabel } from "@/lib/label-studio/render";
import "@/styles/label-studio.css";

const endpoint = "/api/admin/etiquetas";
function blank(): Design { return { name: "", blocks: [] }; }
async function request(action?: object) {
  const response = await fetch(endpoint, action ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action) } : {cache: "no-store"});
  if (!response.ok) throw Error((await response.json()).error || "No se pudo completar la operación.");
  return response;
}
export default function LabelStudio({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [selected, setSelected] = useState<Template | null>(null);
  const [design, setDesign] = useState<Design>(blank);
  const [orders, setOrders] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const lock = useRef(false);
  const ids = useRef<{ create?: string; copy?: string; print?: string }>({});
  const preview = useMemo(() => renderLabel(design.blocks), [design.blocks]);
  const previewUrl = useMemo(() => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(preview.svg), [preview.svg]);

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    let active = true;
    request().then(r => r.json()).then((rows: Template[]) => {
      if (!active) return;
      setTemplates(rows);
      const first = rows.find(t => t.name === "Promoción 2x1 — Pedido #1") ?? rows[0];
      if (first) { setSelected(first); setDesign({ name: first.name, blocks: first.blocks }); }
    }).catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; modal.close(); };
  }, []);
  function pick(row?: Template) {
    setSelected(row ?? null);
    setDesign(row ? { name: row.name, blocks: row.blocks } : blank());
    setError(""); setNotice(""); ids.current = {};
  }
  function discard() {
    const dirty = design.name !== (selected?.name ?? "") || JSON.stringify(design.blocks) !== JSON.stringify(selected?.blocks ?? []);
    return !dirty || window.confirm("¿Descartar los cambios sin guardar?");
  }
  function edit(next: Design) {
    setDesign(next); setNotice(""); setError(""); ids.current = {};
  }
  function changeBlocks(blocks: Block[]) { edit({ ...design, blocks }); }
  function changeBlock(index: number, value: Block) {
    changeBlocks(design.blocks.map((block, i) => i === index ? value : block));
  }
  function move(index: number, offset: number) {
    const blocks = [...design.blocks];
    [blocks[index], blocks[index + offset]] = [blocks[index + offset], blocks[index]];
    changeBlocks(blocks);
  }
  async function act(action: "save" | "copy" | "delete" | "print" | "pdf") {
    if (lock.current || busy) return;
    if (action === "delete" && (!selected || !window.confirm(`¿Eliminar la plantilla «${selected.name}»?`))) return;
    lock.current = true; setBusy(true); setNotice(""); setError("");
    try {
      if (action === "print") {
        const id = ids.current.print ??= crypto.randomUUID();
        const result = await (await request({ action, id, blocks: design.blocks })).json();
        delete ids.current.print;
        setNotice(result.message);
      } else if (action === "pdf") {
        const blob = await (await request({ action, blocks: design.blocks })).blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url; a.download = (design.name.trim().replace(/[^\p{L}\p{N}_ -]/gu, "") || "Etiqueta") + ".pdf";
        a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
      } else if (action === "delete" && selected) {
        await request({ action, id: selected.id, revision: selected.revision });
        const rows = templates.filter(t => t.id !== selected.id);
        setTemplates(rows); pick(rows[0]); setNotice("Plantilla eliminada.");
      } else {
        const duplicate = action === "copy";
        const draft = duplicate ? { ...design, name: design.name.slice(0, 92).trimEnd() + " (copia)" } : design;
        const key = duplicate ? "copy" : "create";
        const input = selected && !duplicate
          ? { action: "update", id: selected.id, revision: selected.revision, design: draft }
          : { action: "create", id: ids.current[key] ??= crypto.randomUUID(), design: draft };
        const saved: Template = await (await request(input)).json();
        setTemplates(rows => rows.some(t => t.id === saved.id) ? rows.map(t => t.id === saved.id ? saved : t) : [...rows, saved]);
        pick(saved); setNotice(duplicate ? "Plantilla duplicada." : "Plantilla guardada.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Comprueba la conexión e inténtalo de nuevo.");
    } finally {
      lock.current = false; setBusy(false);
    }
  }
  function dismiss() { if (!lock.current && discard()) close(); }
  return <dialog ref={dialog} className="studio" aria-labelledby="studio-title" onCancel={e => { e.preventDefault(); dismiss(); }}>
    <header><div><h2 id="studio-title">Editor de etiquetas</h2><small>Beeprt BY-480BT · 4 × 6 pulgadas · 203 dpi</small></div>
      <button type="button" aria-label="Cerrar editor" onClick={dismiss}><X size={21}/></button></header>
    <div className="studio-actions studio-tabs">
      <button disabled={busy} aria-pressed={!orders} onClick={() => setOrders(false)}>Plantillas</button>
      <button disabled={busy} aria-pressed={orders} onClick={() => setOrders(true)}>Etiquetas de pedido</button>
    </div>
    {orders ? <OrderLabels/> : <>
    <fieldset disabled={busy} className="studio-work">
      <section className="studio-editor" aria-label="Diseño">
        <div className="studio-library">
          <label>Plantillas guardadas<select value={selected?.id ?? ""} onChange={e => {
            if (discard()) pick(templates.find(t => t.id === e.target.value));
          }}><option value="">Nueva etiqueta</option>{templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <button type="button" onClick={() => { if (discard()) pick(); }}><Plus size={16}/>Nueva etiqueta</button>
        </div>
        <label>Nombre interno de plantilla<input value={design.name} maxLength={100} onChange={e => edit({ ...design, name: e.target.value })}/></label>
        {design.blocks.map((block, i) => <section key={i} className="studio-block" aria-label={`Bloque ${i+1}`}>
          <div className="studio-block-head"><strong>{block.kind === "text" ? "Texto" : "Separador horizontal"}</strong><div>
            <button type="button" disabled={!i} aria-label={`Subir bloque ${i+1}`} onClick={() => move(i,-1)}><ArrowUp size={16}/></button>
            <button type="button" disabled={i===design.blocks.length-1} aria-label={`Bajar bloque ${i+1}`} onClick={() => move(i,1)}><ArrowDown size={16}/></button>
            <button type="button" aria-label={`Eliminar bloque ${i+1}`} onClick={() => changeBlocks(design.blocks.filter((_, n) => n!==i))}><Trash2 size={16}/></button>
          </div></div>
          {block.kind === "text" && <textarea aria-label={`Texto del bloque ${i+1}`} maxLength={1000} rows={2} value={block.text} onChange={e => changeBlock(i, {...block, text: e.target.value})}/>}
          <div className="studio-controls">{block.kind === "text" && <>
            <label>Tamaño (pt)<select value={block.size} onChange={e => changeBlock(i,{...block,size:Number(e.target.value)})}>
              {Array.from({length:33},(_, n) => n+8).map(n => <option key={n}>{n}</option>)}</select></label>
            <label>Alineación<select value={block.align} onChange={e => changeBlock(i,{...block,align:e.target.value as "left"|"center"})}>
              <option value="left">Izquierda</option><option value="center">Centro</option></select></label>
            <label className="studio-bold"><input type="checkbox" checked={block.bold} onChange={e => changeBlock(i,{...block,bold:e.target.checked})}/>Negritas</label>
          </>}
            <label>Espaciado (pt)<select value={block.spacing} onChange={e => changeBlock(i,{...block,spacing:Number(e.target.value)})}>
              {Array.from({length:37},(_, n) => <option key={n}>{n}</option>)}</select></label>
          </div>
        </section>)}
        <div className="studio-actions"><button disabled={design.blocks.length>=24} onClick={() => changeBlocks([...design.blocks,textBlock()])}>Agregar texto</button>
          <button disabled={design.blocks.length>=24} onClick={() => changeBlocks([...design.blocks,{kind:"rule",spacing:8}])}>Agregar separador</button></div>
        <div className="studio-actions"><button className="studio-primary" disabled={!design.name.trim()} onClick={() => act("save")}>Guardar</button>
          <button disabled={!selected || !design.name.trim()} onClick={() => act("copy")}><Copy size={15}/>Duplicar</button>
          <button disabled={!selected} onClick={() => act("delete")}>Eliminar plantilla</button></div>
      </section>
      <section className="studio-preview" aria-label="Vista previa">
        <h3>Vista previa</h3>
        <img alt="Vista previa de la etiqueta 4 × 6" src={previewUrl}/>
        {preview.issue && <p className="op-error" role="alert">{preview.issue}</p>}
        <div className="studio-actions"><button disabled={!!preview.issue} onClick={() => act("pdf")}>Descargar PDF</button>
          <button className="studio-primary" disabled={!!preview.issue} onClick={() => act("print")}>Imprimir</button></div>
      </section>
    </fieldset>
    {error && <p className="studio-feedback op-error" role="alert">{error}</p>}
    {notice && <p className="studio-feedback" role="status">{notice}</p>}
    </>}
  </dialog>;
}

function OrderLabels() {
  const [folio, setFolio] = useState("");
  const [order, setOrder] = useState<{id:string; pages:string[]}>();
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const retry = useRef(new Map<string, string>());
  async function run(action: "orderPreview" | "orderPdf" | "reprint") {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    const number = Number(folio);
    try {
      if (action === "orderPreview") {
        setOrder(undefined); setIndex(0);
        setOrder(await (await request({ action, number })).json());
      } else if (action === "orderPdf") {
        const blob = await (await request({ action, number })).blob();
        const a = document.createElement("a");
        const url = URL.createObjectURL(blob);
        a.href = url; a.download = `pedido-${number}.pdf`; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      } else if (order) {
        const requestId = retry.current.get(order.id) ?? crypto.randomUUID();
        retry.current.set(order.id, requestId);
        const response = await fetch("/api/ops", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "order.reprint", payload: { id: order.id, requestId } }) });
        if (!response.ok) throw Error((await response.json()).error || "No se pudo reimprimir.");
        retry.current.delete(order.id);
        setNotice("Reimpresión enviada a la cola Beeprt.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo consultar el pedido.");
    } finally { setBusy(false); }
  }
  return <fieldset disabled={busy} className="studio-work">
    <section className="studio-editor">
      <label>Folio interno<input type="number" min="1" value={folio} onChange={e => {
        setFolio(e.target.value); setOrder(undefined); setNotice(""); setError("");
      }}/></label>
      <div className="studio-actions">
        <button disabled={!Number.isSafeInteger(Number(folio)) || Number(folio)<1} onClick={() => run("orderPreview")}>Ver pedido</button>
        {order && <><button onClick={() => run("orderPdf")}>Descargar PDF</button>
          <button className="studio-primary" onClick={() => run("reprint")}>Reimprimir pedido ({order.pages.length})</button></>}
      </div>
      {error && <p className="op-error" role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
    {order && <section className="studio-preview" aria-label="Vista previa del pedido">
      <div className="studio-actions">
        <button disabled={!index} onClick={() => setIndex(index-1)}>Anterior</button>
        <strong>Pizza {index+1} de {order.pages.length}</strong>
        <button disabled={index+1===order.pages.length} onClick={() => setIndex(index+1)}>Siguiente</button>
      </div>
      <img alt={`Pizza ${index+1} del pedido ${folio}`} src={"data:image/png;base64,"+order.pages[index]}/>
    </section>}
  </fieldset>;
}
