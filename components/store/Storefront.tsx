"use client";
import { PizzaMia } from "./PizzaMia";
import { CampaignHero } from "@/components/hero/CampaignHero";
import { SalesChannels } from "./SalesChannels";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Bike,
  Check,
  ChevronRight,
  Flame,
  Leaf,
  MapPin,
  Menu as MenuIcon,
  Pizza,
  ShoppingBag,
  Wheat,
} from "lucide-react";
import { Live, useDoughExpiry } from "@/components/Live";
import type { CartLine, Menu } from "@/lib/contracts";
import dynamic from "next/dynamic";
import { Dialog } from "./Dialog";
import { isDolce } from "@/lib/dolci";
import { DessertCard } from "./Dolci";
import { ProductCard } from "./ProductCard";
import { ProductEditor } from "./ProductEditor";
import { CART_KEY, linePrice, money, requestJson, restoreCart } from "./utils";

const Cart = dynamic(() => import("./Cart").then(m => m.Cart));

type Editor = { id: string; quantity: number; index?: number };
type Info = "about" | "zones" | "nav" | null;
const logo = "/media/logo-transparente.webp";

function KitchenBadge({ open }: { open: boolean }) {
  return (
    <div className={`pl-badge ${open ? "open" : "closed"}`}>
      <i aria-hidden="true" />
      <span>
        <strong>{open ? "Estamos horneando" : "Cocina cerrada"}</strong>
        <small>{open ? "Pedidos abiertos" : "Volvemos pronto"}</small>
      </span>
    </div>
  );
}

export function Storefront({
  initial,
  sandbox,
}: {
  initial: Menu;
  sandbox: boolean;
}) {
  const [menu, setMenu] = useState(initial);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [restored, setRestored] = useState(false);
  const [online, setOnline] = useState(true);
  const [syncError, setSyncError] = useState(false);
  const [builderVisible,setBuilderVisible]=useState(!!initial.mia?.hero);
  const [openCart, setOpenCart] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [info, setInfo] = useState<Info>(null);
  const [toast, setToast] = useState("");
  const [postcode, setPostcode] = useState("");
  const loadingVersion = useRef(0);
  const refresh = useCallback(() => {
    const version = ++loadingVersion.current;
    requestJson<Menu>("/api/menu")
      .then((data) => {
        if (version !== loadingVersion.current) return;
        // Una descarga interrumpida no debe borrar el menú ni la pizza en edición.
        if (typeof data?.settings?.open !== "boolean" || !Array.isArray(data.products) ||
            !Array.isArray(data.zones) || !Array.isArray(data.promotions)) {
          setSyncError(true);
          return;
        }
        setMenu(data);
        setSyncError(false);
      })
      .catch(() => {
        if (version === loadingVersion.current) setSyncError(true);
      });
  }, []);
  useDoughExpiry(menu.doughRefreshMs, refresh);
  useEffect(() => {
    setCart(restoreCart());
    setRestored(true);
    setOnline(navigator.onLine);
    const reconnected = () => setOnline(true);
    const offline = () => setOnline(false);
    const cartChanged = (event: StorageEvent) => {
      if (event.key === CART_KEY) setCart(restoreCart());
    };
    window.addEventListener("online", reconnected);
    window.addEventListener("offline", offline);
    window.addEventListener("pl:change", refresh);
    window.addEventListener("storage", cartChanged);
    return () => {
      window.removeEventListener("online", reconnected);
      window.removeEventListener("offline", offline);
      window.removeEventListener("pl:change", refresh);
      window.removeEventListener("storage", cartChanged);
    };
  }, [refresh]);
  useEffect(() => {
    if (restored) {
      try {
        localStorage.setItem(CART_KEY, JSON.stringify(cart));
      } catch {
        /* Usable in memory. */
      }
    }
  }, [cart, restored]);
  useEffect(() => {
    if (toast) {
      const id = window.setTimeout(() => setToast(""), 3800);
      return () => window.clearTimeout(id);
    }
  }, [toast]);
  // Un cambio de horario no genera una notificación de inventario.
  useEffect(() => {
    if (!openCart || !menu.settings.open) return;
    refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) refresh();
    }, 60000);
    return () => window.clearInterval(timer);
  }, [openCart, menu.settings.open, refresh]);
  const hasBuilder=!!menu.mia;
  useEffect(()=>{
    const hero=document.getElementById("pizza-mia");
    if(!hero) {setBuilderVisible(false);return;}
    const observer=new IntersectionObserver(([entry])=>setBuilderVisible(entry.isIntersecting),{rootMargin:"0px 0px -120px"});
    observer.observe(hero);
    return ()=>observer.disconnect();
  },[hasBuilder]);
  const count = cart.reduce((s, i) => s + i.quantity, 0);
  const total = cart.reduce((s, i) => s + i.quantity * linePrice(menu, i), 0);
  const products = menu.products
    .filter((p) => !p.archived)
    .sort((a, b) => a.position - b.position);
  const savory = products.filter(p => !isDolce(p));
  const desserts = products.filter(isDolce);
  const canOrder = menu.settings.open && menu.settings.directEnabled !== false;
  const selected = products.find((p) => p.id === editor?.id);
  const zones = menu.zones.filter((z) => z.enabled);
  const postcodeZones = zones.filter((z) => z.postcodes.includes(postcode));
  const gotoCart = () => {
    setToast("");
    setInfo(null);
    setOpenCart(true);
  };
  const editProduct = (index: number) => {
    const line = cart[index];
    setOpenCart(false);
    setEditor({ id: line.productId, quantity: line.quantity, index });
  };
  const closeEditor = () => {
    if (editor?.index !== undefined) setOpenCart(true);
    setEditor(null);
  };
  function saveProduct(line: CartLine) {
    if (!canOrder || (!line.mia && !products.some(p => p.id === line.productId && p.available))) return;
    if (editor?.index !== undefined) {
      const index = editor.index;
      setCart((previous) =>
        previous.map((old, i) => (i === index ? line : old)),
      );
      setOpenCart(true);
    } else {
      setCart((previous) => [...previous, line]);
      setToast(
        `${line.quantity === 1 ? selected?.name : `${line.quantity} × ${selected?.name}`} en tu carrito`,
      );
    }
    setEditor(null);
  }
  const editing = editor?.index === undefined ? undefined : cart[editor.index];
  const builder = menu.mia && <PizzaMia key={editing?.mia ? "edit"+editor?.index : "new"}
    menu={menu.mia} canAdd={online && canOrder} editing={editing?.mia ? editing : undefined}
    cancel={closeEditor} save={line=>{
      if (editing?.mia && editor) saveProduct(line);
      else { setCart(c=>[...c,line]); gotoCart(); }
    }} />;
  const hero = <CampaignHero content={menu.settings.hero} editorial={menu.mia?.hero} />;
  const zoneDialog = (
    <>
      <p className="pl-prose">
        Consulta la cobertura de entrega a domicilio en Huayacán, Cancún, y la
        tarifa de tu zona.
      </p>
      {menu.settings.delivery && zones.length > 0 ? (
        <>
          <label className="pl-field">
            Tu código postal
            <input
              inputMode="numeric"
              maxLength={5}
              value={postcode}
              placeholder="Cinco dígitos"
              onChange={(e) => setPostcode(e.target.value.replace(/\D/g, ""))}
            />
          </label>
          {postcode.length === 5 && (
            <p className="pl-note" role="status">
              {postcodeZones.length
                ? postcodeZones
                    .map((z) => `${z.name} · Envío ${money(z.fee)}`)
                    .join(" / ")
                : "Este código postal está fuera de nuestra cobertura."}
            </p>
          )}
        </>
      ) : (
        <p className="pl-note">
          La entrega a domicilio está desactivada por el momento.
        </p>
      )}
      {menu.settings.pickup && (
        <p className="pl-prose">
          <strong>Recolección disponible.</strong> Selecciona esta modalidad al
          hacer tu pedido.
        </p>
      )}
      {menu.settings.hours && (
        <p className="pl-prose">
          <strong>Horarios</strong>
          <br />
          {menu.settings.hours}
        </p>
      )}
    </>
  );
  return (
    <main className={menu.mia?"pl-store pl-mia-on":"pl-store"} id="inicio">
      <Live audience="public" />
      <header className="pl-header">
        <div className="pl-wrap pl-nav">
          <button
            className="pl-hamb pl-icon-btn"
            type="button"
            aria-label="Abrir navegación"
            onClick={() => setInfo("nav")}
          >
            <MenuIcon />
          </button>
          <a
            href="#inicio"
            className="pl-brand"
            aria-label="Pablo y Luca, inicio"
          >
            <img
              src={logo}
              alt="Pablo & Luca · Pizza artesanal"
              width="680"
              height="314"
            />
          </a>
          <nav aria-label="Navegación principal">
            {builder && <a className="active" href="#pizza-mia">Pizza Mia!</a>}
            <a className={builder?"":"active"} href="#menu">
              Menú
            </a>
            <button onClick={() => setInfo("about")}>Nuestra pizza</button>
            <button onClick={() => setInfo("zones")}>Zona de entrega</button>
          </nav>
          {builder && <KitchenBadge open={menu.settings.open} />}
          <button
            type="button"
            className="pl-cart-button"
            onClick={gotoCart}
            aria-label={`Carrito (${count})`}
          >
            <ShoppingBag size={18} />
            <span>Carrito</span>
            <b>{count}</b>
          </button>
        </div>
      </header>
      {!online || syncError ? (
        <div className="pl-alert" role="status">
          {!online
            ? "Sin conexión. Puedes consultar el menú guardado."
            : "No pudimos actualizar la disponibilidad."}{" "}
          {online && <button onClick={refresh}>Reintentar</button>}
        </div>
      ) : null}
      {!menu.mia?.hero && hero}
      {builder}
      {menu.settings.banner?.trim() && (
        <div className="pl-banner">{menu.settings.banner}</div>
      )}
      {!builder && <SalesChannels menu={menu} />}
      <section
        className="pl-menu pl-wrap"
        id="menu"
        aria-labelledby="pl-menu-title"
      >
        <div className="pl-menu-head">
          {!builder && <KitchenBadge open={menu.settings.open} />}
          <div className="pl-title-ornament">
            <i />
            <h2 id="pl-menu-title" tabIndex={-1}>
              {builder ? "Nuestras especialidades" : "Nuestro Menú"}
            </h2>
            <i />
          </div>
          <p>
            <Pizza size={15} />
            Pizzas saladas de 30 cm <span>·</span> Precios en MXN
          </p>
        </div>
        {savory.length ? (
          <div className="pl-grid">
            {savory.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                orderDisabled={!canOrder}
                surcharge={menu.settings.veganSurcharge ?? 0}
                onOpen={(id, quantity) => setEditor({ id, quantity })}
              />
            ))}
          </div>
        ) : !desserts.length && (
          <p className="pl-note">El menú se está preparando. Vuelve pronto.</p>
        )}
        {desserts.length > 0 && (
          <section id="le-dolci" aria-labelledby="pl-dolci-title">
            <div className="pl-menu-head">
              <div className="pl-title-ornament">
                <i />
                <h2 id="pl-dolci-title">Le Dolci</h2>
                <i />
              </div>
              <p>Nuestras pizzas dulces</p>
            </div>
            {desserts.map(product => (
              <DessertCard key={product.id} product={product} disabled={!canOrder}
                onAdd={() => setEditor({ id: product.id, quantity: 1 })} />
            ))}
          </section>
        )}
        <p className="pl-note">
          Contamos con opciones de queso vegetal. Todos nuestros productos se
          preparan en una cocina compartida.
        </p>
        <div className="pl-features">
          <div>
            <Leaf />
            <span>Ingredientes reales</span>
          </div>
          <div>
            <Wheat />
            <span>Masa artesanal</span>
          </div>
          <div>
            <Flame />
            <span>Horneada al momento</span>
          </div>
          <button onClick={() => setInfo("zones")}>
            <Bike />
            <span>Huayacán, Cancún</span>
            <ChevronRight size={14} />
          </button>
        </div>
      </section>
      {menu.mia?.hero && hero}
      {builder && <>
        <section className="mia-photos pl-wrap">
          <h2>Del horno de Pablo & Luca</h2>
          <div>{["margherita","pepperoni","funghi"].map(p=>
            <img key={p} src={"/media/mia/foto-"+p+".webp"} width="580" height="450" loading="lazy" alt={"Nuestra pizza "+p} />
          )}</div>
          <button onClick={()=>setInfo("zones")}><Bike size={22}/> Consulta entregas, cobertura en Aqua y recolección <ChevronRight size={17}/></button>
        </section>
        <SalesChannels menu={menu} />
      </>}
      <footer className="pl-footer">
        <div className="pl-wrap">
          <a href="#inicio" aria-label="Volver al inicio">
            <img src={logo} alt="Pablo & Luca" />
          </a>
          <span>
            <MapPin size={15} /> Huayacán · Cancún, México
          </span>
          {sandbox && <small>Sandbox · pedidos de prueba</small>}
        </div>
      </footer>
      {count > 0 && !builderVisible && !openCart && !editor && !info && (
        <button type="button" className="pl-float-cart" onClick={gotoCart}>
          <ShoppingBag size={19} />
          <b>{count}</b>
          <span>Ver carrito</span>
          <strong>{money(total)}</strong>
          <ArrowRight size={16} />
        </button>
      )}
      {toast && !openCart && !editor && !info && (
        <div className="pl-toast" role="status">
          <Check size={17} />
          {toast}
          <button onClick={gotoCart}>Ver carrito</button>
        </div>
      )}
      {selected && editor && !editing?.mia && (
        <ProductEditor
          key={`${editor.id}:${editor.index ?? "new"}`}
          product={selected}
          orderDisabled={!canOrder}
          surcharge={menu.settings.veganSurcharge ?? 0}
          initial={
            editor.index !== undefined
              ? cart[editor.index]
              : {
                  productId: selected.id,
                  quantity: editor.quantity,
                  removed: [],
                  note: "",
                }
          }
          editing={editor.index !== undefined}
          onClose={closeEditor}
          onSave={saveProduct}
        />
      )}
      {openCart && (
        <Cart
          initialPostcode={postcode}
          menu={menu}
          sandbox={sandbox}
          cart={cart}
          online={online}
          onClose={() => setOpenCart(false)}
          onEdit={editProduct}
          onAddDessert={(id) => {
            if (!canOrder || !desserts.some(p => p.id === id && p.available)) return;
            setCart(prev => prev.some(line => line.productId === id) ? prev :
              [...prev, { productId: id, quantity: 1, removed: [], note: "" }]);
          }}
          onDuplicate={index=>setCart(c=>[...c,{...c[index]}])}
          onQuantity={(index,quantity)=>setCart(c=>c.map((line,i)=>i===index?{...line,quantity}:line))}
          onRemove={(index) => setCart((c) => c.filter((_, i) => i !== index))}
          refresh={refresh}
        />
      )}
      {info && (
        <Dialog
          title={
            info === "about"
              ? "Nuestra pizza"
              : info === "zones"
                ? "Zona de entrega"
                : "Pablo & Luca"
          }
          onClose={() => setInfo(null)}
        >
          <div className="pl-dialog-body">
            {info === "nav" ? (
              <nav className="pl-mobile-nav">
                {builder && <a href="#pizza-mia" onClick={()=>setInfo(null)}>Pizza Mia! <ChevronRight /></a>}
                <a href="#menu" onClick={() => setInfo(null)}>
                  Menú <ChevronRight />
                </a>
                <button onClick={() => setInfo("about")}>
                  Nuestra pizza <ChevronRight />
                </button>
                <button onClick={() => setInfo("zones")}>
                  Zona de entrega <ChevronRight />
                </button>
              </nav>
            ) : info === "zones" ? (
              zoneDialog
            ) : (
              <div className="pl-about">
                <img
                  src="/media/vespa-original.webp"
                  alt="Vespa de Pablo & Luca"
                />
                <h3>Pizza artesanal en Huayacán</h3>
                <p>
                  Estiramos la masa a mano. Las pizzas saladas miden unos 30 cm y La Nocciola, 25 cm. Cada una entra al horno cuando la pides.
                </p>
                <p>
                  Elige tu pizza en el menú, revisa sus ingredientes y dinos
                  cómo la prefieres.
                </p>
                <button
                  onClick={() => {
                    setInfo(null);
                    document.getElementById("menu")?.scrollIntoView();
                  }}
                  className="pl-primary"
                >
                  Ver las pizzas <ArrowRight size={16} />
                </button>
              </div>
            )}
          </div>
        </Dialog>
      )}
    </main>
  );
}
