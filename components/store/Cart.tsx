"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CreditCard,
  Pencil,
  ShoppingBag,
  Store,
  Trash2,
  Truck,
} from "lucide-react";
import type {
  CartLine,
  CheckoutInput,
  CheckoutResult,
  Menu,
  Mode,
  Tracking,
} from "@/lib/contracts";
import { isDolce, NOCCIOLA_ID } from "@/lib/dolci";
import { DessertOffer } from "./Dolci";
import { trackMia } from "@/lib/mia-events";
import { miaIssue } from "@/lib/pizza-mia";
import { summary } from "./mia-composition";
import { MiaPizza } from "./MiaPizza";
import { Dialog } from "./Dialog";
import { checkoutSession, trackCheckout } from "@/lib/checkout-analytics";
import "./guest.css";
import { linePrice, cartQuote, money, requestJson } from "./utils";

const blank = {
  name: "", phone: "", email: "", address: "", exterior: "", interior: "",
  references: "", notes: "",
};
type Profile = Partial<typeof blank> & { mode: Mode; zoneId?: string; postcode?: string };

interface Props {
  initialPostcode: string;
  menu: Menu;
  cart: CartLine[];
  onClose: () => void;
  onDuplicate: (index: number)=>void;
  onQuantity: (index:number,quantity:number)=>void;
  onEdit: (index: number) => void;
  onAddDessert: (id: string) => void;
  onRemove: (index: number) => void;
  sandbox: boolean;
  refresh: () => void;
  online: boolean;
}
export function Cart({
  initialPostcode,
  menu,
  cart,
  onClose,
  onAddDessert,
  onEdit, onDuplicate, onQuantity,
  onRemove,
  sandbox,
  refresh,
  online,
}: Props) {
  const [step, setStep] = useState<"cart" | "checkout">("cart");
  const [offerDessert, setOfferDessert] = useState(false);
  const [mode, setMode] = useState<Mode>(
    menu.settings.pickup ? "pickup" : "delivery",
  );
  const [postcode, setPostcode] = useState(initialPostcode);
  const [contact, setContact] = useState(blank);
  const [saved, setSaved] = useState(false);
  const [remember, setRemember] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const [privateMode, setPrivateMode] = useState(false);
  const edited = useRef(false);
  const submitting = useRef(false);
  const checkoutKey = useRef<{fingerprint:string; key:string; since:number} | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const field = (name: keyof typeof blank) => ({
    name, value: contact[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      edited.current = true;
      setContact({ ...contact, [name]: e.target.value });
    },
  });
  const [zoneChoice, setZoneChoice] = useState("");
  const [promo, setPromo] = useState("");
  const [code, setCode] = useState("");
  const [couponMsg, setCouponMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const zones = menu.zones.filter(
    (z) => z.enabled && z.postcodes.includes(postcode.trim()),
  );
  const zone =
    zones.find((z) => z.id === zoneChoice) ??
    (zones.length === 1 ? zones[0] : undefined);
  const fee = mode === "delivery" ? (zone?.fee ?? 0) : 0;
  const quote = cartQuote(menu, cart, promo, fee);
  const validMode =
    mode === "pickup"
      ? menu.settings.pickup
      : menu.settings.delivery && menu.zones.some((z) => z.enabled);
  const invalid = cart.some((line) => {
    if(line.mia) return !menu.mia || !!miaIssue(menu.mia,line.mia);
    const product = menu.products.find((p) => p.id === line.productId);
    return (
      !product?.available ||
      (line.cheese
        ? !product.veganAvailable
        : product.standardAvailable === false) ||
      line.removed.some((i) => !product.removable.includes(i))
    );
  });
  const delivery = menu.settings.delivery && menu.zones.some((z) => z.enabled);
  const aqua = menu.zones.find(z =>
    z.enabled && /\baqua\b/i.test(z.name) && z.postcodes.length === 1 && /^\d{5}$/.test(z.postcodes[0]),
  );
  useEffect(() => {
    if ((navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl) {
      setPrivateMode(true);
      return;
    }
    const abort = new AbortController();
    requestJson<Profile | null>("/api/checkout/perfil", { signal: abort.signal })
      .then(profile => {
        if (!profile || abort.signal.aborted) return;
        setSaved(true);
        if (edited.current || submitting.current) return;
        const { mode: preferred, postcode: cp, zoneId, ...values } = profile;
        setContact({ ...blank, ...values });
        if (preferred === "delivery" && delivery) {
          setMode("delivery");
          setPostcode(cp ?? "");
          setZoneChoice(zoneId ?? "");
        }
      })
      .catch(() => { /* La compra como invitado sigue disponible. */ });
    return () => abort.abort();
  }, [delivery]);
  useEffect(() => { pane.current?.closest("dialog")?.scrollTo(0, 0); }, [step]);

  async function forget() {
    setForgetting(true);
    try {
      await requestJson("/api/checkout/perfil", { method: "DELETE" });
      edited.current = true;
      setSaved(false);
      setContact(blank);
      setRemember(false);
      setZoneChoice("");
      setPostcode("");
      setError("");
    } catch {
      setError("No pudimos borrar los datos guardados en este dispositivo. Inténtalo de nuevo.");
    } finally {
      setForgetting(false);
    }
  }
  const blocked =
    (!!menu.paymentNotice && step === "checkout") ||
    !menu.settings.open ||
    menu.settings.directEnabled === false ||
    !cart.length ||
    invalid ||
    !online ||
    (!menu.settings.pickup && !delivery);
  const dessert = menu.products.find(p =>
    p.id === NOCCIOLA_ID && isDolce(p) && !p.archived && p.available && p.standardAvailable !== false,
  );
  const canOfferDessert = !!dessert && !blocked && !menu.paymentNotice &&
    cart.reduce((sum, line) => sum + line.quantity, 0) < 50 &&
    !cart.some(line => menu.products.some(p => p.id === line.productId && isDolce(p)));

  // Si se agota durante la oferta, continuar sin interrumpir el formulario al reponerla.
  useEffect(() => {
    if (!canOfferDessert) setOfferDessert(false);
  }, [canOfferDessert]);

  function applyPromo() {
    const active = cartQuote(menu, cart, code, fee).promotion;
    setPromo(active ? active.code : "");
    setCouponMsg(
      active
        ? `Aplicado · ${active.percent}% de descuento`
        : "Código no disponible.",
    );
  }
  async function checkout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || forgetting || busy || blocked || !validMode || (mode === "delivery" && !zone)) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    const fields = new FormData(event.currentTarget);
    const value = (key: string) => String(fields.get(key) ?? "").trim();
    const input: CheckoutInput = {
      expectedTotal: quote.total,
      items: cart,
      name: value("name"),
      phone: value("phone"),
      email: value("email") || undefined,
      mode,
      notes: value("notes"),
      promoCode: promo || undefined,
      ...(mode === "delivery"
        ? {
            address: [
              value("address"),
              "Ext. " + value("exterior"),
              value("interior") && "Int. " + value("interior"),
            ]
              .filter(Boolean)
              .join(", "),
            postcode: postcode.trim(),
            zoneId: zone?.id,
            references: value("references"),
          }
        : {}),
    };
    try {
      const hashArray = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(JSON.stringify(input)),
      );
      const fingerprint = Array.from(new Uint8Array(hashArray))
        .map((v) => v.toString(16).padStart(2, "0"))
        .join("");
      // Recupera un cobro previo de este mismo carrito si el cliente cerró la confirmación.
      let prior: { token: string; cart: string } | null = null;
      try {
        prior = JSON.parse(
          sessionStorage.getItem("pl:submitted-cart") || "null",
        );
      } catch {
        /* El almacenamiento es opcional. */
      }
      if (
        prior?.cart === JSON.stringify(cart) &&
        /^[\w-]{43}$/.test(prior.token)
      ) {
        const check = await fetch("/api/track/" + prior.token, {
          cache: "no-store",
        });
        if (!check.ok && check.status !== 404)
          throw new Error(
            "Comprueba tu pedido anterior antes de volver a pagar.",
          );
        const status: Tracking | null = check.ok ? await check.json() : null;
        if (
          status &&
          (status.paid > 0 ||
            (status.attempt &&
              ["processing", "pending", "disputed"].includes(
                status.paymentStatus,
              )))
        ) {
          window.location.assign((status.flow === "pro" && !status.paymentId && status.status === "pending" ? "/pago/" : "/seguimiento/") + prior.token);
          return;
        }
      }
      const cached = checkoutKey.current;
      let key: string = cached && cached.fingerprint === fingerprint && Date.now() - cached.since < 900000
        ? cached.key : crypto.randomUUID();
      try {
        const previous = JSON.parse(
          sessionStorage.getItem("pl:pending-checkout") || "null",
        );
        if (
          previous?.fingerprint === fingerprint &&
          typeof previous.key === "string" &&
          Date.now() - previous.since < 15 * 60000
        )
          key = previous.key;
        checkoutKey.current = { fingerprint, key, since: previous?.key === key ? previous.since : Date.now() };
        sessionStorage.setItem("pl:pending-checkout", JSON.stringify(checkoutKey.current));
      } catch {
        checkoutKey.current = {fingerprint, key, since: cached?.key === key ? cached.since : Date.now()};
      }
      const result = await requestJson<CheckoutResult & { paymentUrl: string }>(
        "/api/checkout",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": key,
            "X-PL-Checkout": checkoutSession(),
            ...(remember && !privateMode ? { "X-PL-Remember": "1" } : {}),
          },
          body: JSON.stringify(input),
        },
      );
      if (!result.paymentUrl)
        throw new Error("Aún no pudimos abrir el pago. Vuelve a intentar.");
      try {
        sessionStorage.setItem(
          "pl:submitted-cart",
          JSON.stringify({ token: result.token, cart: JSON.stringify(cart) }),
        );
      } catch {
        /* The payment flow is independent of storage. */
      }
      window.location.assign(result.paymentUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos iniciar el pago.");
      refresh();
      submitting.current = false;
      setBusy(false);
    }
  }
  if (offerDessert && canOfferDessert && dessert) {
    return (
      <DessertOffer product={dessert}
        onContinue={() => setOfferDessert(false)}
        onAdd={() => {
          onAddDessert(dessert.id);
          setOfferDessert(false);
        }}
      />
    );
  }
  const total = (
    <div className="pl-total" aria-live="polite">
      <dt>{delivery && (step === "cart" || (mode === "delivery" && !zone))
        ? "Total antes de envío" : "Total"}</dt>
      <dd><small>MXN</small>{money(step === "cart" ? quote.total - fee : quote.total)}</dd>
    </div>
  );
  const totals = (
    <dl className="pl-totals">
      <div>
        <dt>Subtotal</dt>
        <dd>{money(quote.subtotal)}</dd>
      </div>
      <div>
        <dt>
          {step === "cart"
            ? "Envío"
            : mode === "pickup"
              ? "Recolección"
              : "Envío"}
        </dt>
        <dd>
          {step === "cart"
            ? delivery
              ? "Se calcula en entrega"
              : "$0"
            : mode === "delivery" && !zone
              ? "Por calcular"
              : fee ? money(fee) : "Gratis"}
        </dd>
      </div>
      {quote.discount > 0 && (
        <div>
          <dt>Descuento</dt>
          <dd>−{money(quote.discount)}</dd>
        </div>
      )}
      {step === "cart" && total}
    </dl>
  );
  return (
    <Dialog
      title={step === "checkout" ? "Entrega y pago" : "Tu carrito"}
      onClose={() => {
        if (!busy) onClose();
      }}
      variant="side"
    >
      <div className="pl-dialog-body pl-guest" ref={pane}>
        {!cart.length ? (
          <div className="pl-empty">
            <ShoppingBag size={42} />
            <h3>Tu carrito está vacío</h3>
            <p>Elige una pizza del menú para empezar.</p>
            <button className="pl-primary" onClick={onClose}>
              Explorar el menú
            </button>
          </div>
        ) : (
          <>
            {!!menu.settings.minimumWeb && <p>Pedido mínimo después de descuentos · {money(menu.settings.minimumWeb)} MXN, antes del envío.</p>}
            {step === "cart" ? (
              <>
                <ul className="pl-cart-lines">
                  {cart.map((line, i) => {
                    const product = menu.products.find(
                      (p) => p.id === line.productId,
                    );
                    return (
                      <li key={i}>
                        {line.mia && menu.mia ? <MiaPizza small menu={menu.mia} selection={line.mia}/> : product && <img src={product.image} alt="" />}
                        <div>
                          <h3>
                            {line.quantity} ×{" "}
                            {line.mia ? (line.mia.name || "PIZZA MIA") : product?.name ?? "Producto retirado"}
                          </h3>
                          {line.mia && <>
                            <p>{line.mia.name && "PIZZA MIA · "}{line.mia.toppings.map(summary).join(", ") || "Base Margherita"}</p>
                            {(!menu.mia || miaIssue(menu.mia,line.mia)) && <p className="pl-danger">{menu.mia?miaIssue(menu.mia,line.mia):"PIZZA MIA no está disponible."}</p>}
                            <div className="mia-quantity">
                              <button aria-label="Reducir cantidad" disabled={line.quantity===1} onClick={()=>onQuantity(i,line.quantity-1)}>−</button>
                              {line.quantity}
                              <button aria-label="Aumentar cantidad" disabled={line.quantity>=50} onClick={()=>onQuantity(i,line.quantity+1)}>+</button>
                              <button disabled={cart.length>=50} onClick={()=>onDuplicate(i)}>Duplicar</button>
                            </div>
                          </>}
                          {line.cheese && (
                            <p>
                              Queso vegano +
                              {money(menu.settings.veganSurcharge ?? 0)}
                            </p>
                          )}
                          {line.removed.length > 0 && (
                            <p>Sin {line.removed.join(", ")}</p>
                          )}
                          {line.note && <p>{line.note}</p>}
                          {!line.mia && !product?.available && (
                            <p className="pl-danger">Ya no está disponible.</p>
                          )}
                          <div className="pl-line-actions">
                            {product && (!line.mia || menu.mia) && (
                              <button
                                onClick={() => onEdit(i)}
                                aria-label={`Editar ${line.mia ? line.mia.name || "PIZZA MIA" : product.name}`}
                              >
                                <Pencil size={13} />
                                Editar
                              </button>
                            )}
                            <button
                              aria-label={`Eliminar ${line.mia ? line.mia.name || "PIZZA MIA" : product?.name ?? "pizza"}`}
                              onClick={() => onRemove(i)}
                            >
                              <Trash2 size={13} />
                              Eliminar
                            </button>
                          </div>
                        </div>
                        <strong>
                          {money(linePrice(menu, line) * line.quantity)}
                        </strong>
                      </li>
                    );
                  })}
                </ul>
                <details className="pl-promo">
                  <summary>¿Tienes un código de promoción?</summary>
                  <div>
                    <input
                      aria-label="Código de promoción"
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      maxLength={48}
                    />
                    <button type="button" onClick={applyPromo}>
                      Aplicar
                    </button>
                  </div>
                  {couponMsg && <p role="status">{couponMsg}</p>}
                </details>
                {totals}
                <button
                  className="pl-primary pl-wide"
                  disabled={blocked}
                  onClick={() => {
                    trackCheckout("checkout_started");
                    setOfferDessert(canOfferDessert);
                    if (cart.some(l=>l.mia)) trackMia("pizza_mia_checkout_started");
                    setStep("checkout");
                    setError("");
                  }}
                >
                  Continuar a entrega <ArrowRight size={17} />
                </button>
              </>
            ) : (
              <form onSubmit={checkout} className="pl-checkout">
                <button
                  className="pl-back"
                  type="button"
                  disabled={busy}
                  onClick={() => setStep("cart")}
                >
                  <ArrowLeft size={14} />
                  Volver al carrito
                </button>
                <details className="pl-checkout-items">
                  <summary>
                    Ver pizzas y personalizaciones (
                    {cart.reduce((sum, line) => sum + line.quantity, 0)})
                  </summary>
                  <ul className="pl-cart-lines">
                    {cart.map((line, index) => {
                      const product = menu.products.find(
                        (p) => p.id === line.productId,
                      );
                      return (
                        <li key={index}>
                          {line.mia && menu.mia ? <MiaPizza small menu={menu.mia} selection={line.mia}/> : product && <img src={product.image} alt="" />}
                          <div>
                            <h3>
                              {line.quantity} × {line.mia ? line.mia.name || "PIZZA MIA" : product?.name}
                            </h3>
                            {line.mia && <p>{line.mia.toppings.map(summary).join(", ") || "Base Margherita"}</p>}
                            {line.cheese && (
                              <p>
                                Queso vegano +
                                {money(menu.settings.veganSurcharge ?? 0)}
                              </p>
                            )}
                            {line.removed.length > 0 && (
                              <p>Sin {line.removed.join(", ")}</p>
                            )}
                            {line.note && <p>{line.note}</p>}
                          </div>
                          <strong>
                            {money(linePrice(menu, line) * line.quantity)}
                          </strong>
                        </li>
                      );
                    })}
                  </ul>
                </details>
                <fieldset className="pl-modes">
                  <legend>¿Cómo quieres recibir tu pedido?</legend>
                  {menu.settings.pickup && (
                    <button
                      type="button"
                      className={mode === "pickup" ? "selected" : ""}
                      aria-pressed={mode === "pickup"}
                      onClick={() => {edited.current = true; setMode("pickup");}}
                    >
                      <Store />
                      Recolección{mode === "pickup" && <Check size={14} />}
                    </button>
                  )}
                  {delivery && (
                    <button
                      type="button"
                      className={mode === "delivery" ? "selected" : ""}
                      aria-pressed={mode === "delivery"}
                      onClick={() => {edited.current = true; setMode("delivery");}}
                    >
                      <Truck />A domicilio
                      {mode === "delivery" && <Check size={14} />}
                    </button>
                  )}
                </fieldset>
                <p className="pl-service">
                  {mode === "pickup" && menu.settings.pickupLocation && <>Recoge en {menu.settings.pickupLocation} · </>}
                  {mode === "pickup" ? "Recolección" : "Entrega"}
                  {!!(mode === "pickup" ? menu.settings.pickupMinutes : menu.settings.deliveryMinutes) &&
                    <> en {mode === "pickup" ? menu.settings.pickupMinutes : menu.settings.deliveryMinutes} min aprox.</>}
                </p>
                {saved && (
                  <div className="pl-saved">
                    <span>Revisa o edita tus datos.</span>
                    <button type="button" disabled={busy || forgetting} onClick={forget}>
                      Olvidar mis datos
                    </button>
                  </div>
                )}
                <div className="pl-field-pair">
                  <label className="pl-field">
                    Nombre
                    <input {...field("name")} required autoComplete="name" minLength={2} maxLength={100} />
                  </label>
                  <label className="pl-field">
                    Teléfono
                    <input {...field("phone")} required type="tel" autoComplete="tel" minLength={8} maxLength={22} />
                  </label>
                </div>
                {mode === "delivery" && (
                  <>
                    <div className="pl-coverage">
                      <label className="pl-field">
                        Código postal
                        <input required autoComplete="postal-code" value={postcode} inputMode="numeric"
                          pattern="[0-9]{5}" maxLength={5}
                          onChange={e => {
                            edited.current = true;
                            setPostcode(e.target.value.replace(/\D/g, ""));
                            setZoneChoice("");
                          }} />
                      </label>
                      {aqua && (
                        <button type="button" aria-pressed={zone?.id === aqua.id}
                          onClick={() => {
                            edited.current = true;
                            setZoneChoice(aqua.id);
                            setPostcode(aqua.postcodes[0]);
                          }}>
                          <Truck size={17} /> Dentro de Aqua
                        </button>
                      )}
                    </div>
                    {postcode.length === 5 && (
                      zones.length === 0 ? (
                        <p className="pl-danger" role="status">Este código postal está fuera de cobertura.</p>
                      ) : zones.length > 1 && (
                        <label className="pl-field">
                          Zona de entrega
                          <select required value={zoneChoice}
                            onChange={e => { edited.current = true; setZoneChoice(e.target.value); }}>
                            <option value="">Selecciona tu zona</option>
                            {zones.map(z => (
                              <option key={z.id} value={z.id}>{z.name} · {money(z.fee)}</option>
                            ))}
                          </select>
                        </label>
                      )
                    )}
                    {zone && <p className="pl-service" role="status">{zone.name} · {fee ? "Envío " + money(fee) : "Envío gratis"}</p>}
                    <label className="pl-field">
                      Dirección
                      <input {...field("address")} required minLength={5} autoComplete="address-line1"
                        maxLength={250} placeholder={zone?.id === aqua?.id && aqua ? "Calle o privada" : "Calle y colonia"} />
                    </label>
                    <div className="pl-field-pair">
                      <label className="pl-field">
                        Número exterior
                        <input {...field("exterior")} required maxLength={20} />
                      </label>
                      <label className="pl-field">
                        Torre o depto. <span>Opcional</span>
                        <input {...field("interior")} autoComplete="address-line2" maxLength={20} />
                      </label>
                    </div>
                    <label className="pl-field">
                      Referencias de entrega <span>Opcional</span>
                      <input {...field("references")} maxLength={250} />
                    </label>
                  </>
                )}
                <label className="pl-field">
                  Correo para recibir el comprobante <span>(opcional)</span>
                  <input {...field("email")} type="email" autoComplete="email" maxLength={180} />
                </label>
                <details className="pl-order-notes">
                  <summary>Añadir una nota al pedido</summary>
                  <label className="pl-field">
                    Notas del pedido <span>Opcional</span>
                    <textarea {...field("notes")} rows={2} maxLength={300} />
                  </label>
                </details>
                {!privateMode && (
                  <label className="pl-remember">
                    <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />
                    <span>{saved ? "Actualizar" : "Recordar"} mis datos de contacto{mode === "delivery" && " y dirección"} en este dispositivo durante 30 días</span>
                  </label>
                )}
                {totals}
                {sandbox && <small>Pedido de prueba en sandbox.</small>}
                <div className="pl-pay-bar">
                  {error && <p className="pl-danger" role="alert">{error}</p>}
                  <dl className="pl-totals">{total}</dl>
                  <button
                  className="pl-primary pl-wide"
                  disabled={
                    blocked ||
                    forgetting ||
                    busy ||
                    quote.subtotal - quote.discount < (menu.settings.minimumWeb ?? 0) ||
                    !validMode ||
                    (mode === "delivery" && !zone)
                  }
                >
                  <CreditCard size={17} />
                  {busy
                    ? "Preparando pago…"
                    : sandbox
                      ? "Continuar al pago de prueba"
                      : "Continuar al pago"}
                  </button>
                </div>
              </form>
            )}
            {blocked && (
              <p className="pl-danger" role="status">
                {!online
                  ? "Sin conexión. Recupera la red para continuar."
                  : !menu.settings.open
                    ? "La cocina está cerrada. Conservaremos tu carrito."
                    : menu.paymentNotice && step === "checkout" ? menu.paymentNotice
                    : menu.settings.directEnabled === false
                      ? "El canal de pedidos directos está cerrado."
                      : invalid
                        ? "Revisa los productos que cambiaron antes de continuar."
                        : "La cocina todavía no tiene modalidades de entrega activas."}
              </p>
            )}

          </>
        )}
      </div>
    </Dialog>
  );
}
