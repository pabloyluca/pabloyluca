"use client";
import { useState, type FormEvent } from "react";
import type { Ingredient } from "@/lib/contracts";
import { Field, Panel, Save, formatNum, type Mutate } from "./shared";

export function MotherRecipes({
  ingredients,
  mutate,
}: {
  ingredients: Ingredient[];
  mutate: Mutate;
}) {
  const [pizzas, setPizzas] = useState(3);
  const [status, setStatus] = useState("");
  const dough = ingredients.find(
    (i) => i.motherFormula?.kind === "masa",
  )?.motherFormula;
  const sauce = ingredients.find((i) => i.motherFormula?.kind === "salsa");
  const f = sauce?.motherFormula;
  if (dough?.kind !== "masa" || f?.kind !== "salsa" || !sauce) return null;
  const factor = pizzas / dough.balls;
  const basil = ingredients.find((i) => i.id === f.basilId);
  const confirmed =
    f.basilGrams != null &&
    f.oilMl != null &&
    f.yieldGrams != null &&
    [f.basilId, f.oilId, f.tomatoId].every(
      (id) => ingredients.find((i) => i.id === id)?.unitCost != null,
    );
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const number = (key: string) =>
      data.get(key) ? Number(data.get(key)) : null;
    const saved = await mutate("sauce.save", {
      id: sauce!.id,
      basilGrams: number("basilGrams"),
      oilMl: number("oilMl"),
      yieldGrams: number("yieldGrams"),
    });
    setStatus(
      saved
        ? "Rendimiento e ingredientes guardados."
        : "Revisa las cantidades y vuelve a guardar.",
    );
  }
  return (
    <div className="op-config">
      <Panel title={"Masa artesanal · Candidata V" + dough.version}>
        <Field label="Pizzas a producir">
          <input
            type="number"
            min="1"
            step="1"
            max="10000"
            value={pizzas || ""}
            onChange={(e) =>
              setPizzas(
                Math.min(
                  10000,
                  Math.max(0, Math.floor(Number(e.target.value))),
                ),
              )
            }
          />
        </Field>
        <p>
          {formatNum(dough.flourGrams * factor)} g de harina Selecta ·{" "}
          {formatNum(dough.waterMl * factor)} ml de agua a {dough.waterC} °C
        </p>
        <p>
          {formatNum(dough.yeastTsp * factor)} cucharaditas de levadura seca ·{" "}
          {formatNum(dough.saltTbsp * factor)} cucharadas de sal
        </p>
        <p>
          Hidratación {dough.hydration} %. Sin azúcar ni aceite. Cada bollo pesa
          aproximadamente {dough.ballGrams} g. Diámetro objetivo de{" "}
          {dough.targetCm} cm, pendiente de validación.
        </p>
        <p>
          Falta pesar la levadura y la sal. El costo por bollo es provisional.
        </p>
        <ol>
          {dough.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </Panel>
      <Panel title="Salsa de tomate · Receta madre">
        <p>
          Una lata completa de tomate Prime de {f.tomatoGrams} g con su líquido,
          albahaca y aceite de oliva extra virgen.
        </p>
        <p>
          {confirmed
            ? "Costo por gramo de salsa terminada"
            : "Costo base de tomate por gramo"}{" "}
          ·{" "}
          {sauce.unitCost == null
            ? "Pendiente"
            : formatNum(sauce.unitCost / 100) + " MXN"}
        </p>
        {basil?.unitCost == null && (
          <p>
            Falta registrar el costo de adquisición de la albahaca en
            Inventario.
          </p>
        )}
        <form className="op-form" onSubmit={save}>
          {(
            [
              ["basilGrams", "Albahaca (g)"],
              ["oilMl", "EVOO de la salsa (ml)"],
              ["yieldGrams", "Rendimiento terminado (g)"],
            ] as const
          ).map(([key, label]) => (
            <Field key={key} label={label}>
              <input
                name={key}
                type="number"
                step="any"
                min=".0001"
                placeholder="Pendiente de medición"
                defaultValue={f[key] ?? ""}
              />
            </Field>
          ))}
          <Save />
          <span role="status">{status}</span>
        </form>
      </Panel>
    </div>
  );
}
