import "server-only";
import sharp from "sharp";
import { saveUpload } from "./files";
import { HttpError } from "./errors";

export async function uploadHeroImage(file: File) {
  if (!file.size || file.size > 4 * 1024 * 1024)
    throw new HttpError(413, "Elige una imagen de hasta 4 MB.");
  const pipeline = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 40_000_000 });
  const converted = await (async () => {
    try {
      const { format } = await pipeline.metadata();
      if (!["jpeg", "png", "webp"].includes(format ?? "")) throw Error();
      return await pipeline.rotate().resize({ width: 2560, height: 2560, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 94, smartSubsample: true }).toBuffer({ resolveWithObject: true });
    } catch { throw new HttpError(415, "Utiliza una imagen JPG, PNG o WebP válida."); }
  })();
  const url = await saveUpload(new File([new Uint8Array(converted.data)], "portada.webp", { type: "image/webp" }), "product");
  return { url, width: converted.info.width, height: converted.info.height };
}
