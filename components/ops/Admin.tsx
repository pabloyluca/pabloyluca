"use client";
import { MiaRecipe } from "./MiaRecipe";
import { Fragment, useEffect, useState } from "react";
import {
  Activity,
  Archive,
  ArrowUpRight,
  BookOpen,
  ChartNoAxesColumnIncreasing,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  CreditCardReader,
  ClipboardList,
  CookingPot,
  ExternalLink,
  FlaskConical,
  House,
  LogOut,
  Menu as MenuIcon,
  Package,
  Pizza,
  Settings,
  ShoppingBag,
  Store,
  Wheat,
  X,
  type LucideIcon,
} from "lucide-react";
import { Live, useDoughExpiry } from "@/components/Live";
import { posMethods, type AdminData } from "@/lib/contracts";
import { platformNames } from "@/lib/sales-channels";
import {
  activeStatuses,
  addDays,
  DateFilters,
  dayKey,
  Empty,
  formatNum,
  recipeEstimate,
  knownSum,
  localStamp,
  type Mutate,
  money,
  orderNo,
  Panel,
  periodSales,
  sum,
  titles,
  useOps,
  type Range,
} from "./shared";
import { Pos } from "./Pos";
import { MercadoPago } from "./MercadoPago";
import { PaymentControl } from "./PaymentControl";
import { Catalog, StoreConfig } from "./Catalog";
import { Recipes, Inventory, Finance } from "./Resources";

const sections = [
  {
    id: "overview",
    name: "Overview",
    title: "Pulso del Negocio",
    subtitle: "Ventas, costos, inventario y rentabilidad de tu pizzería.",
    icon: House,
  },
  { id: "pos", name: "POS · Venta directa", title: "POS · Venta directa", subtitle: "", icon: CreditCardReader },
  {
    id: "orders",
    name: "Pedidos",
    title: "Pedidos",
    subtitle: "Consulta cada pedido y su estado de entrega.",
    icon: ClipboardList,
  },
  {
    id: "kitchen",
    name: "Cocina (KDS)",
    title: "Cocina",
    subtitle: "",
    icon: CookingPot,
  },
  {
    id: "cms",
    name: "Tienda / CMS",
    title: "Menú (Pizzas)",
    subtitle:
      "Administra las fotos, ingredientes, precios y disponibilidad de tu menú.",
    icon: Store,
  },
  {
    id: "recipes",
    name: "Recetas y costos",
    title: "Recetas y costos",
    subtitle:
      "Ajusta las porciones y conoce cuánto cuesta preparar cada pizza.",
    icon: ChefHat,
  },
  {
    id: "inventory",
    name: "Inventario",
    title: "Inventario y producción",
    subtitle: "Controla los insumos, movimientos y lotes de masa.",
    icon: Package,
  },
  {
    id: "finance",
    name: "Finanzas",
    title: "Finanzas",
    subtitle: "Consulta ingresos, comisiones, costos y gastos de operación.",
    icon: CircleDollarSign,
  },
  {
    id: "reports",
    name: "Reportes",
    title: "Reportes",
    subtitle: "Consulta los resultados de tu pizzería por periodo y canal.",
    icon: ChartNoAxesColumnIncreasing,
  },
  {
    id: "settings",
    name: "Configuración",
    title: "Configuración",
    subtitle: "Ajusta los parámetros de venta, horno y notificaciones.",
    icon: Settings,
  },
];
function currentSection() {
  const pick = new URL(window.location.href).searchParams.get("section");
  return sections.some((s) => s.id === pick && s.id !== "kitchen")
    ? pick!
    : "overview";
}
function TestKitchenLink({ className }: { className?: string }) {
  return (
    <a href="/admin/kds-pruebas" className={className} title="KDS de pruebas · SANDBOX" aria-label="KDS de pruebas · SANDBOX">
      <FlaskConical size={18} aria-hidden="true" />
      <span>KDS de pruebas <small className="op-test-label">SANDBOX</small></span>
    </a>
  );
}

export function Admin({ sandbox, hasTestKitchen, showGateway, isAdmin }: { isAdmin: boolean; sandbox: boolean; hasTestKitchen: boolean; showGateway: boolean }) {
  const { data, busy, issue, mutate, reload, online } =
    useOps<AdminData>("/api/admin");
  useDoughExpiry(data?.doughRefreshMs, reload);
  const [section, setSection] = useState("overview"),
    [mobile, setMobile] = useState(false),
    [collapsed, setCollapsed] = useState(false);
  const [range, setRange] = useState<Range>(() => ({
    from: dayKey(),
    to: dayKey(),
    channel: "",
  }));
  useEffect(() => {
    const go = () => {
      setSection(currentSection());
      setMobile(false);
    };
    go();
    window.addEventListener("popstate", go);
    return () => window.removeEventListener("popstate", go);
  }, []);
  const go = (id: string) => {
    window.history.pushState(null, "", "/admin?section=" + id);
    setSection(id);
    setMobile(false);
  };
  const current = sections.find((s) => s.id === section)!;
  return (
    <div className={"op-app" + (collapsed ? " op-collapsed" : "")}>
      <Live audience="staff" />
      {mobile && (
        <button
          className="op-scrim"
          aria-label="Cerrar navegación"
          onClick={() => setMobile(false)}
        />
      )}
      <aside className={"op-sidebar" + (mobile ? " opened" : "")}>
        <div className="op-sidebrand">
          <a href="/pizza-mia" aria-label="Pablo & Luca · Tienda">
            <img src="/media/logo-claro.webp" alt="Pablo & Luca" />
          </a>
          <button
            aria-label="Cerrar navegación"
            className="op-mobile-close op-icon"
            onClick={() => setMobile(false)}
          >
            <X />
          </button>
        </div>
        <nav aria-label="Centro de mando">
          {sections.map(({ id, name, icon: Icon }) => (
            <Fragment key={id}>
              <a
                href={id === "kitchen" ? "/kitchen" : "/admin?section=" + id}
                className={section === id ? "selected" : ""}
                aria-current={section === id ? "page" : undefined}
                title={id === "kitchen" && hasTestKitchen ? "Cocina pública (KDS)" : name}
                onClick={(e) => {
                  if (id !== "kitchen" && !e.metaKey && !e.ctrlKey) {
                    e.preventDefault();
                    go(id);
                  }
                }}
              >
                <Icon size={20} />
                <span>{id === "kitchen" && hasTestKitchen ? "Cocina pública (KDS)" : name}</span>
                {id === "orders" &&
                  !!data?.orders.filter((o) => o.status === "confirmed")
                    .length && (
                    <b>
                      {data.orders.filter((o) => o.status === "confirmed").length}
                    </b>
                  )}
              </a>
              {id === "kitchen" && hasTestKitchen && <TestKitchenLink />}
            </Fragment>
          ))}
        </nav>
        <img
          className="op-landscape"
          src="/media/admin-landscape.webp"
          alt=""
        />
        <div className="op-sidefoot">
          <a href="/pizza-mia" title="Ver tienda">
            <ExternalLink size={17} />
            <span>Ver tienda</span>
          </a>
          <form method="post" action="/api/auth/logout">
            <button title="Cerrar sesión">
              <LogOut size={17} />
              <span>Cerrar sesión</span>
            </button>
          </form>
          <button
            onClick={() => setCollapsed(!collapsed)}
            className="op-collapse"
            title={collapsed ? "Expandir menú" : "Contraer menú"}
          >
            {collapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
            <span>Contraer menú</span>
          </button>
        </div>
      </aside>
      <main className="op-main">
        <header className="op-top">
          <button
            className="op-mobile-nav op-icon"
            aria-label="Abrir navegación"
            onClick={() => setMobile(true)}
          >
            <MenuIcon />
          </button>
          <div>
            <small>
              {section === "cms" ? "Tienda / CMS" : "ERP / Operación"}
            </small>
            <h1>{current.title}</h1>
            <p>{current.subtitle}</p>
          </div>
          <img
            className="op-header-art"
            src="/media/admin-panorama.webp"
            alt=""
          />
          {data && (
            <button
              disabled={busy || !online}
              className={"op-kitchenswitch " + (data.settings.open ? "on" : "")}
              onClick={() =>
                void mutate("settings.save", { open: !data.settings.open })
              }
            >
              <i />
              {data.settings.open ? "Cocina abierta" : "Cocina cerrada"}
            </button>
          )}
        </header>
        <div className="op-content">
          {sandbox && (
            <p className="op-sandbox">
              Sandbox · inventario y operaciones de prueba
            </p>
          )}
          {(!online || issue) && (
            <div className="op-error" role="alert">
              {!online
                ? "Sin conexión. Reconecta para guardar cambios."
                : issue}{" "}
              <button onClick={() => void reload()}>Actualizar</button>
            </div>
          )}
          {!data ? (
            <p className="op-empty" role="status">
              Cargando centro de mando…
            </p>
          ) : (
            <fieldset className="op-mainfield" disabled={busy || !online}>
              {section === "overview" && (
                <>
                  <DateFilters range={range} onChange={setRange} />
                  <Overview data={data} range={range} go={go} />
                </>
              )}
              {section === "pos" && <Pos canEditIncome={isAdmin} data={data} reload={reload} />}
              {section === "orders" && <Orders canEditIncome={isAdmin} mutate={mutate} data={data} hasTestKitchen={hasTestKitchen} />}
              {section === "cms" && (
                <Catalog isAdmin={isAdmin} data={data} mutate={mutate} busy={busy} />
              )}
              {section === "recipes" && <Recipes data={data} mutate={mutate} />}
              {section === "inventory" && (
                <Inventory isAdmin={isAdmin} data={data} mutate={mutate} />
              )}
              {(section === "finance" || section === "reports") && (
                <Finance
                  data={data}
                  range={range}
                  onRange={setRange}
                  mutate={mutate}
                  reports={section === "reports"}
                />
              )}
              {section === "settings" && <PaymentControl catalogOnly={!showGateway} />}
              {showGateway && (section === "finance" || section === "settings") && <MercadoPago settings={section==="settings"}/>}
              {section === "settings" && (
                <StoreConfig
                  key="all"
                  data={data}
                  mutate={mutate}
                  section="all"
                />
              )}
            </fieldset>
          )}
        </div>
      </main>
    </div>
  );
}
function Metric({
  label,
  value,
  icon: Icon,
  foot,
}: {
  label: string;
  value: string | number;
  icon: LucideIcon;
  foot?: string;
}) {
  return (
    <div className="op-metric">
      <i>
        <Icon />
      </i>
      <div>
        <small>{label}</small>
        <strong>{value}</strong>
        {foot && <em>{foot}</em>}
      </div>
    </div>
  );
}
function Overview({
  data,
  range,
  go,
}: {
  data: AdminData;
  range: Range;
  go: (id: string) => void;
}) {
  const sales = periodSales(data, range),
    gross = sum(sales, "gross"),
    net = gross - sum(sales, "refund") - sum(sales, "discount"),
    cost = knownSum(sales, "cost"),
    fee = knownSum(sales, "fee");
  const opex = data.expenses
    .filter(
      (e) =>
        !["inventory", "equipment"].includes(e.category) &&
        dayKey(e.date) >= range.from &&
        dayKey(e.date) <= range.to,
    )
    .reduce((n, e) => n + e.amount, 0);
  const profit = cost == null || fee == null ? null : net - cost - fee - opex;
  const numberDays = Math.max(
      1,
      Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86400000) +
        1,
    ),
    size = Math.ceil(numberDays / 7);
  const buckets = Array.from({ length: Math.min(7, numberDays) }, (_, i) => ({
    start: addDays(range.from, i * size),
    end: addDays(range.from, (i + 1) * size - 1),
  }))
    .filter((b) => b.start <= range.to)
    .map((b) => ({
      ...b,
      total: sales.filter(s => dayKey(s.date) >= b.start && dayKey(s.date) <= b.end)
        .reduce((total, s) => total + s.gross - s.discount - s.refund, 0),
    }));
  const peak = Math.max(1, ...buckets.map((b) => b.total));
  const ranked = new Map<string, number>();
  for (const sale of sales)
    for (const p of sale.productSales)
      ranked.set(p.name, (ranked.get(p.name) ?? 0) + p.quantity);
  const channels = data.channels
    .map((c) => {
      const rows = sales.filter((s) => s.channel === c.id);
      return { ...c, amount: sum(rows, "gross") - sum(rows, "discount") - sum(rows, "refund") };
    })
    .filter((c) => c.amount > 0);
  const readyDough = data.dough.reduce((n, d) => n + d.available, 0);
  const attention = data.dough.find(d => d.effectiveStatus === "expired" && d.remaining > 0)
    ?? data.dough.find(d => d.remaining > 0 && !d.available) ?? data.dough[0];
  const product =
      data.products.find(
        (p) => !p.archived && data.recipes.some((r) => r.productId === p.id),
      ) ?? data.products.find((p) => !p.archived),
    recipe = data.recipes.find((r) => r.productId === product?.id);
  const critical = data.ingredients
    .filter((i) => i.stock <= i.minimum)
    .sort((a, b) => a.stock - b.stock);
  const ring =
    net > 0 && profit != null && cost != null && fee != null && profit >= 0
      ? Math.min(100, Math.round((profit / net) * 100))
      : null;
  return (
    <>
      <div className="op-metrics">
        <Metric label="Ventas netas" value={money(net)} icon={ShoppingBag} />
        <Metric
          label="Pizzas vendidas"
          value={sum(sales, "units")}
          icon={Pizza}
        />
        <Metric
          label="Utilidad estimada"
          value={money(profit)}
          icon={ChartNoAxesColumnIncreasing}
          foot={profit == null ? "Costos o comisiones pendientes" : undefined}
        />
        <Metric
          label="Costo de producción"
          value={money(cost)}
          icon={CookingPot}
        />
        <Metric
          label="Pedidos activos"
          value={
            data.orders.filter((o) => activeStatuses.includes(o.status)).length
          }
          icon={ClipboardList}
        />
      </div>
      <div className="op-overview-grid">
        <Panel
          title="Ventas netas"
          action={<strong>{money(net)}</strong>}
          className="op-sales"
        >
          <div className="op-bars" aria-label="Ventas por periodo">
            {buckets.map((b, i) => (
              <div key={b.start} title={b.start + " · " + money(b.total)}>
                <span>{money(b.total)}</span>
                <i
                  style={{
                    height: Math.max(2, (90 * b.total) / peak) + "px",
                    background:
                      i === buckets.length - 1 ? "var(--op-green)" : undefined,
                  }}
                />
                <small>
                  {b.start.slice(8)}/{b.start.slice(5, 7)}
                </small>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Composición de ventas">
          <div className="op-composition">
            <div
              className="op-donut"
              style={{
                background:
                  ring == null
                    ? undefined
                    : "conic-gradient(var(--op-green) " +
                      ring +
                      "%, #b6d194 0)",
              }}
            >
              <b>
                {ring == null ? "—" : ring + "%"}
                <small>Utilidad</small>
              </b>
            </div>
            <ul>
              <li>
                <i />
                Utilidad
              </li>
              <li>
                <i />
                Costos y gastos
              </li>
            </ul>
          </div>
        </Panel>
        <Panel title="Canales de venta">
          {channels.length ? (
            channels.map((c) => (
              <div className="op-row" key={c.id}>
                <Store size={17} />
                <span>{c.name}</span>
                <strong>{money(c.amount)}</strong>
              </div>
            ))
          ) : (
            <Empty>Sin ventas en este periodo.</Empty>
          )}
        </Panel>
        <Panel
          title="Recetas y costos"
          action={
            <button
              aria-label="Abrir recetas"
              onClick={() => go("recipes")}
              className="op-icon"
            >
              <ArrowUpRight />
            </button>
          }
        >
          {product ? (
            <div className="op-feature">
              {product.image && (
                <img src={product.image} alt="" loading="lazy" />
              )}
              <div>
                <h3>{product.name}</h3>
                <small>
                  {recipe?.complete ? "Costo por pizza" : "Costo parcial"}
                </small>
                <strong>
                  {money(recipeEstimate(recipe, data.ingredients))}
                </strong>
                <small>Precio de venta · {money(product.price)}</small>
              </div>
            </div>
          ) : (
            <Empty>Agrega una pizza al menú.</Empty>
          )}
        </Panel>
        <Panel title="Productos más vendidos">
          {ranked.size ? (
            [...ranked]
              .sort((a, b) => b[1] - a[1])
              .slice(0, 5)
              .map(([name, quantity], i) => (
                <div key={name} className="op-row">
                  <b>{i + 1}</b>
                  <span>{name}</span>
                  <strong>{quantity}</strong>
                </div>
              ))
          ) : (
            <Empty>Las pizzas vendidas aparecerán aquí.</Empty>
          )}
        </Panel>
        <Panel title="Inventario crítico">
          {critical.length ? (
            critical.slice(0, 5).map((i) => (
              <div key={i.id} className="op-row">
                <Package size={16} />
                <span>{i.name}</span>
                <strong>
                  {formatNum(i.stock)} {i.unit}
                </strong>
              </div>
            ))
          ) : (
            <Empty>Los insumos están por encima de su mínimo.</Empty>
          )}
        </Panel>
        <Panel title="Accesos rápidos" className="op-quick">
          <div>
            {(
              [
                { s: "recipes", t: "Recetas", i: BookOpen },
                { s: "inventory", t: "Inventario", i: Archive },
                { s: "finance", t: "Egresos", i: CircleDollarSign },
                { s: "orders", t: "Pedidos", i: ClipboardList },
              ] as const
            ).map(({ s, t, i: I }) => (
              <button key={s} onClick={() => go(s)}>
                <I />
                {t}
              </button>
            ))}
          </div>
        </Panel>
        <Panel title="Producción de masa" className="op-dough-card">
          <a className="op-row op-dough-link" href={`/admin?section=inventory&batch=${attention?.id ?? "all"}`}>
            <Wheat />
            <span>Bolas listas</span>
            <strong>{readyDough}</strong>
            <ChevronRight size={16} aria-hidden />
          </a>
          <div className="op-row">
            <Activity />
            <span>Lotes fermentando</span>
            <strong>
              {data.dough.filter((d) => d.effectiveStatus === "fermenting").length}
            </strong>
          </div>
        </Panel>
      </div>
    </>
  );
}
function Orders({ data, hasTestKitchen, canEditIncome, mutate }: { canEditIncome: boolean; mutate: Mutate; data: AdminData; hasTestKitchen: boolean }) {
  const [filter, setFilter] = useState(""),
    [search, setSearch] = useState("");
  const orders = data.orders.filter(
    (o) =>
      (!filter || o.status === filter) &&
      [o.name, o.phone, o.uber?.code || "", o.externalPos?.folio || "", orderNo(o.number), ...o.units.map(u => u.name)].some((x) =>
        x.toLowerCase().includes(search.toLowerCase()),
      ),
  );
  return (
    <Panel
      title="Pedidos de la tienda"
      action={
        <div className="op-kds-links">
          <a className="op-secondary" href="/kitchen">
            <CookingPot size={16} /> {hasTestKitchen ? "Cocina pública (KDS)" : "Abrir cocina"}
          </a>
          {hasTestKitchen && <TestKitchenLink className="op-secondary" />}
        </div>
      }
    >
      <div className="op-tools">
        <input
          placeholder="Buscar por número, folio, cliente o pizza"
          aria-label="Buscar pedidos"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Estado"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="">Todos los estados</option>
          {Object.entries(titles).map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
      </div>
      {data.uberReviews?.filter(r=>!search || r.code?.toLowerCase().includes(search.toLowerCase())).map(r=>(
        <div className="op-row" key={r.id}><strong>UBER EATS · {r.code} · SANDBOX</strong><span>En revisión · {r.issue}</span></div>
      ))}
      {orders.length ? (
        orders.map((o) => (
          <details className="op-order" key={o.id}>
            <summary>
              <strong>{orderNo(o.number)}</strong>
              <span>{o.externalPos ? `${platformNames[o.externalPos.platform]} · ${o.externalPos.folio}`
                : o.uber ? "UBER EATS · " + o.uber.code + " · SANDBOX" : o.name}</span>
              <small>{titles[o.status]}</small>
              <b>{money(o.total)}</b>
            </summary>
            <div>
              <p>
                {o.channel === "store" && "PEDIDO DIRECTO / WEB · "}{localStamp(o.createdAt)} ·{" "}
                {o.mode === "pickup" ? "Recolección" : "Entrega a domicilio"} ·{" "}
                {o.phone} · {o.email}
              </p>
              {o.posReceipt && <p>
                VENTA DIRECTA · {posMethods[o.posReceipt.method]} · Lista {money(o.posReceipt.subtotal)} ·
                Descuento {money(o.posReceipt.discount)} · Ajuste adicional {money(o.posReceipt.surcharge)} ·
                Cobrado {money(o.total)} · Responsable {o.posReceipt.operator}
              </p>}
              {o.posReceipt && o.paymentStatus === "manual" && canEditIncome && <IncomeEditor order={o} mutate={mutate} />}
              {o.externalPos && <p>
                Plataforma externa · Pendiente de liquidación · Bruto {money(o.total)} · Comisión {o.externalCommission == null ? "pendiente" : money(o.externalCommission)} · Neto {o.externalCommission == null ? "pendiente" : money(o.total - o.externalCommission)}
              </p>}
              {o.externalPos && canEditIncome && <CommissionEditor key={o.externalCommission ?? "pending"} order={o} mutate={mutate} />}
              {o.incomeHistory?.map((h,i) => <p key={i}>{localStamp(h.date)} · {h.actor} · {money(h.previous)} → {money(h.amount)} · {h.reason}</p>)}
              {o.address && (
                <p>
                  {o.address} {o.references}
                </p>
              )}
              {o.notes && <p>{o.notes}</p>}
              {o.units.map((u) => (
                <Fragment key={u.id}>
                  <p>
                    <Pizza size={15} /> {u.name}{" "}
                    {u.cheese &&
                      (u.cheese === "swap"
                        ? " · Queso vegano +" + money(u.cheeseSupplement ?? 0)
                        : " · Queso vegano incluido")}{" "}
                    {u.removed.length ? "· Sin " + u.removed.join(", ") : ""}{" "}
                    {u.note && "· " + u.note}
                  </p>
                  {u.mia && <MiaRecipe unit={u} />}
                </Fragment>
              ))}
            </div>
          </details>
        ))
      ) : (
        <Empty>No hay pedidos para esta selección.</Empty>
      )}
    </Panel>
  );
}

function IncomeEditor({ order, mutate }: { order: AdminData["orders"][number]; mutate: Mutate }) {
  const [previous, setPrevious] = useState<number | null>(null);
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [issue, setIssue] = useState("");
  const [saving, setSaving] = useState(false);
  if (previous === null) return <button type="button" className="op-secondary" onClick={() => {
    setPrevious(order.total); setValue((order.total / 100).toFixed(2)); setReason(""); setIssue("");
  }}>Editar ingreso</button>;
  return <form className="op-form" onSubmit={async e => {
    e.preventDefault();
    const amount = Math.round(Number(value) * 100);
    setSaving(true);
    if (await mutate("pos.income", {id: order.id, previous, amount, reason: reason.trim()}, setIssue)) setPrevious(null);
    setSaving(false);
  }}>
    <label>Ingreso recibido (MXN)<input type="number" min="0" max="1000000" step="0.01" required
      value={value} onChange={e => setValue(e.target.value)} /></label>
    <label>Motivo<input required maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></label>
    {issue && <p role="alert">{issue}</p>}
    <button type="submit" className="op-primary" disabled={saving || !reason.trim() || Math.round(Number(value)*100) === previous}>Guardar ingreso</button>
    <button type="button" className="op-secondary" disabled={saving} onClick={() => setPrevious(null)}>Cancelar</button>
  </form>;
}

function CommissionEditor({ order, mutate }: { order: AdminData["orders"][number]; mutate: Mutate }) {
  const previous = order.externalCommission ?? null;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(previous === null ? "" : (previous / 100).toFixed(2));
  const [issue, setIssue] = useState("");
  const [saving, setSaving] = useState(false);
  if (!editing) return <button type="button" className="op-secondary" onClick={() => setEditing(true)}>Editar comisión</button>;
  return <form className="op-form" onSubmit={async e => {
    e.preventDefault();
    setSaving(true);
    const commission = Math.round(Number(value) * 100);
    if (await mutate("pos.externalCommission", {id: order.id, previous, commission}, setIssue)) setEditing(false);
    setSaving(false);
  }}>
    <label>Comisión de plataforma (MXN)<input type="number" min="0" max={order.total / 100} step="0.01" required
      value={value} onChange={e => setValue(e.target.value)} /></label>
    {issue && <p role="alert">{issue}</p>}
    <button type="submit" className="op-primary" disabled={saving || !value || Math.round(Number(value) * 100) === previous}>Guardar comisión</button>
    <button type="button" className="op-secondary" disabled={saving} onClick={() => setEditing(false)}>Cancelar</button>
  </form>;
}
