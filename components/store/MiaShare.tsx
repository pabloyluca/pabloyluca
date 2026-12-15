import { useState, useEffect } from "react";
import QRCode from "qrcode-generator";
import { Copy, Download, Share2 } from "lucide-react";
import { trackMia } from "@/lib/mia-events";
import type { MiaMenu, MiaSelection } from "@/lib/pizza-mia";
import { bases, composition, shareHash } from "./mia-composition";
import { Dialog } from "./Dialog";

async function card(menu: MiaMenu, selection: MiaSelection, url: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 1200;
  const c = canvas.getContext("2d")!;
  const toppings = composition(menu, selection);
  const layers = bases(menu, selection);
  const logo = "/media/logo-transparente.webp";
  const photos = new Map<string, HTMLImageElement>();
  await Promise.all(
    [...new Set([logo, ...layers, ...toppings.map((t) => t.src)])].map(
      async (src) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.src = src;
        await img.decode();
        photos.set(src, img);
      },
    ),
  );
  c.fillStyle = "#faf3e4";
  c.fillRect(0, 0, 960, 1200);
  c.drawImage(photos.get(logo)!, 345, 36, 270, 125);
  c.textAlign = "center";
  c.fillStyle = "#a83424";
  c.font = "italic bold 94px Georgia";
  c.fillText(menu.title, 480, 258, 850);
  const size = 636,
    x = 162,
    y = 293;
  c.shadowColor = "#4c240550";
  c.shadowBlur = 42;
  c.shadowOffsetY = 20;
  c.beginPath();
  c.arc(480, y + size / 2, 292, 0, Math.PI * 2);
  c.fill();
  c.shadowColor = "transparent";
  layers.forEach((src) => c.drawImage(photos.get(src)!, x, y, size, size));
  toppings.forEach((t) => {
    const d = (size * t.width) / 100;
    c.save();
    c.translate(x + (size * t.x) / 100, y + (size * t.y) / 100);
    c.rotate((t.rotate * Math.PI) / 180);
    c.shadowColor = "#52290766";
    c.shadowBlur = 6;
    c.shadowOffsetY = 4;
    c.drawImage(photos.get(t.src)!, -d / 2, -d / 2, d, d);
    c.restore();
  });
  c.fillStyle = "#153d28";
  c.fillRect(0, 970, 960, 230);
  c.textAlign = "left";
  c.fillStyle = "#faf3e4";
  c.font = "bold 59px Georgia";
  c.fillText(selection.name || "PIZZA MIA", 60, 1078, 624);
  c.font = "30px Arial";
  c.fillText("Escanea y hazla tuya", 60, 1138);
  const qr = QRCode(0, "M");
  qr.addData(url);
  qr.make();
  const count = qr.getModuleCount(),
    step = Math.floor(192 / (count + 8));
  const offset = Math.floor((count * step) / 2);
  c.fillStyle = "#fff";
  c.fillRect(720, 988, 192, 192);
  c.fillStyle = "#103d28";
  for (let i = 0; i < count; i++)
    for (let j = 0; j < count; j++)
      if (qr.isDark(i, j))
        c.fillRect(
          816 - offset + j * step,
          1084 - offset + i * step,
          step,
          step,
        );
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject()), "image/jpeg", 0.93),
  );
}
export default function MiaShare({
  menu,
  selection,
  close,
}: {
  menu: MiaMenu;
  selection: MiaSelection;
  close: () => void;
}) {
  const [image, setImage] = useState<{ file: File; src: string }>();
  const [message, setMessage] = useState("");
  const url = location.origin + "/pizza-mia" + shareHash(selection);
  useEffect(() => {
    let active = true,
      src = "";
    card(menu, selection, url)
      .then((blob) => {
        if (!active) return;
        src = URL.createObjectURL(blob);
        setImage({
          file: new File([blob], "pizza-mia.jpg", { type: blob.type }),
          src,
        });
      })
      .catch(() => {
        if (active)
          setMessage("No pudimos crear la imagen. Puedes copiar el enlace.");
      });
    return () => {
      active = false;
      if (src) URL.revokeObjectURL(src);
    };
  }, [menu, selection, url]);
  async function share(copy: boolean) {
    try {
      if (copy) {
        await navigator.clipboard.writeText(url);
        setMessage("Enlace copiado.");
      } else {
        const files =
          image && navigator.canShare?.({ files: [image.file] })
            ? [image.file]
            : undefined;
        await navigator.share({
          title: "PIZZA MIA!",
          text: "Prueba mi pizza de Pablo & Luca",
          url,
          ...(files ? { files } : {}),
        });
      }
      trackMia("pizza_mia_shared");
    } catch (e) {
      if ((e as Error).name !== "AbortError")
        setMessage("Selecciona el enlace y cópialo.");
    }
  }
  return (
    <Dialog title="Comparte tu pizza" onClose={close}>
      <div className="pl-dialog-body mia-share">
        {image && (
          <img
            src={image.src}
            alt="Tarjeta PIZZA MIA con tu pizza y código QR"
          />
        )}
        <p>
          El enlace solo lleva los ingredientes. El nombre aparece en la
          tarjeta.
        </p>
        {typeof navigator.share === "function" && (
          <button className="pl-primary" onClick={() => share(false)}>
            <Share2 size={16} /> Compartir
          </button>
        )}
        <button className="pl-primary" onClick={() => share(true)}>
          <Copy size={16} /> Copiar enlace
        </button>
        {image && (
          <a href={image.src} download="pizza-mia.jpg">
            <Download size={16} /> Guardar tarjeta
          </a>
        )}
        <small role="status">{message}</small>
        {message.includes("Selecciona") && (
          <input
            aria-label="Enlace de la pizza"
            value={url}
            readOnly
            onFocus={(e) => e.target.select()}
          />
        )}
      </div>
    </Dialog>
  );
}
