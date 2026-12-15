"use client";
import { useState } from "react";
import type { AdminData } from "@/lib/contracts";
import { isDolce } from "@/lib/dolci";
import { platformIds } from "@/lib/sales-channels";
import { Panel, Field, money } from "./shared";

export function CostMatrix({ data }: { data: AdminData }) {
  const [selected, setSelected] = useState("uber");
  const channel = data.channels.find((c) => c.id === selected);
  const percent = (n: number, price?: number) =>
    price ? ((n / price) * 100).toFixed(2) + "%" : "Pendiente";
  return (
    <Panel title="Rentabilidad por pizza" className="op-cost-matrix">
      <Field label="Plataforma de comparación">
        <select value={selected} onChange={(e) => setSelected(e.target.value)}>
          {platformIds.map((id) => (
            <option key={id} value={id}>
              {data.channels.find((c) => c.id === id)?.name}
            </option>
          ))}
        </select>
      </Field>
      <p>
        Precios de plataforma propuestos. Comisión configurada de{" "}
        {channel?.commission ?? "—"} % sobre la venta de la pizza. Los importes
        parciales cubren solo los insumos cuantificados.
      </p>
      <div className="op-tablewrap">
        <table>
          <thead>
            <tr>
              {[
                "Pizza",
                "Directo",
                "Plataforma",
                "Toppings y otros",
                "Recetas madre",
                "Ingredientes",
                "Empaque",
                "Producción",
                "Food cost directo / plataforma",
                "Comisión",
                "Contribución directa",
                "Margen directo",
                "Contribución plataforma",
                "Margen plataforma",
                "Actualización",
              ].map((s) => (
                <th key={s}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.products
              .filter((p) => !p.archived)
              .map((p) => {
                const r = data.recipes.find((r) => r.productId === p.id);
                const platform = channel?.productPrices?.[p.id];
                const mother = r?.motherCost ?? 0,
                  toppings = r?.toppingCost ?? 0,
                  pack = r?.packagingCost ?? 0;
                const food = mother + toppings,
                  cost = food + pack;
                const fee =
                  platform != null && channel?.commission != null
                    ? (platform * channel.commission) / 100
                    : null;
                // La receta preliminar de postres no tiene costos de compra confirmados.
                const known = isDolce(p) ? r?.cost != null :
                  !!r?.items.length &&
                  r.items.some(
                    (x) =>
                      data.ingredients.find((i) => i.id === x.ingredientId)
                        ?.unitCost != null,
                  );
                const direct = known ? p.price - cost : null;
                const net =
                  known && platform != null && fee != null
                    ? platform - fee - cost
                    : null;
                return (
                  <tr key={p.id}>
                    <td>
                      <strong>{p.name}</strong>
                      <small>
                        {!r?.complete
                          ? "Parcial"
                          : r.costPending
                            ? "Estimado"
                            : "Confirmado"}
                      </small>
                    </td>
                    <td>{money(p.price)}</td>
                    <td>{money(platform ?? null)}</td>
                    {[toppings, mother, food, pack, cost].map((v, i) => (
                      <td key={i}>{money(known ? v : null)}</td>
                    ))}
                    <td>
                      {known
                        ? percent(food, p.price) +
                          " / " +
                          percent(food, platform)
                        : "Pendiente"}
                    </td>
                    <td>{money(fee)}</td>
                    <td>{money(direct)}</td>
                    <td>
                      {direct == null ? "Pendiente" : percent(direct, p.price)}
                    </td>
                    <td>{money(net)}</td>
                    <td>
                      {net == null ? "Pendiente" : percent(net, platform)}
                    </td>
                    <td>
                      {r?.costUpdatedAt
                        ? new Date(r.costUpdatedAt).toLocaleDateString(
                            "es-MX",
                            { timeZone: "America/Cancun" },
                          )
                        : "Pendiente"}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
