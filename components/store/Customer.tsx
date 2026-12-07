"use client";
import { useState } from "react";
import {
  Check,
  MapPin,
  RotateCcw,
  UserRound,
  LogOut,
  Plus,
  Trash2,
} from "lucide-react";
import type { Address, CustomerProfile } from "@/lib/customer";
import type { CartLine, Menu } from "@/lib/contracts";
import { Dialog } from "./Dialog";
import { linePrice, requestJson, statusNames } from "./utils";

export function customerAction<T>(data: object) {
  return requestJson<T>("/api/customer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function Invitation({ close }: { close: () => void }) {
  return (
    <Dialog title="¡Qué gusto tenerte de vuelta!" onClose={close}>
      <div className="pl-dialog-body pl-return">
        <img src="/media/vespa-original.webp" alt="Vespa de Pablo & Luca" />
        <p>Guarda tus datos y ordena todavía más rápido la próxima vez.</p>
        <ul>
          <li>
            <UserRound />
            Tus datos siempre listos.
          </li>
          <li>
            <MapPin />
            Guarda tus direcciones.
          </li>
          <li>
            <RotateCcw />
            Vuelve a ordenar tus pizzas favoritas.
          </li>
        </ul>
        <form action="/api/customer/login" method="post">
          <button className="pl-primary">Continuar con Google</button>
        </form>
        <button className="pl-text-action" onClick={close}>
          Ahora no, seguir ordenando
        </button>
        <small>
          Si coincide el correo verificado, vincularemos la compra que guardaste
          en este dispositivo.
        </small>
      </div>
    </Dialog>
  );
}

const empty: Address = {
  address: "",
  exterior: "",
  interior: "",
  postcode: "",
  references: "",
};
const fields = [
  ["address", "Calle y colonia", 250],
  ["exterior", "Número exterior", 20],
  ["interior", "Interior (opcional)", 20],
  ["postcode", "Código postal", 5],
  ["references", "Referencias de entrega (opcional)", 250],
] as const;
export function Profile({
  profile,
  close,
  onSave,
  onReorder,
  hasCart,
}: {
  profile: CustomerProfile;
  close: () => void;
  onSave: (next: CustomerProfile | null) => void;
  onReorder: (items: CartLine[], menu: Menu) => void;
  hasCart: boolean;
}) {
  const [addresses, setAddresses] = useState(profile.addresses);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [section, setSection] = useState("Mis datos");
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }
  async function repeat(id: string) {
    if (
      hasCart &&
      !window.confirm("¿Reemplazar tu carrito actual por estas pizzas?")
    )
      return;
    const { cart, subtotal } = await customerAction<{
      cart: CartLine[];
      subtotal: number;
    }>({ action: "reorder", id });
    const menu = await requestJson<Menu>("/api/menu");
    if (
      cart.reduce((n, x) => n + linePrice(menu, x) * x.quantity, 0) !== subtotal
    )
      throw Error("El precio cambió. Vuelve a intentarlo.");
    onReorder(cart, menu);
  }
  return (
    <Dialog title="Mi perfil" variant="side" onClose={close}>
      <div className="pl-dialog-body pl-profile">
        <div className="pl-profile-tabs">
          {["Mis datos", "Mis direcciones", "Mis pedidos"].map((label) => (
            <button
              key={label}
              aria-pressed={section === label}
              onClick={() => {
                setSection(label);
                setMessage("");
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <form
          hidden={section === "Mis pedidos"}
          onSubmit={(e) => {
            e.preventDefault();
            const values = new FormData(e.currentTarget);
            void run(async () => {
              const next = await customerAction<CustomerProfile>({
                action: "save",
                data: {
                  name: values.get("name"),
                  phone: values.get("phone"),
                  addresses,
                },
              });
              onSave(next);
              setAddresses(next.addresses);
              setMessage("Datos guardados.");
            });
          }}
          onInvalid={(e) => {
            const input = e.target as HTMLInputElement;
            setSection(input.name ? "Mis datos" : "Mis direcciones");
            requestAnimationFrame(() => input.focus());
          }}
        >
          <div hidden={section !== "Mis datos"}>
            <label className="pl-field">
              Nombre
              <input
                name="name"
                autoComplete="name"
                required
                minLength={2}
                maxLength={100}
                defaultValue={profile.name}
              />
            </label>
            <label className="pl-field">
              Teléfono
              <input
                name="phone"
                type="tel"
                autoComplete="tel"
                required
                minLength={8}
                maxLength={20}
                defaultValue={profile.phone}
              />
            </label>
            <label className="pl-field">
              Correo verificado
              <input readOnly value={profile.email} />
            </label>
          </div>
          <div hidden={section !== "Mis direcciones"}>
            {addresses.map((a, i) => (
              <fieldset key={i}>
                <legend>
                  {i === 0 ? "Dirección preferida" : "Dirección " + (i + 1)}
                </legend>
                {fields.map(([key, label, max]) => (
                  <label className="pl-field" key={key}>
                    {label}
                    <input
                      value={a[key]}
                      maxLength={max}
                      required={key !== "interior" && key !== "references"}
                      minLength={key === "address" ? 5 : undefined}
                      pattern={key === "postcode" ? "[0-9]{5}" : undefined}
                      inputMode={key === "postcode" ? "numeric" : undefined}
                      onChange={(e) =>
                        setAddresses(
                          addresses.map((v, j) =>
                            j === i ? { ...a, [key]: e.target.value } : v,
                          ),
                        )
                      }
                    />
                  </label>
                ))}
                {!!i && (
                  <button
                    className="pl-text-action"
                    type="button"
                    onClick={() =>
                      setAddresses([a, ...addresses.filter((_, j) => j !== i)])
                    }
                  >
                    <Check />
                    Usar como preferida
                  </button>
                )}
                <button
                  className="pl-text-action"
                  type="button"
                  onClick={() =>
                    setAddresses(addresses.filter((_, j) => j !== i))
                  }
                >
                  <Trash2 />
                  Eliminar dirección
                </button>
              </fieldset>
            ))}
            {addresses.length < 8 && (
              <button
                type="button"
                className="pl-text-action"
                onClick={() => setAddresses([...addresses, empty])}
              >
                <Plus />
                Agregar dirección
              </button>
            )}
          </div>
          <button className="pl-primary" disabled={busy}>
            Guardar datos
          </button>
        </form>
        {section === "Mis pedidos" && (
          <div>
            {!profile.orders.length && (
              <p>
                Aquí verás las compras vinculadas a tu perfil después del pago.
              </p>
            )}
            {profile.orders.map((o) => (
              <article key={o.id}>
                <strong>
                  Pedido #{o.number} · {statusNames[o.status]}
                </strong>
                <small>
                  {new Date(o.date).toLocaleDateString("es-MX", {
                    dateStyle: "long",
                    timeZone: "America/Cancun",
                  })}
                </small>
                <p>{o.description}</p>
                <button
                  className="pl-text-action"
                  disabled={busy}
                  onClick={() => void run(() => repeat(o.id))}
                >
                  <RotateCcw />
                  Volver a ordenar
                </button>
              </article>
            ))}
          </div>
        )}
        {message && <p role="status">{message}</p>}
        <button
          className="pl-text-action"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await customerAction({ action: "logout" });
              onSave(null);
              close();
              try {
                localStorage.setItem("pl:logout", String(Date.now()));
              } catch {}
            })
          }
        >
          <LogOut />
          Cerrar sesión
        </button>
      </div>
    </Dialog>
  );
}
