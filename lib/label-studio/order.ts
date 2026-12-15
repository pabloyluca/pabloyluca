import { miaSummary } from "../mia-preparation";
import type { PizzaLabel } from "../domain/label-jobs";
import type { Block } from "./model";
import { renderLabel } from "./render";
import qr from "./qr-rc.json";

const clock = new Intl.DateTimeFormat("es-MX", {
  timeZone: "America/Cancun", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
function time(value?: string | Date | null) {
  const date = value && new Date(value);
  return date && Number.isFinite(date.valueOf()) ? clock.format(date) : "";
}
function clean(value?: string | null) {
  const s = value?.trim() ?? "";
  return /^(null|undefined)$/i.test(s) ? "" : s;
}
const join = (...parts: (string | undefined | null)[]) => parts.map(clean).filter(Boolean).join(" · ");

export function marketplaceQr(channel: string) {
  return (channel === "UBER EATS" && process.env.LABEL_QR_UBER === "true")
    || (channel === "RAPPI" && process.env.LABEL_QR_RAPPI === "true")
    || (channel === "DIDI FOOD" && process.env.LABEL_QR_DIDI === "true");
}

export function renderPizza(p: PizzaLabel) {
  const web = p.channel === "PEDIDO DIRECTO / WEB";
  const pos = p.channel === "VENTA DIRECTA";
  const market = !web && !pos;
  const promo = !market || marketplaceQr(p.channel);
  const options = { qr: promo ? qr : undefined, sandbox: p.environment === "SANDBOX" };
  const mode = p.mode === "pickup" ? "PICK UP" : p.mode === "delivery" ? "DELIVERY" : "";
  const channel = web ? "WEB" : pos ? "POS" : p.channel;
  const received = time(p.date), eta = time(p.estimated);
  const modifiers = join(p.cheese && "QUESO VEGANO", p.removed?.map(clean).filter(Boolean).map(x => "Sin " + x).join(", "),
    p.extras?.map(clean).filter(Boolean).map(x => "Extra " + x).join(", "));
  function draw(size: number, gap: number, warning = "") {
    const blocks: Block[] = [];
    function line(value: string, font = size, bold = false) {
      if (clean(value)) blocks.push({ kind: "text", text: value, size: font, bold, spacing: gap, align: "left" });
    }
    function rule() { blocks.push({ kind: "rule", spacing: gap + 1 }); }
    line(join("#" + p.number, channel, mode), size + 1, true);
    if (clean(p.external)) line("Folio " + clean(p.external), size + 2, true);
    line(join(received && "Recibido " + received, eta && "Est. " + eta), Math.min(size, 11));
    rule();
    line(`PIZZA ${p.box} DE ${p.boxes}`, size, true);
    if (!warning || p.name.length <= 100) line(p.name, size + 6, true);
    if (warning) {
      rule();
      line(warning, 12, true);
    } else {
      if (p.mia) {
        for (const { side, title, text } of miaSummary(p.mia)) {
          line(title.toUpperCase() + " · " + text, size, side !== "whole");
        }
      }
      line(modifiers, size, true);
      line(clean(p.note), size, true);
      if (clean(p.notes)) line("Nota: " + clean(p.notes));
      if (market || join(p.customer, p.phone, p.address, p.references, p.zone, p.postcode)) rule();
      if (market) {
        line(p.mode === "pickup" ? "PICK UP gestionado por la plataforma" : "Entrega gestionada por la plataforma", size, true);
      } else {
        line(join(p.customer, p.phone), size, true);
        line(clean(p.address));
        line(join(p.zone, clean(p.postcode) && "CP " + clean(p.postcode)));
        if (clean(p.references)) line("Ref. " + clean(p.references));
      }
    }
    return renderLabel(blocks, options);
  }
  for (const [size, gap] of [[13,4],[12,3],[11,2],[10,1],[9,1],[8,0]]) {
    const result = draw(size, gap);
    if (!result.issue) return result;
  }
  // Nunca presentar un despacho incompleto como válido ni añadir otra hoja.
  const warning = "NO DESPACHAR sin revisar la comanda completa. Hay datos extensos o caracteres no imprimibles.";
  const fallback = draw(8, 1, warning);
  if (!fallback.issue) return fallback;
  return renderLabel([
    { kind: "text", text: `#${p.number} · PIZZA ${p.box} DE ${p.boxes}`, size: 14, bold: true, align: "left", spacing: 8 },
    { kind: "text", text: warning, size: 12, bold: true, align: "left", spacing: 0 },
  ], options);
}
