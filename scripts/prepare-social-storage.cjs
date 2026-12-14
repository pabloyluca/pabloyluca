const { createClient } = require("@supabase/supabase-js");
(async () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (new URL(url).origin !== "https://idbhinvsnmlwpgpfclhr.supabase.co") throw Error("Destino de Storage inesperado");
  const storage = createClient(url, process.env.SUPABASE_SECRET_KEY, {auth:{persistSession:false}}).storage;
  const bucket = "pl-social-sharing";
  const state = await storage.getBucket(bucket);
  if (state.error) {
    if (!/bucket not found/i.test(state.error.message)) throw state.error;
    const created = await storage.createBucket(bucket,{public:false,allowedMimeTypes:["image/jpeg","application/json"],fileSizeLimit:4194304});
    if (created.error && !/already exists/i.test(created.error.message)) throw created.error;
  }
  const ready = await storage.getBucket(bucket);
  if (ready.error || ready.data.public || ready.data.id !== bucket) throw Error("No se pudo verificar el almacenamiento privado de SEO");
  const listing = await storage.from(bucket).list("versions",{limit:1});
  if (listing.error) throw listing.error;
  console.log("SEO: almacenamiento privado verificado");
})().catch(error=>{ console.error("SEO:",error.message); process.exitCode=1; });
