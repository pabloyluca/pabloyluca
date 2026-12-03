import { isVisualPreview, usesLocalData } from "@/lib/mode";
import { allStaff, staff, managers, api, json } from "@/lib/http";
import { db } from "@/lib/db";
import { realtimeToken } from "@/lib/auth";
export const GET = api(async (req) => {
  const topic = new URL(req.url).searchParams.get("topic") || "public";
  if (topic !== "public")
    await staff(topic === "kitchen" ? allStaff : managers);
  if (
    process.env.COMMERCE_MODE === "online-sandbox" &&
    process.env.QA_SIGNAL_POLLING === "true"
  ) {
    const [signal] = await (
      await db()
    ).query<{ version: string }>(
      "select version::text from store_signals where topic=$1",
      [topic],
    );
    return json({ mode: "poll", version: signal?.version });
  }
  return json(
    isVisualPreview()
      ? { mode: "visual" }
      : usesLocalData()
        ? { mode: "local" }
        : {
            mode: "supabase",
            url: process.env.NEXT_PUBLIC_SUPABASE_URL,
            key: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
            token: topic === "public" ? null : await realtimeToken(),
          },
  );
});
