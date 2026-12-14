import type { Metadata } from "next";
import { requirePageRole } from "@/lib/auth";
import { currentCard } from "@/lib/social-store";
import { SocialEditor } from "@/components/ops/SocialEditor";
import "./social.css";

export const metadata: Metadata = { title: "SEO & Social Sharing · Pablo & Luca", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function SocialSharing() {
  await requirePageRole(["ADMIN"]);
  const card = await currentCard();
  return <main className="social-editor">
    <a href="/admin?section=cms">← Tienda / CMS</a>
    <h1>SEO &amp; Social Sharing</h1>
    <SocialEditor initial={card} />
  </main>;
}
