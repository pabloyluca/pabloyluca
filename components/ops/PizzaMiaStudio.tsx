"use client";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Camera, ChartNoAxesColumn, RotateCcw, Save } from "lucide-react";
import { miaNames, type MiaConfig, type MiaIngredient } from "@/lib/pizza-mia";
import type { AdminData } from "@/lib/contracts";
import type { MiaMetrics } from "@/lib/domain/mia-analytics";
import { money, type Mutate } from "./shared";
import "./mia-studio.css";

type Studio = NonNullable<AdminData["mia"]>;
type Props = { studio: Studio; mutate: Mutate };

function NumberField({ label, value, onEdit, min = 0, max = 1000, step = 0.01, currency = false }: {
  label: string; value: number; onEdit: (n: number) => void;
  min?: number; max?: number; step?: number; currency?: boolean;
}) {
  return <label className="ms-field">{label}
    <input required type="number" inputMode="decimal" min={min} max={max} step={step}
      defaultValue={currency ? value / 100 : value}
      onChange={e => {
        const n = e.currentTarget.valueAsNumber;
        if (Number.isFinite(n)) onEdit(currency ? Math.round(100 * n) : n);
      }} />
  </label>;
}

export function PizzaMiaStudio({ studio, mutate }: Props) {
  const [draft, setDraft] = useState<Studio | null>(null);
  const [approved, setApproved] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [report, setReport] = useState(false);
  const current = draft ?? studio, { config, revision } = current;
  const conflict = revision !== studio.revision;
  const patch = (edits: Partial<MiaConfig>) => {
    setMessage("");
    setApproved(false);
    setDraft({ ...current, config: { ...config, ...edits } });
  };
  const ingredient = (item: MiaIngredient, edits: Partial<MiaIngredient>) =>
    patch({ ingredients: config.ingredients.map(i => i.key === item.key ? { ...i, ...edits } : i) });

  function move(index: number, by: number) {
    const list = config.ingredients.slice();
    const [item] = list.splice(index, 1);
    list.splice(index + by, 0, item);
    patch({ ingredients: list });
  }
  function toggleConflict(first: string, second: string, checked: boolean) {
    patch({ ingredients: config.ingredients.map(i => {
      if (i.key !== first && i.key !== second) return i;
      const key = i.key === first ? second : first;
      const keys = new Set(i.incompatible);
      if (checked) keys.add(key);
      else keys.delete(key);
      return { ...i, incompatible: Array.from(keys) };
    }) });
  }
  async function submit(restore: boolean) {
    if (restore && !window.confirm("¿Desactivar PIZZA MIA y recuperar la portada anterior? Se conservarán los pedidos y los ajustes guardados.")) return;
    setError("");
    setMessage("");
    const saved = restore
      ? await mutate("mia.restore", { revision }, setError)
      : await mutate("mia.save", { config, revision, approved }, setError);
    if (saved) {
      setDraft(null);
      setApproved(false);
      setMessage(restore ? "Portada anterior restaurada." : "Cambios guardados.");
    }
  }
  function imagePicker(item?: MiaIngredient) {
    const name = item ? miaNames[item.key] : "la base";
    return <label className="ms-upload">
      <Camera size={16} /> Cambiar foto
      <input type="file" accept="image/png,image/webp" aria-label={"Cambiar foto de " + name}
        onChange={async e => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (!file) return;
          setUploading(true);
          setError("");
          try {
            const form = new FormData();
            form.append("file", file);
            form.append("kind", item ? "mia-piece" : "mia-base");
            const response = await fetch("/api/upload", { method: "POST", body: form });
            const result = await response.json();
            if (!response.ok || typeof result.url !== "string") throw Error(result.error || "No se pudo subir la foto.");
            if (item) ingredient(item, { asset: result.url });
            else patch({ baseImage: result.url });
          } catch (e) {
            setError(e instanceof Error ? e.message : "Revisa el archivo.");
          } finally { setUploading(false); }
        }} />
    </label>;
  }
  return <section className="mia-studio" aria-label="PIZZA MIA Studio">
    <div className="ms-head">
      <div>
        <small>Versión {studio.revision} · {studio.config.enabled ? "Activa" : "Desactivada"}</small>
        <h2>PIZZA MIA Studio</h2>
      </div>
      <button type="button" className="op-secondary" aria-pressed={report} onClick={() => setReport(!report)}>
        <ChartNoAxesColumn size={17} /> {report ? "Volver al editor" : "Resultados"}
      </button>
    </div>
    {report && <Report />}
    <form hidden={report} onSubmit={e => { e.preventDefault(); void submit(false); }}>
      <fieldset disabled={uploading} key={revision}>
        <div className="ms-top">
          <div className="ms-preview">
            <div>
              <span>Desde {money(config.basePrice)}</span>
              <h3>{config.title}</h3>
              <p>{config.subtitle}</p>
            </div>
            <img src={config.baseImage} alt="Base de la creación" />
            {imagePicker()}
          </div>
          <div className="op-panel ms-story">
            <label className="ms-field">Título
              <input required maxLength={32} value={config.title} onChange={e => patch({ title: e.target.value })} /></label>
            <label className="ms-field">Texto del botón
              <input required maxLength={36} value={config.cta} onChange={e => patch({ cta: e.target.value })} /></label>
            <label className="ms-field ms-wide">Subtítulo
              <input required maxLength={100} value={config.subtitle} onChange={e => patch({ subtitle: e.target.value })} /></label>
            {([["enabled","Experiencia activa"],["hero","Portada principal"],["halves","Mitad y mitad"],["names","Nombre personalizado"]] as const)
              .map(([key, label]) => <label key={key} className="ms-switch">
                <input type="checkbox" checked={config[key]} onChange={e => patch({ [key]: e.target.checked })} />
                {label}</label>)}
          </div>
        </div>
        <div className="op-panel ms-prices">
          <NumberField currency label="Base (MXN)" min={0.01} value={config.basePrice} onEdit={basePrice => patch({ basePrice })} />
          <NumberField label="Porciones por lado" min={1} max={8} step={1} value={config.maxToppings}
            onEdit={maxToppings => patch({ maxToppings })} />
          <NumberField label="Margen mínimo (%)" max={100} value={config.minMargin}
            onEdit={minMargin => patch({ minMargin })} />
          <div>
            <label className="ms-switch"><input type="checkbox" checked={config.allowUndercut}
              onChange={e => patch({ allowUndercut: e.target.checked })} />Permitir precios inferiores a las especialidades</label>
            <p>{config.allowUndercut ? "Se usará la suma de la base y los extras." : "Una combinación equivalente conserva como mínimo el precio del menú."}</p>
          </div>
          {config.minMargin > 0 && <p className="ms-wide">Si faltan costos de la receta, el margen mínimo puede impedir la venta.</p>}
        </div>
        <div className="ms-intro">
          <h3>Ingredientes y porciones</h3>
          <p>Importes en MXN. Define el precio de cada mitad por separado. Usa fotos cenitales con transparencia, PNG o WebP de hasta 4 MB.</p>
        </div>
        <div className="ms-items">
          {config.ingredients.map((item, index) => {
            const name = miaNames[item.key], swap = item.key === "vegan";
            return <section className="op-panel" key={item.key} aria-label={name}>
              <div className="ms-row">
                <img src={item.asset} alt="" width={48} height={48} />
                <label className="ms-switch"><input type="checkbox" checked={item.enabled}
                  onChange={e => ingredient(item, { enabled: e.target.checked })} />{name}</label>
                <button type="button" aria-label={"Subir " + name} className="op-icon" disabled={index === 0} onClick={() => move(index,-1)}><ArrowUp size={17} /></button>
                <button type="button" aria-label={"Bajar " + name} className="op-icon" disabled={index === config.ingredients.length - 1} onClick={() => move(index,1)}><ArrowDown size={17} /></button>
              </div>
              <div className="ms-values">
                <NumberField currency label={swap ? "Sustitución" : "Completa"} value={item.price} onEdit={price => ingredient(item, { price })} />
                {!swap && <NumberField currency label="Mitad" value={item.halfPrice} onEdit={halfPrice => ingredient(item, { halfPrice })} />}
                <NumberField label="Gramos" min={0.1} max={300} step={0.001} value={item.grams} onEdit={grams => ingredient(item, { grams })} />
              </div>
              {swap ? <p>Sustituye la mozzarella de toda la pizza.</p> :
                <label className="ms-switch"><input type="checkbox" checked={item.maxQuantity === 2}
                  onChange={e => ingredient(item, { maxQuantity: e.target.checked ? 2 : 1 })} />Permitir porción doble</label>}
              <div className="ms-options">
                <details>
                  <summary>Incompatibilidades</summary>
                  {config.ingredients.filter(i => i !== item).map(other => <label key={other.key} className="ms-switch">
                    <input type="checkbox" checked={other.incompatible.includes(item.key) || item.incompatible.includes(other.key)}
                      onChange={e => toggleConflict(item.key, other.key, e.target.checked)} />
                    {miaNames[other.key]}
                  </label>)}
                </details>
                {imagePicker(item)}
              </div>
            </section>;
          })}
        </div>
      </fieldset>
      <div className="ms-actions">
        {error && <strong role="alert">{error}</strong>}
        {message && <span role="status">{message}</span>}
        {conflict && <span role="alert">La versión cambió en otra sesión.
          <button type="button" className="op-secondary" onClick={() => { setDraft(null); setApproved(false); setError(""); }}>Cargar versión actual</button>
        </span>}
        {!studio.sandbox && config.enabled && <label className="ms-switch">
          <input required type="checkbox" checked={approved} onChange={e => setApproved(e.target.checked)} />
          Confirmo que el propietario aprobó los precios, las recetas y los servicios.
        </label>}
        <button type="button" className="op-secondary" disabled={conflict || uploading || !studio.config.enabled}
          onClick={() => void submit(true)}><RotateCcw size={16} /> Restaurar portada anterior</button>
        <button type="submit" className="op-primary" disabled={conflict || uploading || !draft}>
          <Save size={16} />{uploading ? "Subiendo foto…" : "Guardar cambios"}</button>
      </div>
    </form>
  </section>;
}

const ratio = (n: number, d: number) => d ? (100 * n / d).toFixed(1) + "%" : "—";

function Report() {
  const [data, setData] = useState<MiaMetrics>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/admin/pizza-mia", { cache: "no-store", signal: controller.signal })
      .then(r => { if (!r.ok) throw Error(); return r.json(); })
      .then(setData)
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);
  if (!data) return <p role="status">{failed ? "No se pudieron consultar los resultados." : "Consultando ventas…"}</p>;
  const s = data.sessions;
  return <div className="ms-report">
    <h3>Últimos 30 días · Pedidos web</h3>
    <div className="ms-metrics">
      {[
        ["Sesiones", s.views], ["Interacción", ratio(s.starts, s.views)],
        ["Al carrito", ratio(s.carts, s.views)], ["Al pago", ratio(s.checkouts, s.views)],
        ["Compra", ratio(s.purchases, s.views)], ["Abandono", ratio(s.abandoned, s.eligible)],
        ["Compartieron", s.shares],
      ].map(([label, value]) => <div key={label}><span>{label}</span><b>{value}</b></div>)}
    </div>
    <p>Las conversiones cuentan sesiones que vieron el configurador. El abandono mide inicios sin carrito ni compra después de 30 minutos sin actividad.</p>
    <div className="ms-items">
      {[true, false].map(custom => {
        const row = data.sales.find(s => s.custom === custom);
        return <div className="op-panel" key={String(custom)}>
          <h3>{custom ? "PIZZA MIA" : "Menú tradicional"}</h3>
          {!row ? <p>Aún no hay ventas.</p> : <>
            <div className="ms-row">Pedidos pagados<b>{row.orders}</b></div>
            <div className="ms-row">Ticket promedio<b>{money(row.tickets)}</b></div>
            <div className="ms-row">Pizzas<b>{row.units}</b></div>
            <div className="ms-row">Ventas netas<b>{money(row.revenue)}</b></div>
            {custom && <div className="ms-row">Por personalización<b>{money(row.extras)}</b></div>}
            <div className="ms-row">Margen bruto ponderado{row.partial ? " (parcial)" : ""}<b>{ratio(row.revenue - row.cost, row.revenue)}</b></div>
          </>}
        </div>;
      })}
      <div className="op-panel"><h3>Porciones más vendidas</h3>
        {data.favorites.length ? data.favorites.map(f => <div className="ms-row" key={f.key}>{miaNames[f.key]}<b>{f.portions}</b></div>)
          : <p>Aún no hay ingredientes vendidos.</p>}
      </div>
    </div>
    <p>El ticket incluye el pedido completo. Las ventas por tipo de pizza excluyen envío y reparten descuentos y reembolsos en proporción al precio. Un pedido mixto figura en ambos grupos. Los márgenes parciales son máximos con los costos conocidos, antes de comisiones.</p>
  </div>;
}
