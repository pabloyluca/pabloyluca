import { isSandbox, isVisualPreview } from "@/lib/mode";
import type { Metadata } from "next";
import { requirePageRole } from "@/lib/auth";
import { Kitchen } from "@/components/ops/Kitchen";
import "@/styles/ops.css";

export const metadata: Metadata = {
  title: "Cocina · Pablo & Luca",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

export default async function KitchenPage() {
  const user = await requirePageRole(["OWNER", "ADMIN", "KITCHEN"]);
  return <Kitchen canReprintPos={user.role !== "KITCHEN"} sandbox={isSandbox()} visualPreview={isVisualPreview()} />;
}
