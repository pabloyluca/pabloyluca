"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Pencil, Trash2 } from "lucide-react";
import { posMethods, type AdminData, type CartLine, type PosMethod } from "@/lib/contracts";
import { discountAmount } from "@/lib/price";
import { platformNames, rappiChannel, type PlatformId } from "@/lib/sales-channels";
import { posStockIssue } from "@/lib/stock-availability";
import { ProductCard } from "../store/ProductCard";
import { ProductEditor, Stepper } from "../store/ProductEditor";
import { linePrice, money } from "../store/utils";
import { orderNo } from "./shared";
import "@/styles/store.css";
import "@/styles/pos.css";

const LabelStudio = dynamic(() => import("./LabelStudio"));

type Charge = {
  requestId: string; items: CartLine[]; method: PosMethod | "platform_external"; name: string;
  expectedSubtotal: number; collected: number; percentBasisPoints?: number; confirmedFee?: number;
  external?: { platform: PlatformId; folio: string; gross: number; commission?: number };
};
const pesoValue = /^\d+(\.\d{1,2})?$/;
const pendingKey = "pablo-luca.pos.pending.v1";

export function Pos({ data, reload, canEditIncome }: { canEditIncome: boolean; data: AdminData; reload: () => Promise<boolean> }) {
  const [studio, setStudio] = useState(false);
  const [lines, setLines] = useState<CartLine[]>([]);
  const [name, setName] = useState("");
  const [method, setMethod] = useState<PosMethod>("cash");
  const [origin, setOrigin] = useState<"direct" | PlatformId>("direct");
  const [folio, setFolio] = useState("");
  const [gross, setGross] = useState("");
  const [commission, setCommission] = useState("");
  const [fee, setFee] = useState("");
  const [amount, setAmount] = useState<string | null>(null);
  const [adjustment, setAdjustment] = useState("final");
  const [editor, setEditor] = useState<{ line: CartLine; index?: number }>();
  const [pending, setPending] = useState<Charge | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [receipt, setReceipt] = useState("");
  const sending = useRef(false);
  const products = data.products.filter(p => !p.archived);
  function check(cart: CartLine[]) {
    if (cart.reduce((n, l) => n + l.quantity, 0) > 50) return "Se admiten hasta 50 pizzas por cuenta.";
    return posStockIssue(products, cart);
  }
  function selection(product: AdminData["products"][number], quantity: number) {
    const line: CartLine = { productId: product.id, quantity, removed: [], note: "" };
    const issue = check([...lines, line]);
    if (issue && product.canSwap) {
      const vegan = { ...line, cheese: "vegan" as const };
      if (!check([...lines, vegan])) return { line: vegan, issue: "" };
    }
    return { line, issue };
  }
  const cartIssue = lines.length && !pending ? check(lines) : "";
  const subtotal = pending?.expectedSubtotal ?? lines.reduce((sum, line) => sum + line.quantity * linePrice(data, line), 0);
  const displayedAmount = amount ?? (adjustment === "final" ? (subtotal / 100).toFixed(2) : "0");
  const inputCents = Math.round(Number(displayedAmount) * 100);
  const percent = adjustment === "percent";
  const validInput = pesoValue.test(displayedAmount) && inputCents <= (percent ? 10000 : 100000000);
  const reduction = percent && validInput ? discountAmount(subtotal, inputCents / 100) : inputCents;
  const collected = pending?.collected ?? (adjustment === "final" ? inputCents : subtotal - reduction);
  const feeCents = Math.round(Number(fee) * 100);
  const validAmount = validInput && collected >= 0 && collected <= 100000000;
  const validFee = !fee || (pesoValue.test(fee) && feeCents <= collected);
  const external = origin !== "direct";
  const grossCents = Math.round(Number(gross) * 100);
  const commissionCents = Math.round(Number(commission) * 100);
  const validGross = pesoValue.test(gross) && grossCents <= 100000000;
  const validCommission = !commission || (pesoValue.test(commission) && commissionCents <= grossCents);
  const validSale = external ? /^[a-z0-9][a-z0-9_-]{0,79}$/i.test(folio.trim()) && validGross && validCommission : validAmount && validFee;
  const editingProduct = products.find(p => p.id === editor?.line.productId);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(pendingKey);
      if (saved) {
        const sale: Charge = JSON.parse(saved);
        setPending(sale);
        setLines(sale.items);
        setAmount((sale.collected / 100).toFixed(2));
        setName(sale.name);
        if (sale.method !== "platform_external") setMethod(sale.method);
        if (sale.external) {
          setOrigin(sale.external.platform);
          setFolio(sale.external.folio);
          setGross((sale.external.gross / 100).toFixed(2));
          setCommission(sale.external.commission === undefined ? "" : (sale.external.commission / 100).toFixed(2));
        }
        setFee(sale.confirmedFee === undefined ? "" : (sale.confirmedFee / 100).toFixed(2));
        setIssue("Comprueba el cobro pendiente con el botón de reintento.");
      }
      setReady(true);
    } catch {
      setIssue("No se pudo recuperar la cuenta. Comprueba los pedidos antes de cobrar.");
    }
  }, []);

  function add(line: CartLine) {
    const problem = check([...lines, line]);
    if (problem) { setIssue(problem); return; }
    const index = lines.findIndex(l => l.productId === line.productId && l.cheese === line.cheese &&
      l.note === line.note && l.removed.length === line.removed.length && l.removed.every(r => line.removed.includes(r)));
    setLines(index < 0 ? [...lines, line] : lines.map((l, i) => i === index ? { ...l, quantity: l.quantity + line.quantity } : l));
    setReceipt("");
    setIssue("");
  }
  function select(id: string, quantity: number, customize: boolean) {
    const product = products.find(p => p.id === id);
    if (!product?.available || !data.settings.open) return;
    const { line } = selection(product, quantity);
    if (customize) setEditor({ line });
    else add(line);
  }
  async function charge() {
    if (sending.current || cartIssue || !ready || !lines.length || (!pending && !validSale)) return;
    sending.current = true;
    setBusy(true);
    setReceipt("");
    setIssue("");
    try {
      const sale: Charge = pending ?? {
        requestId: crypto.randomUUID(), items: lines, name, expectedSubtotal: subtotal,
        ...(origin === "direct" ? { method, collected,
          ...(percent ? { percentBasisPoints: inputCents } : {}), ...(fee ? { confirmedFee: feeCents } : {})
        } : { method: "platform_external", collected: subtotal,
          external: { platform: origin, folio: folio.trim(), gross: grossCents,
            ...(canEditIncome && commission ? { commission: commissionCents } : {}) } }),
      };
      sessionStorage.setItem(pendingKey, JSON.stringify(sale));
      setPending(sale);
      const response = await fetch("/api/ops", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pos.charge", payload: sale }),
      });
      const result = await response.json();
      if (!response.ok) {
        if ([400, 403, 409, 422].includes(response.status)) {
          sessionStorage.removeItem(pendingKey);
          setPending(null);
          void reload();
        }
        throw Error(result.error || "Comprueba el cobro y vuelve a intentar.");
      }
      if (!Number.isInteger(result.number)) throw Error("Falta confirmar el número de pedido. Reintenta el cobro.");
      sessionStorage.removeItem(pendingKey);
      setPending(null);
      setLines([]);
      setAdjustment("final");
      setAmount(null);
      setMethod("cash");
      setOrigin("direct");
      setFolio("");
      setGross("");
      setCommission("");
      setFee("");
      setName("");
      setReceipt(sale.external
        ? `Pedido ${orderNo(result.number)} · ${platformNames[sale.external.platform]} · Pendiente de liquidación, comanda enviada.`
        : `Pedido ${orderNo(result.number)} · ${money(sale.collected)} registrados y comanda enviada.`);
      void reload();
    } catch (e) {
      setIssue(e instanceof Error ? e.message : "Comprueba la conexión y reintenta.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="pl-store pos-layout">
      {lines.length > 0 && <a className="pos-jump" href="#pos-ticket">Ver cuenta · {money(subtotal)}</a>}
      <fieldset className="pos-menu" aria-label="Menú de venta directa" disabled={!ready || busy || !!pending || !data.settings.open}>
        {products.map(p => <ProductCard key={p.id} product={p} surcharge={data.settings.veganSurcharge ?? 0}
          stockIssue={qty => selection(p, qty).issue}
          onOpen={(id, qty) => select(id, qty, true)} onAdd={(id, qty) => select(id, qty, false)} />)}
      </fieldset>
      <section id="pos-ticket" className="pos-ticket">
        <h2>Cuenta actual</h2>
        <button className="pos-studio-open" type="button" onClick={() => setStudio(true)}>Editor de etiquetas</button>
        {receipt && <p role="status">{receipt}</p>}
        {(issue || cartIssue) && <p className="op-error" role="alert">{issue || cartIssue}</p>}
        <fieldset disabled={!ready || busy || !!pending}>
          <label>Origen<select value={origin} onChange={e => {
            setOrigin(e.target.value as typeof origin); setFolio(""); setGross(""); setCommission("");
          }}>
            <option value="direct">Venta directa</option>
            <option value="uber">Uber Eats</option>
            <option value="rappi">Rappi</option>
            <option value="didi">DiDi Food</option>
          </select></label>
          {origin === "rappi" && <p>{rappiChannel.operation}</p>}
          {!lines.length && <p>Selecciona una pizza del menú.</p>}
          {lines.map((line, i) => {
            const product = data.products.find(p => p.id === line.productId);
            const title = product?.name ?? "Producto retirado";
            return <div className="pos-line" key={i}>
              <strong>{title}</strong><b>{money(line.quantity * linePrice(data, line))}</b>
              {(line.cheese || line.removed.length > 0 || line.note) && <small>
                {[line.cheese && "Queso vegano", line.removed.length > 0 && "Sin " + line.removed.join(", "), line.note].filter(Boolean).join(" · ")}
              </small>}
              <Stepper name={title} quantity={line.quantity} onChange={quantity => {
                const next = lines.map((l, n) => n === i ? { ...l, quantity } : l);
                const problem = quantity > line.quantity ? check(next) : "";
                setIssue(problem);
                if (!problem) setLines(next);
              }} />
              <span><button type="button" aria-label={"Personalizar línea " + (i + 1)} disabled={!product} onClick={() => setEditor({ line, index: i })}><Pencil size={17}/></button>
              <button type="button" aria-label={"Eliminar línea " + (i + 1)} onClick={() => setLines(lines.filter((_, n) => n !== i))}><Trash2 size={17}/></button></span>
            </div>;
          })}
          <div className="pos-total"><span>Subtotal a precio de lista</span><strong>{money(subtotal)}</strong></div>
          {external ? <>
            <label>Folio externo<input maxLength={80} value={folio} onChange={e => setFolio(e.target.value)} /></label>
            <label>Importe bruto (MXN)<input type="number" min="0" max="1000000" step="0.01" inputMode="decimal"
              value={gross} onChange={e => setGross(e.target.value)} /></label>
            {canEditIncome && <label>Comisión de plataforma (MXN)<input type="number" min="0" step="0.01" inputMode="decimal"
              placeholder="Pendiente" value={commission} onChange={e => setCommission(e.target.value)} /></label>}
            {!validCommission && <small>La comisión debe estar entre cero y el importe bruto.</small>}
            <div className="pos-total"><span>Ingreso neto</span><strong>{validGross && validCommission && commission ? money(grossCents - commissionCents) : "Pendiente"}</strong></div>
            <div className="pos-total"><span>Método de liquidación</span><b>Plataforma externa</b></div>
          </> : <>
          {canEditIncome && <>
          <label>Tipo de ajuste<select value={adjustment} onChange={e => { setAdjustment(e.target.value); setAmount(null); }}>
            <option value="final">Importe final</option><option value="pesos">Descuento en pesos</option><option value="percent">Descuento porcentual</option>
          </select></label>
          <label>{adjustment === "final" ? "Importe a cobrar" : percent ? "Descuento (%)" : "Descuento (MXN)"}<input type="number" min="0" max={percent ? 100 : adjustment === "pesos" ? subtotal / 100 : 1000000} step="0.01" inputMode="decimal" value={displayedAmount}
            onChange={e => setAmount(e.target.value || "")} /></label>
          {amount !== null && <button className="pos-reset" onClick={() => setAmount(null)}>Usar subtotal</button>}
          </>}
          {validAmount && <div className="pos-total"><span>{subtotal >= collected ? "Descuento" : "Ajuste adicional"}</span><b>{money(Math.abs(subtotal - collected))}</b></div>}
          {validAmount && <div className="pos-total"><span>Total final</span><strong>{money(collected)}</strong></div>}
          <label>Método de pago<select value={method} onChange={e => { setMethod(e.target.value as PosMethod); setFee(""); }}>
            {Object.entries(posMethods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          {method === "mercadopago" && <small>Registro manual de un pago recibido. Verifica el abono en Mercado Pago.</small>}
          {method !== "cash" && <details className="pos-commission">
            <summary>Comisión de procesamiento</summary>
            <label>Importe confirmado (opcional)<input type="number" min="0" step="0.01" inputMode="decimal"
              placeholder="Pendiente" value={fee} onChange={e => setFee(e.target.value)} /></label>
            {!validFee && <small>La comisión debe estar entre cero y el importe cobrado.</small>}
          </details>}
          </>}
          <label>Nombre del cliente (opcional)<input maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label>
        </fieldset>
        {!data.settings.open && <p>Cocina cerrada</p>}
        <button type="button" className="pl-primary pos-charge" disabled={!ready || busy || !!cartIssue || !lines.length || (!pending && (!validSale || !data.settings.open))}
          onClick={() => void charge()}>{external ? (busy ? "Registrando pedido…" : pending ? "REINTENTAR EL MISMO PEDIDO" : "REGISTRAR Y ENVIAR A COCINA")
            : (busy ? "Registrando cobro…" : pending ? "REINTENTAR EL MISMO COBRO" : "COBRAR Y ENVIAR A COCINA")}</button>
      </section>
      {studio && <LabelStudio close={() => setStudio(false)} />}
      {editor && editingProduct && <ProductEditor product={editingProduct} surcharge={data.settings.veganSurcharge ?? 0}
        stockIssue={line => check([...lines.filter((_, n) => n !== editor.index), line])}
        initial={editor.line} editing={editor.index !== undefined} onClose={() => setEditor(undefined)} onSave={line => {
          if (editor.index === undefined) add(line);
          else setLines(lines.map((l, n) => n === editor.index ? line : l));
          setEditor(undefined);
        }} />}
    </div>
  );
}
