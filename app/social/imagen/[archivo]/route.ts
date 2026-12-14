import { readSocialImage } from "@/lib/social-store";
export async function GET(_req: Request, { params }: { params: Promise<{ archivo: string }> }) {
  const { archivo } = await params;
  const match = /^([0-9a-f]{64})\.jpg$/.exec(archivo);
  const image = match && await readSocialImage(match[1]);
  if (!image) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(image), { headers: {
    "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  } });
}
