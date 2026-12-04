import { storefrontMenu } from "@/lib/storefront-menu";
import { Storefront } from "@/components/store/Storefront";
import { isCatalogCMS, isSandbox } from "@/lib/mode";
import "@/styles/store.css";

export const dynamic = "force-dynamic";
export default async function Home() {
  return <Storefront initial={await storefrontMenu()} sandbox={isSandbox()} catalogOnly={isCatalogCMS()} />;
}
