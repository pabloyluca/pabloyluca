import { storefrontMenu } from "@/lib/storefront-menu";
import { Storefront } from "@/components/store/Storefront";
import { isSandbox } from "@/lib/mode";
import "@/styles/store.css";
import "@/styles/pizza-mia.css";

export const dynamic = "force-dynamic";
export { storefrontMetadata as generateMetadata } from "@/lib/storefront-metadata";

export default async function PizzaMiaPage() {
  return <Storefront initial={await storefrontMenu()} sandbox={isSandbox()} />;
}
