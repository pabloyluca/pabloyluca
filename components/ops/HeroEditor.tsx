"use client";
import { useState, type ChangeEvent, type ReactNode } from "react";
import { CampaignHero } from "@/components/hero/CampaignHero";
import { initialHeroVersions, type HeroContent, type HeroVersions } from "@/lib/hero";
import { Field, type Mutate } from "./shared";
import "./hero-editor.css";

const tabs = ["Mensaje", "Imágenes", "Diseño", "Botón"] as const;
type Tab = typeof tabs[number];
function Toggle({ children, value, set }: { children: ReactNode; value: boolean; set: (v:boolean) => void }) {
  return <label className="hero-toggle"><input type="checkbox" checked={value} onChange={e => set(e.target.checked)} />{children}</label>;
}

export function HeroEditor({ versions = initialHeroVersions, mutate }: { versions?: HeroVersions; mutate: Mutate }) {
  const [value, setValue] = useState(versions.draft ?? versions.published);
  const [revision, setRevision] = useState(versions.revision);
  const [tab, setTab] = useState<Tab>("Mensaje");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  function change<K extends keyof HeroContent>(key: K, field: HeroContent[K]) {
    setValue(old => ({ ...old, [key]: field }));
    setMessage(""); setError("");
  }
  async function save(action: "draft" | "publish" | "restore") {
    setBusy(true); setError(""); setMessage("");
    const payload = action === "restore" ? { revision } : { revision, content: value };
    try {
      if (await mutate("hero." + action, payload, setError)) {
        if (action === "restore" && versions.previous) setValue(versions.previous);
        setRevision(revision + 1);
        setMessage({ draft: "Borrador guardado.", publish: "Portada publicada.", restore: "Versión anterior restaurada." }[action]);
      }
    } finally { setBusy(false); }
  }
  async function upload(event: ChangeEvent<HTMLInputElement>, key: "image" | "mobileImage") {
    const file = event.target.files?.[0]; event.target.value = "";
    if (!file) return;
    setError(""); setMessage("");
    if (file.size > 4194304) { setError("La imagen supera los 4 MB."); return; }
    setBusy(true);
    try {
      const form = new FormData();
      form.set("kind", "hero"); form.set("file", file);
      const res = await fetch("/api/upload", { method: "POST", body: form });
      const image = await res.json();
      if (!res.ok) throw Error(image.error || "No se pudo subir la imagen.");
      change(key, image);
      setMessage("Imagen lista en la vista previa.");
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo subir la imagen."); }
    finally { setBusy(false); }
  }
  const range = (key: "x" | "y" | "desktopSize" | "mobileSize", label: string, min: number, max: number, unit: string) =>
    <label className="hero-range"><span>{label} <output>{value[key]} {unit}</output></span>
      <input type="range" min={min} max={max} value={value[key]} aria-label={label} onChange={e => change(key, Number(e.target.value))} /></label>;
  return <section className="op-panel hero-editor" aria-label="Editor de portada">
    <header className="hero-editor-heading"><h2>Hero de la portada</h2>
      <Toggle value={value.enabled} set={v => change("enabled", v)}>Mostrar hero</Toggle></header>
    <fieldset disabled={busy} className="hero-workbench">
      <div className="hero-controls">
        <div className="hero-tabs" role="group" aria-label="Opciones de portada">{tabs.map(t =>
          <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>)}</div>
        {tab === "Mensaje" && <>
          <Toggle value={value.titleEnabled} set={v => change("titleEnabled", v)}>Mostrar texto principal</Toggle>
          <Field label="Texto principal"><textarea aria-label="Texto principal" rows={2} maxLength={140} value={value.title} onChange={e => change("title", e.target.value)} /></Field>
          <Toggle value={value.subtitleEnabled} set={v => change("subtitleEnabled", v)}>Mostrar texto secundario</Toggle>
          <Field label="Texto secundario"><textarea aria-label="Texto secundario" rows={2} maxLength={240} value={value.subtitle} onChange={e => change("subtitle", e.target.value)} /></Field>
          <Toggle value={value.underline} set={v => change("underline", v)}>Mostrar subrayado italiano</Toggle>
        </>}
        {tab === "Imágenes" && <>
          <Toggle value={value.imageEnabled} set={v => change("imageEnabled", v)}>Mostrar fotografía</Toggle>
          <Field label="Imagen de escritorio"><input type="file" accept="image/png,image/jpeg,image/webp" onChange={e => void upload(e, "image")} /></Field>
          <Toggle value={value.mobileImageEnabled} set={v => change("mobileImageEnabled", v)}>Usar imagen móvil si está disponible</Toggle>
          <Field label="Imagen móvil"><input type="file" accept="image/png,image/jpeg,image/webp" onChange={e => void upload(e, "mobileImage")} /></Field>
          <small>JPG, PNG o WebP de hasta 4 MB. Sin imagen móvil se muestra la panorámica completa.</small>
          {value.mobileImage && <button type="button" onClick={() => change("mobileImage", null)}>Quitar imagen móvil</button>}
        </>}
        {tab === "Diseño" && <>
          <Field label="Tipografía"><select aria-label="Tipografía" value={value.font} onChange={e => change("font", e.target.value as HeroContent["font"])}>
            <option value="allura">Allura · Manuscrita</option><option value="serif">Georgia · Serif</option><option value="sans">Inter · Sans serif</option>
          </select></Field>
          <Field label="Color del texto"><input type="color" value={value.color} onChange={e => change("color", e.target.value)} /></Field>
          {range("desktopSize", "Tamaño en escritorio", 16, 140, "px")}
          {range("mobileSize", "Tamaño en móvil", 10, 72, "px")}
          {range("x", "Posición horizontal", 0, 100, "%")}{range("y", "Posición vertical", 0, 100, "%")}
        </>}
        {tab === "Botón" && <>
          <Toggle value={value.ctaEnabled} set={v => change("ctaEnabled", v)}>Mostrar botón</Toggle>
          <Field label="Texto del botón"><input maxLength={60} value={value.ctaText} onChange={e => change("ctaText", e.target.value)} /></Field>
          <Field label="Destino del botón"><input maxLength={1200} placeholder="#menu" value={value.ctaHref} onChange={e => change("ctaHref", e.target.value)} /></Field>
          <small>Usa una sección, una ruta de la tienda o un enlace HTTPS.</small>
        </>}
      </div>
      <div className="hero-previews">
        {(["desktop", "mobile"] as const).map(device => <figure key={device} className={"hero-frame " + device}>
          <figcaption>{device === "desktop" ? "Escritorio" : "Móvil"}</figcaption>
          {value.enabled ? <CampaignHero content={value} preview={device} /> : <div className="hero-off">Hero oculto</div>}
        </figure>)}
      </div>
    </fieldset>
    <footer className="hero-actions">
      <button type="button" disabled={busy} className="op-primary" onClick={() => void save("publish")}>Publicar portada</button>
      <button type="button" disabled={busy} onClick={() => void save("draft")}>Guardar borrador</button>
      <button type="button" disabled={busy || !versions.previous} onClick={() => void save("restore")}>Restaurar versión anterior</button>
    </footer>
    {revision !== versions.revision && !busy && <button type="button" onClick={() => {
      setValue(versions.draft ?? versions.published); setRevision(versions.revision); setError(""); setMessage("");
    }}>Cargar última versión del CMS</button>}
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
  </section>;
}
