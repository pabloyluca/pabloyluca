import "server-only";
import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { HttpError } from "./errors";
import { usesLocalData } from "./mode";
import { defaultCard, originalCard, type SocialCard } from "./social-card";

// The directory and the private Storage bucket contain only published social assets.
const bucket = "pl-social-sharing";
const localRoot = () => path.resolve(process.env.PABLO_UPLOAD_DIR || ".sandbox/uploads", bucket);
function storage() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) },
  }).storage;
}
const versionKey = (revision: number) => "versions/" + String(revision).padStart(12, "0") + ".json";
const absent = (error: { message: string }) => /bucket not found/i.test(error.message);
const exists = (error: { message: string }) => /already exists|duplicate/i.test(error.message);
const fsCode = (error: unknown, code: string) => (error as NodeJS.ErrnoException).code === code;

async function read(key: string) {
  if (usesLocalData()) return readFile(path.join(localRoot(), key));
  const { data, error } = await storage().from(bucket).download(key);
  if (error) throw error;
  return Buffer.from(await data.arrayBuffer());
}

export async function readSocialImage(hash: string) {
  try {
    return await read("images/" + hash + ".jpg");
  } catch (error) {
    if (fsCode(error, "ENOENT") || (error instanceof Error && /not found|does not exist/i.test(error.message))) return null;
    throw error;
  }
}

// A create-only version key is the compare-and-swap for simultaneous publishers.
async function insert(key: string, bytes: Buffer, contentType: string) {
  if (usesLocalData()) {
    const dest = path.join(localRoot(), key);
    await mkdir(path.dirname(dest), { recursive: true });
    const temp = dest + "." + randomUUID() + ".tmp";
    await writeFile(temp, bytes, { flag: "wx", mode: 0o600 });
    try { await link(temp, dest); }
    catch (e) { if (fsCode(e, "EEXIST")) return false; throw e; }
    finally { await unlink(temp); }
    return true;
  }
  const client = storage();
  const upload = () => client.from(bucket).upload(key, bytes, { contentType, upsert: false });
  let { error } = await upload();
  if (error && absent(error)) {
    const created = await client.createBucket(bucket, {
      public: false, allowedMimeTypes: ["image/jpeg", "application/json"], fileSizeLimit: 4194304,
    });
    if (created.error && !exists(created.error)) throw created.error;
    ({ error } = await upload());
  }
  if (error && exists(error)) return false;
  if (error) throw error;
  return true;
}

async function latestRevision() {
  let names: string[];
  if (usesLocalData()) {
    try { names = (await readdir(path.join(localRoot(), "versions"))).sort().reverse(); }
    catch (e) { if (fsCode(e, "ENOENT")) return 0; throw e; }
  } else {
    const { data, error } = await storage().from(bucket).list("versions", {
      limit: 1, sortBy: { column: "name", order: "desc" },
    });
    if (error && absent(error)) return 0;
    if (error) throw error;
    names = data.map(item => item.name);
  }
  const last = names.find(name => /^\d{12}\.json$/.test(name));
  return last ? Number(last.slice(0, 12)) : 0;
}

export async function readCard(revision: number): Promise<SocialCard> {
  if (revision === -1) return originalCard;
  if (revision === 0) return defaultCard;
  return JSON.parse((await read(versionKey(revision))).toString("utf8"));
}
export async function currentCard() {
  return readCard(await latestRevision());
}
export async function publishCard(base: number, card: SocialCard, asset?: { hash: string; bytes: Buffer }) {
  const conflict = () => new HttpError(409, "La tarjeta cambió. Recarga para ver la última publicación.");
  if (base !== await latestRevision()) throw conflict();
  if (asset) await insert("images/" + asset.hash + ".jpg", asset.bytes, "image/jpeg");
  const next = { ...card, revision: base + 1 };
  if (!await insert(versionKey(next.revision), Buffer.from(JSON.stringify(next)), "application/json")) throw conflict();
  return next;
}
