"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { PaymentSettings } from "@/lib/integrations/mp-config";
import { financialStatus } from "@/lib/financial-status";
import { requestJson } from "../store/utils";
import { Panel, Field, money } from "./shared";

type Row = {
  id: string;
  number: number;
  reference: string;
  gross: number;
  channel: string;
  discount: number;
  shipping: number;
  amount: number;
  fee: number | null;
  taxes: number | null;
  net: number | null;
  refunded: number;
  method: string | null;
  date: string;
  credited: string | null;
  status: string;
};
type Refund = {
  id: string;
  payment_id: string;
  actor: string;
  amount: number;
  reason: string;
  state: string;
  date: string;
};
type Dashboard = {
  environment: string;
  ready: boolean;
  settings: PaymentSettings;
  rows: Row[];
  events: { date: string; result: string }[];
  issues: { number: number; error: string }[];
  refunds: Refund[];
};
const date = (value: string) =>
  new Date(value).toLocaleString("es-MX", { timeZone: "America/Cancun" });
const refundState: Record<string, string> = {
  pending: "Por conciliar",
  accepted: "Aceptado",
  failed: "Rechazado",
};
export function MercadoPago({ settings }: { settings: boolean }) {
  const [data, setData] = useState<Dashboard>(),
    [issue, setIssue] = useState(""),
    [busy, setBusy] = useState(false);
  const [connection, setConnection] = useState("");
  const [selected, setSelected] = useState<Row | null>(null);
  const refresh = useCallback(async () => {
    setData(await requestJson<Dashboard>("/api/admin/pagos"));
  }, []);
  useEffect(() => {
    void refresh().catch((e) => setIssue(e.message));
  }, [refresh, settings]);
  async function send(action: string, input: unknown) {
    setBusy(true);
    setIssue("");
    try {
      const result = await requestJson<{ message?: string }>(
        "/api/admin/pagos",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, input }),
        },
      );
      if (result.message) setConnection(result.message);
      setSelected(null);
    } catch (e) {
      setIssue(e instanceof Error ? e.message : "Error de comunicación.");
    } finally {
      await refresh().catch(() => setIssue("Actualiza la conciliación."));
      setBusy(false);
    }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    void send("settings", {
      enabled: f.has("enabled"),
      debit: f.has("debit"),
      credit: f.has("credit"),
      opens: f.get("opens"),
      closes: f.get("closes"),
      weekdays: f.getAll("day").map(Number),
    });
  }
  function refund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const f = new FormData(event.currentTarget),
      amount = Math.round(Number(f.get("amount")) * 100),
      reason = String(f.get("reason")).trim();
    if (
      window.confirm(
        "¿Confirmas el reembolso de " +
          money(amount) +
          " MXN del pedido #" +
          selected.number +
          " por " +
          reason +
          "?",
      )
    )
      void send("refund", {
        confirmed: true,
        id: crypto.randomUUID(),
        paymentId: selected.id,
        amount,
        reason,
      });
  }
  return (
    <Panel
      title={settings ? "Métodos de pago" : "Conciliación de Mercado Pago"}
      action={
        <button
          type="button"
          className="op-secondary"
          onClick={() => void refresh().catch((e) => setIssue(e.message))}
        >
          Actualizar
        </button>
      }
    >
      {issue && (
        <p role="alert" className="op-error">
          {issue}
        </p>
      )}
      {data && (
        <>
          <p>
            <strong>Mercado Pago · {data.environment}</strong> ·{" "}
            {data.ready ? "Configuración disponible" : "Faltan credenciales"} ·{" "}
            {data.environment === "Simulador local" && !data.settings.opens
              ? "Cobros simulados"
              : data.settings.enabled
                ? "Habilitado"
                : "Desactivado"}
          </p>
          {settings ? (
            <form className="op-mp-form" onSubmit={save}>
              <label>
                <input
                  type="checkbox"
                  name="enabled"
                  defaultChecked={data.settings.enabled}
                />{" "}
                Activar Mercado Pago
              </label>
              <label>
                <input
                  type="checkbox"
                  name="credit"
                  defaultChecked={data.settings.credit}
                />{" "}
                Tarjeta de crédito
              </label>
              <label>
                <input
                  type="checkbox"
                  name="debit"
                  defaultChecked={data.settings.debit}
                />{" "}
                Tarjeta de débito
              </label>
              <fieldset>
                <legend>Horario de pedidos · Cancún</legend>
                <div className="op-mp-days">
                  {["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"].map(
                    (n, i) => (
                      <label key={n}>
                        <input
                          type="checkbox"
                          name="day"
                          value={i}
                          defaultChecked={data.settings.weekdays.includes(i)}
                        />
                        {n}
                      </label>
                    ),
                  )}
                </div>
                <Field label="Apertura">
                  <input
                    type="time"
                    name="opens"
                    required
                    defaultValue={data.settings.opens || ""}
                  />
                </Field>
                <Field label="Cierre">
                  <input
                    type="time"
                    name="closes"
                    required
                    defaultValue={data.settings.closes || ""}
                  />
                </Field>
              </fieldset>
              <button className="op-primary" disabled={busy}>
                Guardar métodos y horario
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void send("check", {})}
              >
                Comprobar conexión con Mercado Pago
              </button>
              {connection && <p role="status">{connection}</p>}
              <p>
                Última notificación ·{" "}
                {data.events[0]
                  ? date(data.events[0].date) + " · " + data.events[0].result
                  : "Sin notificaciones"}
              </p>
              {data.events
                .filter(
                  (e) =>
                    e.result.startsWith("Error") ||
                    e.result === "Requiere revisión",
                )
                .slice(0, 5)
                .map((e, i) => (
                  <p key={i}>
                    {date(e.date)} · {e.result}
                  </p>
                ))}
              {data.issues.map((i) => (
                <p key={i.number}>
                  Pedido #{i.number} · {i.error}
                </p>
              ))}
              <a href="/admin?section=finance">Consultar transacciones</a>
            </form>
          ) : (
            <>
              {!data.rows.length ? (
                <p>Todavía no se han registrado transacciones.</p>
              ) : (
                <div className="op-tablewrap op-mp-ledger">
                  <table>
                    <thead>
                      <tr>
                        <th>Pedido y pago</th>
                        <th>Estado</th>
                        <th>Importe cobrado</th>
                        <th>Comisión</th>
                        <th>Neto informado</th>
                        <th>Detalle</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.rows.map((r) => (
                        <tr key={r.id}>
                          <td>
                            #{r.number}
                            <small>{date(r.date)}</small>
                          </td>
                          <td>{financialStatus[r.status] || r.status}</td>
                          <td>{money(r.amount)}</td>
                          <td>{money(r.fee)}</td>
                          <td>{money(r.net)}</td>
                          <td>
                            <details>
                              <summary>Ver transacción</summary>
                              <p>
                                Pago {r.id} · Referencia {r.reference}
                              </p>
                              <p>
                                {r.channel === "store" ? "PEDIDO DIRECTO / WEB" : r.channel} · Bruto antes de descuento {money(r.gross)}
                              </p>
                              <p>
                                Método {r.method || "Pendiente"} · Descuento{" "}
                                {money(r.discount)} · Envío {money(r.shipping)}
                              </p>
                              <p>
                                Impuestos y retenciones {money(r.taxes)} ·
                                Reembolsado {money(r.refunded)} · Acreditación{" "}
                                {r.credited ? date(r.credited) : "Pendiente"}
                              </p>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void send("sync", { paymentId: r.id })
                                }
                              >
                                Conciliar pago
                              </button>
                              {["approved", "partial_refund"].includes(
                                r.status,
                              ) && (
                                <button
                                  type="button"
                                  onClick={() => setSelected(r)}
                                >
                                  Reembolsar
                                </button>
                              )}
                            </details>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {selected && (
                <form className="op-mp-form" onSubmit={refund}>
                  <h3>Reembolso del pedido #{selected.number}</h3>
                  <Field label="Importe en MXN">
                    <input
                      type="number"
                      step=".01"
                      min=".01"
                      max={(selected.amount - selected.refunded) / 100}
                      name="amount"
                      required
                    />
                  </Field>
                  <Field label="Motivo">
                    <input
                      name="reason"
                      minLength={3}
                      maxLength={300}
                      required
                    />
                  </Field>
                  <button disabled={busy}>Revisar reembolso</button>
                  <button type="button" onClick={() => setSelected(null)}>
                    Cancelar
                  </button>
                </form>
              )}
              {data.refunds.length > 0 && (
                <details>
                  <summary>Historial de reembolsos</summary>
                  {data.refunds.map((r) => (
                    <p key={r.id}>
                      {date(r.date)} · Pago {r.payment_id} · {money(r.amount)} ·{" "}
                      {r.reason} · {refundState[r.state]} · Responsable{" "}
                      {r.actor}
                      {r.state === "pending" && (
                        <button
                          disabled={busy}
                          onClick={() => {
                            if (
                              window.confirm(
                                "¿Reintentar la misma solicitud de reembolso?",
                              )
                            )
                              void send("refund", {
                                id: r.id,
                                paymentId: r.payment_id,
                                reason: r.reason,
                                amount: r.amount,
                                confirmed: true,
                              });
                          }}
                        >
                          Reintentar solicitud
                        </button>
                      )}
                    </p>
                  ))}
                </details>
              )}
            </>
          )}
        </>
      )}
    </Panel>
  );
}
