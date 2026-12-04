import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "../errors";

interface SignatureInput {
  header: string | null;
  requestId: string | null;
  dataId: string | null;
  secret: string;
}

export class SignatureError extends HttpError {
  constructor(readonly reason: "recurso" | "cabecera" | "formato" | "hmac") {
    super(401, "Firma inválida.");
  }
}

export function validateSignature({ header, requestId, dataId, secret }: SignatureInput) {
  if (!header || !requestId?.trim() || !dataId || !secret) throw new SignatureError("cabecera");
  const fields = new Map<string, string>();
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    if (key !== "ts" && key !== "v1") continue;
    if (fields.has(key)) throw new SignatureError("formato");
    fields.set(key, part.slice(eq + 1).trim());
  }
  const ts = fields.get("ts") ?? "";
  const hash = fields.get("v1") ?? "";
  if (!/^\d{10,13}$/.test(ts) || !/^[0-9a-f]{64}$/i.test(hash)) throw new SignatureError("formato");
  const manifest = `id:${dataId.toLowerCase()};request-id:${requestId.trim()};ts:${ts};`;
  const expected = createHmac("sha256", secret).update(manifest).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, "hex"))) throw new SignatureError("hmac");
}

export function validSignature(input: SignatureInput) {
  try {
    validateSignature(input);
    return true;
  } catch (error) {
    if (error instanceof SignatureError) return false;
    throw error;
  }
}
