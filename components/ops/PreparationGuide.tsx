import type { Unit } from "@/lib/contracts";
import { NOCCIOLA_ALLERGENS, NOCCIOLA_ID } from "@/lib/dolci";

export function PreparationGuide({ unit }: { unit: Unit }) {
  if (unit.productId !== NOCCIOLA_ID) return null;
  return (
    <div className="my-2 grid gap-2 text-sm">
      {unit.status === "queued" && (
        <div>
          <strong>Base · ciclo habitual pendiente de validar</strong>
          <ol className="my-1 pl-5">
            <li>Extender la masa artesanal.</li>
            <li>Hornear la base sin salsa ni queso.</li>
          </ol>
        </div>
      )}
      {unit.status !== "ready" && (
        <div className="rounded-lg bg-[#f5e5b9] p-2 text-[#46320b]">
          <strong>Después del horno</strong>
          <ol start={3} className="my-1 pl-5">
            <li>Aplicar la Nutella.</li>
            <li>Distribuir las avellanas tostadas trituradas.</li>
            <li>Espolvorear azúcar glass.</li>
            <li>Cortar y empacar.</li>
          </ol>
        </div>
      )}
      <p className="kds-note"><strong>Alérgenos</strong> · {NOCCIOLA_ALLERGENS}</p>
    </div>
  );
}
