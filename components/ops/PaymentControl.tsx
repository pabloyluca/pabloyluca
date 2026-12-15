"use client";

import { useEffect, useState } from "react";
import { RefreshCw, RotateCcw } from "lucide-react";
import type { CheckoutFlags, PaymentControlData, ProviderStatus } from "@/lib/checkout-types";
import { requestJson } from "../store/utils";
import { formatNum, localStamp, money, orderNo, Panel } from "./shared";
import styles from "./PaymentControl.module.css";

const endpoint = "/api/admin/checkout";
const rollback: CheckoutFlags = {
  express: false, apple_pay: false, google_pay: false, link: false, brick: true,
};
const toggles: Record<keyof CheckoutFlags, string> = {
  express: "Pago exprés", apple_pay: "Apple Pay", google_pay: "Google Pay",
  link: "Link", brick: "Tarjeta con Mercado Pago Brick",
};
const labels = new Map(Object.entries({
  ...toggles, mercadopago: "Mercado Pago", stripe: "Stripe", card: "Tarjeta",
  credit_card: "Crédito", debit_card: "Débito", ios: "iOS", android: "Android",
  mobile: "Móvil", desktop: "Escritorio", tablet: "Tableta", other: "Otro", unknown: "Sin identificar",
}));
const label = (key: string) => labels.get(key) ?? key;
const stamp = (value: string | null) => value ? localStamp(value) : "Sin registro";
const fields = Object.keys(toggles) as (keyof CheckoutFlags)[];
const same = (a: CheckoutFlags, b: CheckoutFlags) => fields.every(key => a[key] === b[key]);

function Provider({ name, status }: { name: string; status: ProviderStatus }) {
  return (
    <article className={styles.provider}>
      <header>
        <h3>{name}</h3>
        <span>{status.environment}</span>
      </header>
      <dl>
        <div><dt>Configuración</dt><dd>{status.configured ? "Configurado" : "Pendiente"}</dd></div>
        <div><dt>Conexión</dt><dd>{status.connection}</dd></div>
        <div><dt>Dominio</dt><dd>{status.domain}</dd></div>
        <div><dt>Métodos</dt><dd>{status.methods.map(label).join(", ") || "Ninguno disponible"}</dd></div>
        <div><dt>{name === "Stripe" ? "Último webhook procesado" : "Último webhook"}</dt><dd>{stamp(status.webhook)}</dd></div>
        <div><dt>Última conciliación</dt><dd>{stamp(status.reconciliation)}</dd></div>
      </dl>
      {status.errors.length > 0 && (
        <details className={styles.warning}>
          <summary>Errores recientes ({status.errors.length})</summary>
          <ul>{status.errors.map((error, i) => <li key={i}>{error}</li>)}</ul>
        </details>
      )}
    </article>
  );
}

type Sale = PaymentControlData["sales"][number];
function totals(rows: Sale[]) {
  const sum = (key: "fee" | "net" | "count" | "gross" | "refunded") =>
    rows.reduce((amount, row) => amount + (row[key] ?? 0), 0);
  return {
    count: sum("count"), gross: sum("gross"), refunded: sum("refunded"),
    fee: rows.some(row => row.fee === null) ? null : sum("fee"),
    net: rows.some(row => row.net === null) ? null : sum("net"),
  };
}

function Transactions({ rows }: { rows: PaymentControlData["transactions"] }) {
  return (
    <details className={styles.metrics}>
      <summary>Transacciones web por folio</summary>
      {rows.length ? (
        <>
          <p>Últimos 15 cobros en MXN. El saldo disponible en el proveedor puede tardar en llegar al banco.</p>
          <div className="op-tablewrap" tabIndex={0} role="region" aria-label="Transacciones web por folio">
            <table>
              <thead>
                <tr>
                  {["Folio", "Proveedor", "Método", "Bruto", "Comisión", "Neto original", "Reembolsos", "Conciliación", "Fecha de pago"]
                    .map(name => <th scope="col" key={name}>{name}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.number}>
                    <th scope="row">{orderNo(row.number)}</th>
                    <td>{label(row.provider)}</td><td>{label(row.method)}</td>
                    <td>{money(row.gross)}</td><td>{money(row.fee)}</td><td>{money(row.net)}</td>
                    <td>{money(row.refunded)}</td><td>{row.reconciliation}</td><td>{stamp(row.paid)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : <p>Aún no hay cobros web registrados.</p>}
    </details>
  );
}

function Metrics({ data: { funnel, sales } }: { data: PaymentControlData }) {
  const { started, completed, abandoned, seconds } = funnel;
  const rate = (count: number) => started ? (100 * count / started).toLocaleString("es-MX", {
    maximumFractionDigits: 1,
  }) + " %" : "—";
  const all = totals(sales);
  return (
    <details className={styles.metrics}>
      <summary>Conversión y ventas · Últimos 30 días</summary>
      <dl>
        <div><dt>Inicios</dt><dd>{started}</dd></div>
        <div><dt>Pagos completos</dt><dd>{completed}</dd></div>
        <div><dt>Conversión</dt><dd>{rate(completed)}</dd></div>
        <div><dt>Abandono</dt><dd>{rate(abandoned)}</dd></div>
        <div><dt>Tiempo medio</dt><dd>{seconds == null ? "—" : formatNum(seconds) + " s"}</dd></div>
        <div><dt>Ticket medio</dt><dd>{all.count ? money(Math.round(all.gross / all.count)) : "—"}</dd></div>
      </dl>
      <p>Sesiones con pago exprés disponible ({funnel.available}), método elegido ({funnel.selected}), intento de pago ({funnel.attempts}), cancelación ({funnel.cancelled}) o fallo ({funnel.failed}).</p>
      <p>Abandonos ({abandoned}) al vencer la reserva o tras 15 minutos sin crear pedido. Las tasas se calculan sobre los inicios.</p>
      {sales.length ? (
        <>
          <div className="op-tablewrap" tabIndex={0} role="region" aria-label="Ventas por método y dispositivo">
            <table>
              <thead>
                <tr>
                  {["Proveedor", "Método", "Dispositivo", "Ventas", "Bruto", "Comisión", "Neto original", "Reembolsos"]
                    .map(name => <th scope="col" key={name}>{name}</th>)}
                </tr>
              </thead>
              <tbody>
                {sales.map((row, i) => (
                  <tr key={i}>
                    <td>{label(row.provider)}</td><td>{label(row.method)}</td><td>{label(row.device)}</td>
                    <td>{row.count}</td><td>{money(row.gross)}</td><td>{money(row.fee)}</td>
                    <td>{money(row.net)}</td><td>{money(row.refunded)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                {[...new Set(sales.map(row => row.provider))].map(provider => {
                  const total = totals(sales.filter(row => row.provider === provider));
                  return (
                    <tr key={provider}>
                      <th scope="row" colSpan={3}>Total {label(provider)}</th>
                      <td>{total.count}</td><td>{money(total.gross)}</td><td>{money(total.fee)}</td>
                      <td>{money(total.net)}</td><td>{money(total.refunded)}</td>
                    </tr>
                  );
                })}
              </tfoot>
            </table>
          </div>
          <p>Importes en MXN. El neto original es previo a reembolsos. Un total pendiente indica que faltan datos del proveedor.</p>
        </>
      ) : <p>Todavía no hay ventas en este periodo.</p>}
    </details>
  );
}

export function PaymentControl({ catalogOnly }: { catalogOnly: boolean }) {
  const [data, setData] = useState<PaymentControlData>();
  const [draft, setDraft] = useState<CheckoutFlags>();
  const [busy, setBusy] = useState(true);
  const [issue, setIssue] = useState("");
  const [notice, setNotice] = useState("");

  async function sync(flags?: CheckoutFlags, signal?: AbortSignal) {
    setBusy(true);
    setIssue("");
    setNotice("");
    let saved = false;
    try {
      if (flags) {
        await requestJson(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(flags),
        });
        saved = true;
      }
      const current = await requestJson<PaymentControlData>(endpoint, { signal });
      if (signal?.aborted) return;
      setData(current);
      setDraft(current.flags);
      if (flags) {
        if (!same(flags, current.flags)) setIssue("Los ajustes cambiaron. Revisa la configuración actual.");
        else setNotice("Preferencias de pago guardadas.");
      }
    } catch (error) {
      if (signal?.aborted) return;
      if (saved) {
        setData(undefined);
        setIssue("El servidor guardó el cambio. Actualiza para comprobar los ajustes.");
      } else setIssue(error instanceof Error ? error.message : "No se pudo consultar el servidor.");
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void sync(undefined, controller.signal);
    return () => controller.abort();
  }, []);
  const dirty = data && draft && !same(data.flags, draft);
  return (
    <Panel title="Control de pagos" className={styles.panel} action={
      <button type="button" className="op-secondary" disabled={busy || dirty}
        onClick={() => void sync()}>
        <RefreshCw size={14} aria-hidden="true" /> Actualizar
      </button>
    }>
      {busy && !data && <p role="status">Consultando proveedores…</p>}
      {data && draft && (
        <>
          {catalogOnly && <p className={styles.warning}>Los cobros del catálogo dependen también de la configuración comercial del servidor.</p>}
          {data.reviews.length > 0 && (
            <div className={styles.warning}>
              <strong>Pagos por revisar</strong>
              <ul>{data.reviews.map((row, i) => (
                <li key={i}>Pedido #{row.number} · {label(row.provider)} · {row.reason}</li>
              ))}</ul>
            </div>
          )}
          <div className={styles.providers}>
            <Provider name="Mercado Pago" status={data.mercadopago} />
            <Provider name="Stripe" status={data.stripe} />
          </div>
          <form aria-label="Preferencias de pago" onSubmit={event => {
            event.preventDefault();
            if (!busy && dirty) void sync(draft);
          }}>
            <fieldset disabled={busy}>
              <legend>Opciones para nuevos pedidos</legend>
              <div className={styles.options}>
                {fields.map(key => (
                  <label key={key}>
                    <input type="checkbox" name={key} checked={draft[key]} disabled={
                      key === "brick" && data.brickRequired && draft.brick
                    } onChange={event => {
                      setDraft({ ...draft, [key]: event.target.checked });
                      setNotice("");
                      setIssue("");
                    }} />
                    {toggles[key]}
                  </label>
                ))}
              </div>
              <p>Apple Pay, Google Pay y Link requieren pago exprés activo, autorización del proveedor y un dispositivo compatible.</p>
              {data.brickRequired && <p>En producción, Mercado Pago permanece activo para quienes pagan con tarjeta.</p>}
              {!draft.brick && <p className={styles.warning}>Sin el Brick, los clientes sin una opción exprés disponible podrían quedarse sin forma de pago.</p>}
              <div className={styles.actions}>
                <button type="submit" className="op-primary" disabled={!dirty}>Guardar preferencias</button>
                {dirty && <button type="button" className="op-secondary" onClick={() => {
                  setDraft(data.flags);
                  setIssue("");
                }}>Descartar cambios</button>}
                <button type="button" className="op-secondary" disabled={same(data.flags, rollback)}
                  onClick={() => void sync(rollback)}>
                  <RotateCcw size={14} aria-hidden="true" /> Volver solo a Mercado Pago
                </button>
              </div>
            </fieldset>
          </form>
        </>
      )}
      {issue && <p role="alert" className="op-error">{issue}</p>}
      {notice && <p role="status" className={styles.notice}>{notice}</p>}
      {data && <Transactions rows={data.transactions} />}
      {data && <Metrics data={data} />}
    </Panel>
  );
}
