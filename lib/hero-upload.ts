import "server-only";
import sharp from "sharp";
import { saveUpload } from "./files";
import { HttpError } from "./errors";

export async function uploadHeroImage(file: File, kind: "hero" | "mia-piece" | "mia-base" = "hero") {
  if (!file.size || file.size > 4 * 1024 * 1024)
    throw new HttpError(413, "Elige una imagen de hasta 4 MB.");
  const pipeline = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 40_000_000 });
  const converted = await (async () => {
    try {
      const { format, hasAlpha, pages } = await pipeline.metadata();
      if (!["jpeg", "png", "webp"].includes(format ?? "")) throw Error();
      if (kind !== "hero" && (!hasAlpha || (pages ?? 1) !== 1)) throw Error();
      const size = kind === "mia-piece" ? 384 : kind === "mia-base" ? 1280 : 2560;
      return await pipeline.rotate().resize({ width: size, height: size, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 94, smartSubsample: true }).toBuffer({ resolveWithObject: true });
    } catch { throw new HttpError(415, kind === "hero" ? "Utiliza una imagen JPG, PNG o WebP válida." : "Sube un recorte PNG o WebP con transparencia."); }
  })();
  const url = await saveUpload(new File([new Uint8Array(converted.data)], "portada.webp", { type: "image/webp" }), "product");
  return { url, width: converted.info.width, height: converted.info.height };
}
