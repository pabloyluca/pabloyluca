import { api, staff, managers, sameOrigin, json, HttpError } from "@/lib/http";
import { saveUpload } from "@/lib/files";
export const POST = api(async (req) => {
  sameOrigin(req);
  await staff(managers);
  if (Number(req.headers.get("content-length")) > 4300000)
    throw new HttpError(413, "El archivo excede 4 MB.");
  const form = await req.formData(),
    file = form.get("file");
  if (!(file instanceof File)) throw new HttpError(400, "Adjunta un archivo.");
  const kind = form.get("kind");
  if (kind === "hero" || kind === "mia-piece" || kind === "mia-base") {
    if (kind !== "hero" && process.env.PIZZA_MIA_ENABLED !== "true")
      throw new HttpError(404, "Experiencia desactivada.");
    const { uploadHeroImage } = await import("@/lib/hero-upload");
    return json(await uploadHeroImage(file, kind), 201);
  }
  return json({ url: await saveUpload(file, String(form.get("kind"))) }, 201);
});
