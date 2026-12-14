import { createHash } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import { api, HttpError, json, sameOrigin, staff } from "@/lib/http";
import { currentCard, publishCard, readCard } from "@/lib/social-store";

const copy = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(320),
  alt: z.string().trim().min(1).max(240),
});
async function optimize(file: File) {
  if (file.size > 4 * 1024 * 1024) throw new HttpError(413, "La imagen debe pesar hasta 4 MB.");
  const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 1200 * 630, failOn: "warning" });
  try {
    const info = await image.metadata();
    if (!["jpeg", "png"].includes(info.format) || info.width !== 1200 || info.height !== 630 ||
        (info.pages || 1) !== 1 || (info.orientation || 1) !== 1) throw Error();
    return await image.flatten({ background: "#f8f0e0" }).toColourspace("srgb").jpeg({ quality: 87, mozjpeg: true }).toBuffer();
  } catch {
    throw new HttpError(422, "Selecciona un JPEG o PNG horizontal de 1200 × 630 px.");
  }
}

export const POST = api(async req => {
  sameOrigin(req);
  await staff(["ADMIN"]);
  if (Number(req.headers.get("content-length")) > 4300000) throw new HttpError(413, "La imagen debe pesar hasta 4 MB.");
  const form = await req.formData();
  const base = z.coerce.number().int().nonnegative().parse(form.get("base") ?? NaN);
  const current = await currentCard();
  if (current.revision !== base) throw new HttpError(409, "La tarjeta cambió. Recarga para continuar.");
  if (form.has("restore")) {
    const revision = z.coerce.number().int().min(-1).max(base - 1).parse(form.get("restore"));
    return json(await publishCard(base, await readCard(revision)));
  }
  const fields = copy.parse(Object.fromEntries(form));
  const file = form.get("file");
  let asset;
  if (file instanceof File && file.size) {
    const bytes = await optimize(file);
    asset = { hash: createHash("sha256").update(bytes).digest("hex"), bytes };
  }
  const image = asset ? "/social/imagen/" + asset.hash + ".jpg" : current.image;
  return json(await publishCard(base, { ...current, ...fields, image }, asset));
});
