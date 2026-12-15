// Solo contra next start en loopback, COMMERCE_MODE=sandbox y PostgreSQL efímero.
import { chromium, webkit, expect, request } from "@playwright/test";
import { mkdirSync } from "node:fs";
process.loadEnvFile(".env.local");
const baseURL = "http://127.0.0.1:3423",
  dir = "docs/qa/pizza-mia/";
mkdirSync(dir, { recursive: true });
const admin = await request.newContext({ baseURL });
const login = await admin.post("/api/auth/login", {
  form: {
    email: process.env.SANDBOX_OWNER_EMAIL,
    password: process.env.SANDBOX_OWNER_PASSWORD,
  },
  maxRedirects: 0,
});
expect(login.headers().location).toContain("admin");
const opened = await admin.post("/api/ops", {
  data: {
    action: "settings.save",
    payload: { open: true, pickup: true, ovenCapacity: 3 },
  },
});
expect(opened.ok()).toBeTruthy();
const menu = await (await admin.get("/api/menu")).json();
expect(menu.mia?.basePrice).toBeGreaterThan(0);
const option = key => menu.mia.ingredients.find(i => i.key === key);
const cents = value => new Intl.NumberFormat("es-MX", {
  style:"currency", currency:"MXN", minimumFractionDigits:value % 100 ? 2 : 0,
}).format(value / 100);
const split = menu.mia.basePrice + option("serrano").halfPrice + option("salmon").halfPrice;
const pepperoni = Math.max(menu.mia.basePrice + option("pepperoni").price,
  menu.products.find(p => p.name === "Pepperoni").price);
const premium = Math.max(menu.mia.basePrice + option("serrano").price + option("fresca").price + option("arugula").price,
  menu.products.find(p => p.name.toLowerCase() === "serrano").price);
// Ocho porciones completas, sin sustituir la mozzarella. Aplicar sólo los pisos compatibles.
const eight = ["pepperoni", "funghi", "olive", "serrano", "fresca", "salmon", "tonno", "arugula"];
const eightPrice = Math.max(
  eight.reduce((sum, key) => sum + option(key).price, menu.mia.basePrice),
  ...menu.mia.floors
    .filter(f => Object.entries(f.halves).every(([key, count]) => eight.includes(key) && count <= 2))
    .map(f => f.price),
);
const safari = !!process.env.MIA_WEBKIT;
const browser = safari
  ? await webkit.launch(
      process.env.MIA_WEBKIT === "1"
        ? {}
        : { executablePath: process.env.MIA_WEBKIT },
    )
  : await chromium.launch({ channel: "chrome" });
try {
  const sizes = safari
    ? [[390, 844]]
    : [
        [390, 844],
        [1440, 900],
        [360, 800],
        [440, 956],
        [768, 1024],
        [1920, 1080],
      ];
  for (const [width, height] of sizes) {
    const mobile = width < 900,
      suffix = (safari ? "webkit-" : "") + width;
    const page = await browser.newPage({
      baseURL,
      viewport: { width, height },
      isMobile: mobile,
      hasTouch: mobile,
    });
    const errors = [];
    const events = [];
    page.on("request", request => {
      if (request.method() === "POST" && request.url() === baseURL + "/api/checkout/events") {
        const event = request.postDataJSON();
        if (event.id) events.push(event);
      }
    });
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(14000);
    const click = async (name) =>
      page
        .getByRole("button", { name, exact: typeof name === "string" })
        .first()
        .click();
    const snap = async (name, delay = 550) => {
      await page.waitForTimeout(delay);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      );
      expect(overflow, name + " " + width).toBeLessThanOrEqual(1);
      await page.screenshot({
        path: dir + name + "-" + suffix + ".jpg",
        quality: 91,
      });
    };
    await page.goto("/pizza-mia");
    await expect(page.locator(".mia-pizza")).toBeVisible();
    await snap("landing");
    for (const selector of [".mia-option", ".mia-add"]) {
      const box = await page.locator(selector).first().boundingBox();
      if (!box || box.y + box.height > height + 1)
        throw Error(
          width + " fuera de viewport " + selector + JSON.stringify(box),
        );
    }
    if (!safari && ![390, 1440].includes(width)) {
      console.log("PASS viewport", suffix);
      await page.close();
      continue;
    }
    await page
      .locator(".mia-pizza")
      .screenshot({ path: dir + "base-" + suffix + ".png" });
    await click(/^Pepperoni ·/);
    await expect(page.locator(".mia-total")).toContainText(cents(pepperoni));
    await snap("pepperoni");
    await expect.poll(() => events.filter(e => e.event === "pizza_mia_started").length).toBe(1);
    const added = events.filter(e => e.event === "ingredient_added");
    expect(added).toHaveLength(1);
    expect(added[0].ingredient).toBe("pepperoni");
    expect(added[0].session).toBe(events.find(e => e.event === "pizza_mia_started").session);
    await expect(page.locator(".mia-piece img")).toHaveCount(13);
    await expect.poll(() => page.locator(".mia-piece img").evaluateAll(
      images => images.every(i => i.complete && i.naturalWidth > 0)
    )).toBe(true);
    const firstChip = await page.locator(".mia-summary button").first().boundingBox();
    const buyBar = await page.locator(".mia-buy").boundingBox();
    expect(firstChip.y + firstChip.height).toBeLessThanOrEqual(buyBar.y);
    await click(/^Champiñones ·/);
    await click(/^Aceitunas ·/);
    await snap("multiple");
    await click("Premium");
    await click(/^Jamón serrano ·/);
    await click(/^Mozzarella fresca ·/);
    const selectedExtras = page.locator('.mia-summary button[aria-label^="Quitar "]');
    await expect(selectedExtras).toHaveCount(5);
    await click(/^Salmón ahumado ·/);
    await expect(selectedExtras).toHaveCount(6);
    await click(/^Atún ·/);
    await expect(selectedExtras).toHaveCount(7);
    await click("Frescos");
    await click(/^Arúgula ·/);
    await expect(selectedExtras).toHaveCount(8);
    await expect(selectedExtras).toHaveText(eight.map(key => option(key).name));
    await expect(page.locator(".mia-total")).toContainText(cents(eightPrice));
    await expect.poll(() => page.locator(".mia-piece img").evaluateAll(
      images => images.length > 13 && images.every(i => i.complete && i.naturalWidth > 0)
    )).toBe(true);
    await page.evaluate(() => scrollTo(0, 0));
    await snap("ocho-extras", 700);
    if (width === 1440) {
      // Una actualización interrumpida debe conservar la selección y el último menú válido.
      await page.route("**/api/menu", route => route.fulfill({
        status: 200, contentType: "application/json", body: '{"settings":',
      }), { times: 1 });
      await page.evaluate(() => window.dispatchEvent(new Event("pl:change")));
      const retry = page.getByRole("button", { name: "Reintentar", exact: true });
      await expect(retry).toBeVisible();
      await retry.click();
      await expect(retry).toBeHidden();
      await expect(selectedExtras).toHaveCount(8);
    }
    await click("Agregar al carrito");
    await expect(page.locator(".pl-cart-lines")).toContainText(eight.map(key => option(key).name).join(", "));
    await expect(page.locator(".pl-total dd")).toContainText(cents(eightPrice));
    await click("Editar PIZZA MIA");
    await expect(selectedExtras).toHaveCount(8);
    await click("Frescos");
    await click(/^Arúgula ·/);
    await expect(selectedExtras).toHaveCount(7);
    await click(/^Arúgula ·/);
    await expect(selectedExtras).toHaveCount(8);
    await click("Guardar cambios");
    await expect(page.locator(".pl-total dd")).toContainText(cents(eightPrice));
    await click("Eliminar PIZZA MIA");
    await expect(page.getByText("Tu carrito está vacío")).toBeVisible();
    await click("Cerrar");
    await expect(selectedExtras).toHaveCount(0);
    await page.evaluate(() => scrollTo(0, 0));
    await click("Premium");
    await click(/^Jamón serrano ·/);
    await click(/^Mozzarella fresca ·/);
    await click("Frescos");
    await click(/^Arúgula ·/);
    await expect(page.locator(".mia-total")).toContainText(cents(premium));
    await snap("premium");
    await click("Empezar de nuevo");
    await click("Izquierda");
    await click("Premium");
    await click(/^Jamón serrano ·/);
    await click("Derecha");
    await click(/^Salmón ahumado ·/);
    await expect(page.locator(".mia-total")).toContainText(cents(split));
    await page.getByLabel("Nombre de tu pizza").fill("La Trino");
    await page.getByLabel("Nombre de tu pizza").blur();
    await page.evaluate(() => scrollTo(0, 0));
    await snap("mitades");
    await click("Guardar pizza en este dispositivo");
    await click("Compartir pizza");
    const card = page.locator(".mia-share img");
    await expect(card).toBeVisible();
    await snap("compartir");
    await card.screenshot({ path: dir + "tarjeta-" + suffix + ".png" });
    await click("Cerrar");
    if (!safari) {
      await page
        .context()
        .grantPermissions(["clipboard-read", "clipboard-write"]);
      await click("Compartir pizza");
      await click("Copiar enlace");
      await expect(page.getByText("Enlace copiado.")).toBeVisible();
      const url = await page.evaluate(() => navigator.clipboard.readText());
      expect(url).toBe(baseURL + "/pizza-mia#mia-1-serrano11.salmon21");
      const other = await browser.newPage();
      await other.goto(url);
      await expect(other.locator(".mia-total")).toContainText(cents(split));
      await expect(other.getByLabel("Nombre de tu pizza")).toHaveValue("");
      await other.close();
      await click("Cerrar");
    }
    await click("Agregar al carrito");
    await expect(page.getByText(/1 × La Trino/)).toBeVisible();
    await click("Duplicar");
    await click("Aumentar cantidad");
    await expect(page.locator(".pl-total dd")).toContainText(cents(split * 3));
    await click("Reducir cantidad");
    await click("Eliminar La Trino");
    await click("Editar La Trino");
    await click("Frescos");
    await click(/^Arúgula ·/);
    await click("Guardar cambios");
    await page.reload();
    await click("Carrito (1)");
    await expect(page.locator(".pl-total dd")).toContainText(cents(split + option("arugula").price));
    await snap("carrito");
    await click("Continuar a entrega");
    await expect(page.getByRole("dialog", { name: "Entrega y pago" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "¿Un postrecito?" })).toHaveCount(0);
    await page.getByLabel("Nombre", { exact: true }).fill("Cliente de prueba");
    await page.getByLabel("Teléfono", { exact: true }).fill("9985550101");
    await snap("checkout");
    if (!safari && width === 1440) {
      await click("Continuar al pago de prueba");
      await expect(page).toHaveURL(/\/pago\//);
      await snap("pago");
      await click("Aprobar pago de prueba");
      await expect(page).toHaveURL(/\/seguimiento\//);
      await snap("seguimiento");
      const k = await browser.newPage({ baseURL, viewport: { width, height } });
      await k.request.post("/api/auth/login", {
        form: {
          email: process.env.SANDBOX_KITCHEN_EMAIL,
          password: process.env.SANDBOX_KITCHEN_PASSWORD,
        },
        maxRedirects: 0,
      });
      await k.goto("/kitchen");
      await expect(k.getByText(/La Trino/).first()).toBeVisible();
      await k.waitForTimeout(600);
      await k.screenshot({ path: dir + "kds-1440.png" });
      await k.setViewportSize({ width: 390, height: 844 });
      await k.screenshot({ path: dir + "kds-390.png" });
      await k.close();
    }
    expect(errors).toEqual([]);
    console.log("PASS", suffix);
    await page.close();
  }
} finally {
  await browser.close();
  await admin.dispose();
}
