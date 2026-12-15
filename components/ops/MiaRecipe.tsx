import { Flame, Leaf } from "lucide-react";
import type { Unit } from "@/lib/contracts";
import { miaRegions } from "@/lib/mia-preparation";
import { money } from "./shared";
import styles from "./MiaRecipe.module.css";

export function MiaRecipe({ unit }: { unit: Unit }) {
  const { mia, miaSizeCm, miaFinance } = unit;
  if (!mia) return null;
  const split = mia.some(item => item.side !== "whole");
  return (
    <div className={styles.recipe} aria-label="Preparación por pizza" role="group">
      {[false, true].map(fresh => {
        const groups = miaRegions(mia.filter(item => (item.stage === "fresh") === fresh));
        if (!groups.length) return null;
        const Icon = fresh ? Leaf : Flame;
        return (
          <div className={fresh ? styles.fresh : styles.bake} key={String(fresh)}>
            <strong className={styles.heading}>
              <Icon size={16} aria-hidden="true" />
              {fresh ? "Después del horno" : "Antes del horno"}
              {!fresh && miaSizeCm && <span>{miaSizeCm} cm</span>}
            </strong>
            {groups.map(({ side, title, ingredients }) => (
              <div key={side} className={styles.group}>
                {split && <strong className={styles.region}>{title}</strong>}
                {ingredients.map((item, i) => (
                  <div className={styles.item} key={i}>
                    <span>
                      {item.servings > 1 && item.servings + "× "}
                      {item.name}
                      {item.replacement && <strong className={styles.swap}>Sin {item.replacement}</strong>}
                    </span>
                    <b>{item.quantity} {item.unit}</b>
                  </div>
                ))}
              </div>
            ))}
          </div>
        );
      })}
      {miaFinance && (
        <div>
          Base {money(miaFinance.basePrice)} · Extras {money(miaFinance.extraPrice)} ·
          Costo {miaFinance.partial && "parcial "}{money(miaFinance.cost)} · Receta {miaFinance.version}
        </div>
      )}
    </div>
  );
}
