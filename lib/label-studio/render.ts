import master from "./master.json";
import type { Block } from "./model";

export const labelPage = { width: 288, height: 432, dpi: 203 };

type Face = { ascent: number; height: number; glyphs: Record<string, { w: number; d: string }> };

// Un único dibujo en puntos PDF para pantalla, descarga y spool. Los contornos
// nativos evitan sustituciones de fuente en el navegador o en el servidor.
export function renderLabel(blocks: Block[], order?: { qr?: string[]; sandbox: boolean }) {
  const footerTop = !order ? 374 : order.qr ? 335 : 408;
  let left = 21 * 72 / 25.4;
  let width = 207;
  let top = 102;
  let overflow = false;
  let unsupported = false;
  const body: string[] = [];
  const definitions = new Map<string, string>();
  function text(value: string, size: number, bold: boolean, center: boolean) {
    const face: Face = bold ? master.bold : master.regular;
    const lineHeight = Math.ceil(size * face.height);
    const advance = (char: string) => face.glyphs[char].w * size / 1000;
    function line(chars: string[], length: number) {
      let x = left + (center ? (width - length) / 2 : 0);
      const baseline = top + size * face.ascent;
      for (const char of chars) {
        const glyph = face.glyphs[char];
        if (glyph.d) {
          const id = (bold ? "b" : "r") + char.codePointAt(0);
          definitions.set(id, glyph.d);
          body.push(`<use href="#${id}" xlink:href="#${id}" transform="translate(${x.toFixed(3)} ${baseline.toFixed(3)}) scale(${size / 1000})"/>`);
        }
        x += advance(char);
      }
      top += lineHeight;
    }
    for (const paragraph of value.normalize("NFC").replaceAll("\r\n","\n").split("\n")) {
      let chars: string[] = [], length = 0;
      for (const word of paragraph.trim().split(/\s+/u)) {
        const letters = Array.from(word, char => {
          if (Object.hasOwn(face.glyphs, char)) return char;
          unsupported = true;
          return "?";
        });
        const wordWidth = letters.reduce((sum, c) => sum + advance(c), 0);
        if (chars.length && length + advance(" ") + wordWidth > width) {
          line(chars, length); chars = []; length = 0;
        }
        if (chars.length) { chars.push(" "); length += advance(" "); }
        for (const char of letters) {
          if (length + advance(char) > width) { line(chars, length); chars = []; length = 0; }
          chars.push(char); length += advance(char);
        }
      }
      line(chars, length);
    }
  }
  function rule() {
    body.push(`<rect x="${left}" y="${top}" width="${width}" height="1"/>`);
    top += 1;
  }
  for (const block of blocks) {
    if (block.kind === "rule") rule();
    else text(block.text, block.size, block.bold, block.align === "center");
    top += block.spacing;
    if (top > footerTop - 6) { overflow = true; break; }
  }
  const content = body.splice(0).join("");
  const origin = left;
  if (order?.sandbox) {
    top = 40; left = 206; width = 62;
    text("SANDBOX", 12, true, false);
    left = origin; width = 207;
  }
  top = footerTop;
  rule();
  if (!order) {
    top += 6;
    text("@pabloyluca", 12, true, false);
    text("www.pabloyluca.com", 11, false, false);
  } else if (order.qr) {
    // 6 puntos térmicos por módulo, con al menos 4 módulos de blanco alrededor.
    const path = order.qr.map((row,y) => Array.from(row, (bit,x) =>
      bit === "1" ? `M${192+x*6} ${974+y*6}h6v6h-6z` : "").join("")).join("");
    body.push(`<path transform="scale(${72/203})" d="${path}"/>`);
    left = 139; width = 127; top = 348;
    text("Tu próxima pizza,\nordénala directamente", 11, true, true);
    top = 384;
    text("pabloyluca.com", 14, true, true);
  }
  const paths = Array.from(definitions, ([id,d]) => `<path id="${id}" d="${d}"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="812" height="1218" viewBox="0 0 288 432"><defs>${paths}<clipPath id="content"><rect x="${origin}" y="96" width="207" height="${footerTop-102}"/></clipPath></defs><rect width="288" height="432" fill="white"/><image width="288" height="${264*72/203}" xlink:href="data:image/png;base64,${master.header}"/><g clip-path="url(#content)">${content}</g>${body.join("")}</svg>`;
  return { svg, issue: overflow ? "El contenido excede el área imprimible. Reduce el texto, el tamaño o el espaciado."
    : unsupported ? "Hay caracteres que la tipografía térmica no admite. Sustituye los signos marcados con ?." : "" };
}
