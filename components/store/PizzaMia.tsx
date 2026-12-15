"use client";
import { memo, useDeferredValue, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  Bookmark,
  Check,
  ChevronDown,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Share2,
  ShoppingBag,
  X,
} from "lucide-react";
import type { CartLine } from "@/lib/contracts";
import {
  miaAdjustment,
  miaIssue,
  miaName,
  miaNames,
  miaPrice,
  type MiaMenu,
  type MiaSelection,
  type MiaSide,
  type MiaTopping,
} from "@/lib/pizza-mia";
import { trackMia } from "@/lib/mia-events";
import { money } from "./utils";
import {
  emptyMia,
  folder,
  fromHash,
  layerSources,
  sideLabel,
  summary,
  validMia,
} from "./mia-composition";
import { MiaPizza } from "./MiaPizza";

const PizzaScene = memo(MiaPizza);
const MiaShare = dynamic(() => import("./MiaShare"), { ssr: false });
const categories = {
  Clásicos: ["pepperoni", "funghi", "olive"],
  Premium: ["serrano", "salmon", "tonno", "fresca"],
  Frescos: ["basil", "arugula"],
  Quesos: ["mozzarella", "fresca", "vegan"],
};
const storage = "pl.mia.favorite.1";
const sides: MiaSide[] = ["whole", "left", "right"];

export function PizzaMia({
  menu,
  editing,
  canAdd,
  save,
  cancel,
}: {
  menu: MiaMenu;
  editing?: CartLine;
  canAdd: boolean;
  save: (line: CartLine) => void;
  cancel: () => void;
}) {
  const [selection, setSelection] = useState(editing?.mia || emptyMia);
  // Precio y botones se actualizan de inmediato. Componer las capas puede ceder
  // el turno al siguiente toque, sin bloquear el carrito ni el precio actual.
  const visualSelection = useDeferredValue(selection);
  const [side, setSide] = useState<MiaSide>("whole");
  const [tab, setTab] = useState("Clásicos");
  const [message, setMessage] = useState("");
  const [visible, setVisible] = useState(false);
  const [share, setShare] = useState(false);
  const [favorite, setFavorite] = useState<MiaSelection>();
  const started = useRef(false);
  const named = useRef(false);
  const fieldRef = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLElement>(null);
  const chosen = selection.toppings;
  const safe = { ...selection, name: miaName(selection.name) };
  const price = miaPrice(menu, selection);
  const extra = miaAdjustment(menu, selection);
  const issue = miaIssue(menu, selection);
  const vegan = chosen.some((t) => t.key === "vegan");
  const saved = !!favorite && JSON.stringify(favorite) === JSON.stringify(safe);
  const tabs = Object.entries(categories).filter(([, keys]) =>
    keys.some((k) => menu.ingredients.some((i) => i.key === k)),
  );
  const active = tabs.find(([name]) => name === tab) || tabs[0];
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setVisible(true);
        trackMia("pizza_mia_viewed");
        observer.disconnect();
      }
    });
    if (root.current) observer.observe(root.current);
    if (editing) root.current?.scrollIntoView({ block: "start" });
    function load() {
      if (editing || !location.hash.startsWith("#mia-")) return;
      const value = fromHash(location.hash);
      if (value) {
        setSelection(value);
        setMessage("Combinación cargada con los precios de hoy.");
        root.current?.scrollIntoView({ block: "start" });
      } else setMessage("Enlace incompleto. Elige tus ingredientes.");
      history.replaceState(null, "", location.pathname + location.search);
    }
    load();
    window.addEventListener("hashchange", load);
    try {
      const value = JSON.parse(localStorage.getItem(storage) || "null");
      if (validMia(value)) setFavorite(value);
    } catch {
      /* Guardar es opcional. */
    }
    return () => {
      observer.disconnect();
      window.removeEventListener("hashchange", load);
    };
  }, [editing]);
  // Las miniaturas ya cargaron la primera variante. Usar sólo tiempo ocioso
  // para el resto de la categoría visible y respetar el ahorro de datos.
  const activeKeys = active?.[1];
  useEffect(() => {
    if (!visible || !activeKeys) return;
    const connection = (navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }).connection;
    if (connection?.saveData || connection?.effectiveType?.includes("2g")) return;
    const warm = () => {
      if (document.hidden) return;
      for (const option of menu.ingredients) {
        if (!activeKeys.includes(option.key) || !(option.available || option.halfAvailable)) continue;
        for (const url of layerSources(option).slice(1)) {
          const image = new Image();
          image.fetchPriority = "low";
          image.decoding = "async";
          image.src = url;
          void image.decode().catch(() => {});
        }
      }
    };
    if (typeof window.requestIdleCallback === "function") {
      const task = window.requestIdleCallback(warm);
      return () => window.cancelIdleCallback(task);
    }
    const timer = window.setTimeout(warm, 120);
    return () => window.clearTimeout(timer);
  }, [visible, activeKeys, menu.ingredients]);
  useEffect(() => {
    if (!menu.halves) setSide("whole");
  }, [menu.halves]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 3700);
    return () => window.clearTimeout(timer);
  }, [message]);
  function begin() {
    setMessage("");
    if (!started.current) {
      started.current = true;
      trackMia("pizza_mia_started");
    }
  }
  function replace(t: MiaTopping, quantity: number) {
    begin();
    const remaining = chosen.filter((item) => item !== t);
    const updated = {
      ...selection,
      toppings: quantity ? [...remaining, { ...t, quantity }] : remaining,
    };
    const error = miaIssue(menu, updated);
    const adding = quantity > (chosen.includes(t) ? t.quantity : 0);
    if (error && adding) {
      setMessage(error);
      return;
    }
    trackMia(adding ? "ingredient_added" : "ingredient_removed", t.key);
    setSelection(updated);
  }
  function remember() {
    try {
      if (saved) {
        localStorage.removeItem(storage);
        setFavorite(undefined);
        setMessage("Se quitó de este dispositivo.");
      } else {
        localStorage.setItem(storage, JSON.stringify(safe));
        setFavorite(safe);
        setMessage("Guardada en este dispositivo.");
      }
    } catch {
      setMessage("El navegador no permite guardar. Puedes copiar el enlace.");
    }
  }
  function add() {
    if (issue || !canAdd) return;
    begin();
    named.current = false;
    save({
      productId: menu.productId,
      quantity: editing?.quantity || 1,
      removed: [],
      note: "",
      mia: safe,
    });
    trackMia("pizza_mia_added_to_cart");
  }
  const Title = menu.hero ? "h1" : "h2";
  const field = (
    <label className="mia-name">
      <Pencil size={17} />
      <input
        ref={fieldRef}
        aria-label="Nombre de tu pizza"
        placeholder="Ponle un nombre (opcional)"
        maxLength={32}
        value={selection.name}
        onChange={(e) => {
          begin();
          setSelection({ ...selection, name: e.target.value });
        }}
        onBlur={() => {
          setSelection((v) => ({ ...v, name: miaName(v.name) }));
          if (safe.name && !named.current) {
            named.current = true;
            trackMia("pizza_named");
          }
        }}
      />
      {selection.name && <small>{selection.name.length}/32</small>}
    </label>
  );
  const clear = () => {
    setSelection(emptyMia);
    setSide("whole");
    setMessage("");
    setTab("Clásicos");
  };
  return (
    <section
      id="pizza-mia"
      ref={root}
      className="mia"
      aria-labelledby="mia-title"
    >
      <div className="mia-inner">
        <div className="mia-scene">
          <Title id="mia-title">
            {menu.title === "PIZZA MIA!" ? (
              <>
                PIZZA <em>MIA!</em>
              </>
            ) : (
              menu.title
            )}
          </Title>
          <p>{menu.subtitle}</p>
          <div className="mia-board">
            <PizzaScene menu={menu} selection={visualSelection} side={side} />
            <img
              className="mia-friends"
              src={folder + "hermanos.webp"}
              alt="Pablo y Luca"
              width={48}
              height={59}
            />
            <div className="mia-tools">
              <button
                aria-label="Compartir pizza"
                title="Compartir pizza"
                onClick={() => setShare(true)}
              >
                <Share2 />
              </button>
              <button
                aria-label={
                  saved
                    ? "Olvidar pizza guardada"
                    : "Guardar pizza en este dispositivo"
                }
                aria-pressed={saved}
                title={saved ? "Olvidar pizza" : "Guardar en este dispositivo"}
                onClick={remember}
              >
                <Bookmark fill={saved ? "currentColor" : "none"} />
              </button>
              <button
                disabled={!chosen.length && !selection.name}
                aria-label="Empezar de nuevo"
                title="Empezar de nuevo"
                onClick={clear}
              >
                <RotateCcw />
              </button>
            </div>
          </div>
          <div className="mia-caption">
            <b>{safe.name || "Base Margherita"}</b>
            {menu.names && (
              <button
                className="mia-to-name"
                aria-label="Ponle nombre"
                onClick={() => {
                  fieldRef.current?.focus({ preventScroll: true });
                  fieldRef.current?.scrollIntoView({ block: "center" });
                }}
              >
                <Pencil size={13} />
              </button>
            )}
            <span>
              Tomate, {vegan ? "queso vegano" : "mozzarella"} y albahaca
            </span>
          </div>
        </div>
        <div className="mia-panel">
          <div className="mia-intro">
            <div>
              <h2>{editing ? "Edita tu pizza" : "Arma tu pizza"}</h2>
              <p>Tú eliges. Nosotros la hacemos.</p>
            </div>
            <img
              src={folder + "hermanos.webp"}
              width={65}
              height={79}
              alt="Pablo y Luca"
            />
          </div>
          {menu.halves && (
            <div
              className="mia-sides"
              role="group"
              aria-label="Dónde agregar ingredientes"
            >
              {sides.map((s) => (
                <button
                  key={s}
                  aria-pressed={side === s}
                  onClick={() => {
                    begin();
                    if (side === "whole" && s !== "whole")
                      trackMia("half_and_half_enabled");
                    setSide(s);
                  }}
                >
                  <i data-fill={s} />
                  {sideLabel[s]}
                </button>
              ))}
            </div>
          )}
          <div
            className="mia-tabs"
            role="group"
            aria-label="Categorías de ingredientes"
          >
            {tabs.map(([name, keys]) => (
              <button
                key={name}
                aria-pressed={active[0] === name}
                onClick={() => {
                  begin();
                  setTab(name);
                }}
              >
                {name}
                {chosen.some((t) => keys.includes(t.key)) && <i />}
              </button>
            ))}
          </div>
          <div className="mia-options">
            {active &&
              [
                ...(active[1].includes("basil")
                  ? ["basil"]
                  : active[1].includes("mozzarella")
                    ? ["mozzarella"]
                    : []),
                ...menu.ingredients
                  .filter((i) => active[1].includes(i.key))
                  .map((i) => i.key),
              ].map((key) => {
                const option = menu.ingredients.find((i) => i.key === key);
                const included = !option;
                const current = chosen.find(
                  (t) => t.key === key && t.side === side,
                );
                const whole = chosen.find(
                  (t) => t.key === key && t.side === "whole",
                );
                const selected = current || whole;
                const split = side !== "whole";
                const unavailable =
                  option && !(split ? option.halfAvailable : option.available);
                const swap = key === "vegan" && split;
                const removeVegan = key === "mozzarella" && vegan;
                const status = included
                  ? removeVegan
                    ? "Restaurar"
                    : "Incluida"
                  : swap
                    ? "Solo completa"
                    : unavailable
                      ? "Temporalmente agotado"
                      : "+" + money(split ? option.halfPrice : option.price);
                return (
                  <div
                    key={key}
                    className="mia-option"
                    data-selected={!!selected}
                  >
                    <button
                      disabled={
                        included
                          ? !removeVegan
                          : !!(unavailable && !current) || (!!whole && split)
                      }
                      aria-label={miaNames[key] + " · " + status}
                      aria-pressed={!!selected || (included && !removeVegan)}
                      onClick={() => {
                        if (removeVegan)
                          replace(
                            chosen.find((t) => t.key === "vegan")!,
                            0,
                          );
                        else if (current) replace(current, 0);
                        else replace({ key, side, quantity: 1 }, 1);
                      }}
                    >
                      <img
                        src={option?.asset || folder + key + ".webp"}
                        alt=""
                        width={78}
                        height={78}
                        draggable={false}
                      />
                      <b>{miaNames[key]}</b>
                      <span>{status}</span>
                      {!included && !unavailable && (
                        <i>{selected ? <Check /> : <Plus />}</i>
                      )}
                    </button>
                    {current && option && option.maxQuantity > 1 && (
                      <button
                        className="mia-more"
                        aria-label={
                          (current.quantity === 1 ? "Duplicar " : "Reducir ") +
                          option.name
                        }
                        onClick={() =>
                          replace(current, current.quantity === 1 ? 2 : 1)
                        }
                      >
                        {current.quantity}×{" "}
                        {current.quantity === 1 ? (
                          <Plus size={12} />
                        ) : (
                          <Minus size={12} />
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            {!active && <p>Hoy solo está disponible la base.</p>}
          </div>
          <div className="mia-summary" aria-live="polite">
            {active &&
              menu.ingredients.some(
                (i) =>
                  active[1].includes(i.key) &&
                  i.key !== "vegan" &&
                  !(side === "whole" ? i.available : i.halfAvailable),
              ) &&
              menu.ingredients
                .filter(
                  (i) =>
                    i.key !== "vegan" &&
                    (side === "whole" ? i.available : i.halfAvailable) &&
                    !chosen.some((t) => t.key === i.key),
                )
                .slice(0, 1)
                .map((i) => (
                  <button
                    key={i.key}
                    onClick={() =>
                      replace({ key: i.key, side, quantity: 1 }, 1)
                    }
                  >
                    Prueba {i.name} +
                    {money(side === "whole" ? i.price : i.halfPrice)}
                  </button>
                ))}
            {!chosen.length && (
              <span>
                Elige hasta {menu.maxToppings} extras
                {menu.halves ? " por lado" : ""}.
              </span>
            )}
            {chosen.map((t) => (
              <button
                key={t.side + t.key}
                onClick={() => replace(t, 0)}
                aria-label={"Quitar " + summary(t)}
              >
                {summary(t)}
                <X size={13} />
              </button>
            ))}
          </div>
          {menu.names && field}
          {favorite && !saved && (
            <button
              className="mia-favorite"
              onClick={() => {
                begin();
                setSelection(favorite);
                setSide("whole");
                root.current?.scrollIntoView();
              }}
            >
              <Bookmark size={14} /> Recuperar{" "}
              {favorite.name || "mi pizza guardada"}
            </button>
          )}
          {editing && (
            <button className="mia-favorite" onClick={cancel}>
              Cancelar edición
            </button>
          )}
          <div className="mia-buy">
            {(issue || message) && (
              <small role="status">
                {issue || message}{" "}
                {issue && <button onClick={clear}>Restablecer</button>}
              </small>
            )}

            <div>
              <div className="mia-total" aria-live="polite">
                <span>
                  {editing && editing.quantity > 1
                    ? editing.quantity + " pizzas"
                    : "Total"}{" "}
                  · MXN
                </span>
                <strong>{money(price * (editing?.quantity || 1))}</strong>
              </div>
              <button
                className="mia-add"
                disabled={!canAdd || !!issue}
                onClick={add}
              >
                <ShoppingBag size={19} />
                {!canAdd
                  ? "Pedidos cerrados"
                  : editing
                    ? "Guardar cambios"
                    : menu.cta}
              </button>
            </div>
            <div className="mia-bottom">
              {extra > 0 && (
                <small>Ajuste por especialidad +{money(extra)}</small>
              )}
              <a href="#menu">
                Ver nuestras especialidades <ChevronDown size={15} />
              </a>
            </div>
          </div>
        </div>
      </div>
      {share && (
        <MiaShare menu={menu} selection={safe} close={() => setShare(false)} />
      )}
    </section>
  );
}
