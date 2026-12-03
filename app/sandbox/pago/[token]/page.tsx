import { redirect, notFound } from "next/navigation";
import { simulator } from "@/lib/integrations/mp-config";
export default async function Sandbox({params}:{params:Promise<{token:string}>}) {
  if (!simulator()) notFound();
  redirect("/pago/"+encodeURIComponent((await params).token));
}
