"use client";
import { useEffect, useState, type FormEvent } from "react";
import type { SocialCard } from "@/lib/social-card";

export function SocialEditor({ initial }: { initial: SocialCard }) {
  const [current, setCurrent] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [restore, setRestore] = useState(initial.revision - 1);
  useEffect(() => {
    if (!file) { setPreview(""); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function publish(event: FormEvent<HTMLFormElement>, restoring: boolean) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice("");
    const data = new FormData();
    data.set("base", String(current.revision));
    if (restoring) data.set("restore", String(restore));
    else {
      for (const key of ["title", "description", "alt"] as const) data.set(key, draft[key]);
      if (file) data.set("file", file);
    }
    try {
      const res = await fetch("/api/admin/seo-social", { method: "POST", body: data });
      const result = await res.json();
      if (!res.ok) throw Error(result.error || "No se pudo publicar.");
      setCurrent(result); setDraft(result); setFile(null); setRestore(result.revision - 1);
      setNotice(restoring ? "Versión restaurada y publicada." : "Tarjeta publicada.");
    } catch (e) { setNotice(e instanceof Error ? e.message : "No se pudo publicar."); }
    finally { setBusy(false); }
  }
  return <>
    <div className="social-columns">
      <form onSubmit={event => void publish(event, false)}>
        <fieldset disabled={busy}>
          <label>Título<input required maxLength={120} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
          <label>Descripción<textarea required maxLength={320} rows={3} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} /></label>
          <label>Texto alternativo<input required maxLength={240} value={draft.alt} onChange={e => setDraft({ ...draft, alt: e.target.value })} /></label>
          <label>Imagen Open Graph<input key={current.revision} type="file" accept="image/jpeg,image/png" aria-describedby="social-format"
            onChange={e => setFile(e.target.files?.[0] || null)} /></label>
          <small id="social-format">JPEG o PNG de 1200 × 630 px, hasta 4 MB.</small>
          <button type="submit">Publicar tarjeta</button>
        </fieldset>
      </form>
      <section aria-label="Vista previa de la tarjeta">
        <h2>Vista previa</h2>
        <article className="social-preview">
          <img src={preview || draft.image} alt={draft.alt} width="1200" height="630" />
          <div><small>pabloyluca.com</small><strong>{draft.title}</strong><p>{draft.description}</p></div>
        </article>
      </section>
    </div>
    <form className="social-restore" onSubmit={event => void publish(event, true)}>
      <fieldset disabled={busy}>
        <label>Versión para restaurar<select value={restore} onChange={e => setRestore(Number(e.target.value))}>
          {Array.from({ length: Math.min(current.revision - 1, 29) + 1 }, (_, i) => current.revision - 1 - i)
            .filter(n => n > 0).map(n => <option key={n} value={n}>Publicación {n}</option>)}
          {current.revision > 0 && <option value={0}>Tarjeta de la pizza artesanal</option>}
          <option value={-1}>Tarjeta anterior a la actualización</option>
        </select></label>
        <button type="submit">Restaurar y publicar</button>
      </fieldset>
    </form>
    <p role="status" aria-live="polite">{notice}</p>
  </>;
}
