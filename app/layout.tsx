import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "../styles/global.css";
import { InstallShell } from "@/components/InstallShell";

import { defaultCard, socialMetadata } from "@/lib/social-card";

const site = new URL("https://www.pabloyluca.com");
const title = "Pablo & Luca | Pizza Artesanal en Cancún";
const description =
  "Pizza artesanal de masa de fermentación lenta, ingredientes frescos y horneada al momento. Ordena directo o encuéntranos en Rappi. Cancún · Huayacán.";
export const metadata: Metadata = {
  metadataBase: site,
  applicationName: "Pablo & Luca",
  title,
  description,
  alternates: { canonical: site.href },
  ...socialMetadata(defaultCard),
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon-192.png", apple: "/icon-192.png" },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = {
  themeColor: "#103d28",
  width: "device-width",
  initialScale: 1,
};
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-MX">
      <body>
        {["visual-preview","online-sandbox"].includes(process.env.COMMERCE_MODE || "") && <aside style={{textAlign:"center",padding:"6px 12px",fontSize:13,background:"#eae2cf",color:"#153b28"}}><strong>SANDBOX</strong> · {process.env.COMMERCE_MODE==="visual-preview" ? process.env.PIZZA_MIA_ENABLED==="true" ? "Simulación privada · Precios de prueba · Sin pagos" : "Vista de solo lectura · Cocina cerrada" : "Pedidos de prueba"}</aside>}
        {children}
        <InstallShell />
      </body>
    </html>
  );
}
