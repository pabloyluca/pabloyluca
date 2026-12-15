import { expect, test } from "@playwright/test";
import { continueWithoutDessert } from "./delivery";
import type { Menu } from "../../lib/contracts";

test.beforeEach(async ({ request, baseURL }) => {
  expect(baseURL).toBe("http://127.0.0.1:3289");
  const login = await request.post("/api/auth/login", {
    form: { email: process.env.SANDBOX_OWNER_EMAIL!, password: process.env.SANDBOX_OWNER_PASSWORD! },
    maxRedirects: 0,
  });
  expect(login.headers().location).toBe("/admin");
  const op = async (action: string, payload: object) => {
    const result = await request.post("/api/ops", { data: { action, payload } });
    expect(result.ok(), await result.text()).toBeTruthy();
  };
  await op("settings.save", { open: true, directEnabled: true, pickup: true, delivery: true });
  await op("zone.save", { id: "a1634ef1-5674-48ce-a042-372a579dc167", enabled: true, name: "Aqua", fee: 0, postcodes: ["77560"] });
});

test("invitado, Aqua, recuperación privada y eliminación en móvil", async ({ page, request }) => {
  const sdk: string[] = [];
  const analytics: number[] = [];
  page.on("response", r => {
    if (r.url().endsWith("/api/checkout/events")) analytics.push(r.status());
  });
  page.on("request", r => {
    if (/stripe\.com|mercadopago\.com/.test(r.url())) sdk.push(r.url());
  });
  await page.setViewportSize({width: 390, height: 844});
  const start = async () => {
    await page.goto("/pizza-mia");
    await page.getByRole("button", {name:"Personalizar Pepperoni", exact:true}).click();
    await page.getByRole("button", {name:/Agregar al carrito/}).click();
    await page.locator(".pl-float-cart").click();
    await continueWithoutDessert(page);
  };
  await start();
  const checkout = page.locator(".pl-guest"), pay = checkout.getByRole("button", {name:"Continuar al pago de prueba"});
  const name = checkout.getByLabel("Nombre",{exact:true}), phone = checkout.getByLabel("Teléfono",{exact:true});
  await expect(checkout.getByLabel("Dirección",{exact:true})).toHaveCount(0);
  await expect(checkout.getByRole("checkbox")).not.toBeChecked();
  await expect(pay).toBeInViewport();
  await page.screenshot({path:test.info().outputPath("pickup.png")});
  await name.fill("Cliente QA");
  await phone.fill("9980000000");
  await checkout.getByRole("button", {name:"A domicilio"}).click();
  await checkout.getByRole("button", {name:"Dentro de Aqua"}).click();
  await expect(checkout.getByLabel("Código postal")).toHaveValue("77560");
  await checkout.getByLabel("Dirección",{exact:true}).fill("Calle Luna");
  await checkout.getByLabel("Número exterior").fill("10");
  await checkout.getByLabel(/Torre o depto/).fill("5A");
  await checkout.getByLabel(/Referencias/).fill("Referencia confidencial");
  await checkout.getByRole("checkbox").check();
  await expect(pay).toBeInViewport();
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await checkout.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
  await expect(pay).toBeInViewport();
  await expect(checkout.locator(".pl-total dd")).toBeInViewport({ratio:1});
  await page.setViewportSize({width: 390, height: 844});
  await checkout.getByRole("button", {name:"A domicilio"}).scrollIntoViewIfNeeded();
  await page.locator(".pl-dialog").evaluate(el => el.scrollTo(0, 0));
  await expect(checkout.locator(".pl-total dd")).toBeInViewport({ratio:1});
  await expect(checkout.locator(".pl-total dd")).toContainText("$149");
  await page.screenshot({path:test.info().outputPath("aqua.png"), animations:"disabled"});
  await pay.click();
  await expect(page).toHaveURL(/\/pago\//);
  const profile = "/api/checkout/perfil";
  expect(await (await page.request.get(profile)).json()).toBeNull();
  const cookie = (await page.context().cookies()).find(c => c.name === "pl_guest")!;
  expect(cookie).toMatchObject({ httpOnly:true, path:"/api/checkout", sameSite:"Strict" });
  expect(cookie.value).toMatch(/^[\w-]{43}$/);
  await page.getByRole("button", {name:"Aprobar pago de prueba"}).click();
  await expect(page.getByText("Pagado", {exact:true})).toBeVisible();
  const tracking = page.url();
  await page.goto(tracking + "?payment_intent_client_secret=local-double&redirect_status=failed");
  await expect(page).toHaveURL(tracking);
  await expect(page.getByText("Pagado", {exact:true})).toBeVisible();
  const data = await (await page.request.get(profile)).json();
  expect(data).toMatchObject({ name:"Cliente QA", phone:"9980000000", address:"Calle Luna", exterior:"10", interior:"5A" });
  expect(data.references).toBeUndefined();
  expect(await (await request.get(profile + "?phone=9980000000")).json()).toBeNull();
  expect((await page.request.get(profile, { headers:{origin:"https://otro.example"} })).status()).toBe(403);
  expect(await (await page.request.get(profile, { headers:{"sec-gpc":"1"} })).json()).toBeNull();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/9980000000|Cliente QA|Calle Luna/);
  await start();
  await expect(name).toHaveValue("Cliente QA");
  await expect(checkout.getByLabel("Dirección",{exact:true})).toHaveValue("Calle Luna");
  await name.fill("Editado");
  await checkout.getByRole("button", {name:"Recolección"}).click();
  await expect(checkout.getByLabel("Dirección",{exact:true})).toHaveCount(0);
  await expect(name).toHaveValue("Editado");
  await checkout.getByRole("button", {name:"Olvidar mis datos"}).click();
  await expect(name).toHaveValue("");
  expect(await (await page.request.get(profile)).json()).toBeNull();
  expect(await (await request.get(profile, { headers: { cookie:"pl_guest=" + cookie.value } })).json()).toBeNull();
  expect(sdk).toHaveLength(0);
  expect(analytics.length).toBeGreaterThan(0);
  expect(analytics.every(code => code >= 200 && code < 300)).toBe(true);
});

test("contrato de eventos de Express Checkout sin dibujar botones ni autorizar pagos", async ({page,request}) => {
  const flags = {express:true,brick:true,apple_pay:true,google_pay:false,link:false};
  expect((await request.post("/api/admin/checkout",{data:flags})).ok()).toBe(true);
  const menu: Menu = await (await request.get("/api/menu")).json();
  const product = menu.products.find(p => p.available)!;
  const order = await page.request.post("/api/checkout",{
    headers:{"Idempotency-Key":crypto.randomUUID()},
    data:{name:"Invitado",phone:"9980000000",mode:"pickup",items:[{productId:product.id,quantity:1}]},
  });
  const {paymentUrl, token, total} = await order.json();
  const sent: unknown[] = [];
  await page.exposeFunction("qaSubmit", (data: unknown) => { sent.push(data); });
  await page.route("**/api/pagos/express", route =>
    route.fulfill({json:{brick:true,stripe:{...flags,publicKey:"test-double-only"}}}));
  // Transporte local para comprobar el contrato del SDK. No se dibujan marcas ni botones de wallets.
  await page.route("https://js.stripe.com/**", route => route.fulfill({
    contentType:"text/javascript",
    body:`
      // WebKit puede omitir la segunda intercepción de una misma URL. El contrato
      // HTTP completo, incluida la firma, se comprueba en pilot.browser.ts.
      const originalFetch = window.fetch;
      window.fetch = async (path, init) => {
        if (path !== "/api/pagos/express" || init?.method !== "POST") return originalFetch(path, init);
        await window.qaSubmit(JSON.parse(init.body));
        return Response.json({status:"failed"});
      };
      window.Stripe = () => ({
        elements(settings) {
          return {
            create(kind,options) {
              const listeners = {};
              return {
                on(e,handler){listeners[e]=handler},
                destroy(){},
                mount(host) {
                  const info = {kind,settings,options};
                  host.dataset.contract=JSON.stringify(info);
                  const current = {expressPaymentType:"apple_pay", resolve(){}, reject(){}, paymentFailed(){}};
                  window.addEventListener("qa-start",()=>listeners.click(current));
                  window.addEventListener("qa-close",()=>listeners.cancel());
                  window.addEventListener("qa-submit",()=>listeners.confirm(current));
                  window.addEventListener("qa-off",()=>listeners.availablepaymentmethodschange({}));
                  listeners.availablepaymentmethodschange({paymentMethods:{applePay:{available:true}}});
                },
              };
            },
            submit: async () => ({}),
          };
        },
        createConfirmationToken: async () => ({confirmationToken:{id:"ctoken_test_double"}}),
      });`,
  }));
  await page.goto(paymentUrl);
  await expect(page.getByRole("heading",{name:"Pago express"})).toBeVisible();
  const config = JSON.parse((await page.locator("[data-contract]").getAttribute("data-contract"))!);
  expect(config.kind).toBe("expressCheckout");
  expect(config.options.paymentMethodOrder[0]).toBe("apple_pay");
  expect(config.settings).toMatchObject({ currency:"mxn", amount:total });
  expect(config.options.paymentMethods).toMatchObject({applePay:"auto",googlePay:"never",link:"never"});
  const signal = async (event: string) => page.evaluate(e => window.dispatchEvent(new Event(e)),event);
  await signal("qa-start");
  await expect(page.locator(".pl-card-choice")).toBeDisabled();
  await signal("qa-close");
  await expect(page.locator(".pl-card-choice")).toBeEnabled();
  expect(sent).toHaveLength(0);
  await signal("qa-start");
  await page.evaluate(() => { for (let n=0; n<2; n++) window.dispatchEvent(new Event("qa-submit")); });
  await expect(page.locator(".pl-methods").getByRole("alert")).toContainText("No se completó");
  expect(sent).toEqual([{token,method:"apple_pay",confirmationToken:"ctoken_test_double"}]);
  await signal("qa-off");
  await expect(page.locator(".pl-wallet")).toHaveCount(0);
  await expect(page.locator(".pl-test-pay")).toBeVisible();
  const state = await (await request.get("/api/track/"+token)).json();
  expect(state.paid).toBe(0);
  expect(state.attempt).toBe(false);
  await page.unroute("**/api/pagos/express");
  // En este servidor local no hay claves. El flag activo no habilita el SDK.
  await page.reload();
  await expect(page.locator(".pl-wallet")).toHaveCount(0);
  await expect(page.locator(".pl-test-pay")).toBeVisible();
  expect(await page.evaluate(() => "Stripe" in window)).toBe(false);
});

test("resumen largo a 320 px conserva total y acceso a todas las pizzas", async ({page, request}) => {
  const menu: Menu = await (await request.get("/api/menu")).json();
  const pizzas = menu.products.filter(p => p.available && p.standardAvailable !== false).slice(0, 4);
  expect(pizzas.length).toBe(4);
  const order = await page.request.post("/api/checkout", {
    headers: {"Idempotency-Key":crypto.randomUUID()},
    data: {name:"Invitado",phone:"9980000000",mode:"pickup",
      items:pizzas.map(p => ({productId:p.id,quantity:1,removed:[]}))},
  });
  expect(order.status()).toBe(201);
  await page.setViewportSize({width:320,height:640});
  await page.goto((await order.json()).paymentUrl);
  const list = page.getByRole("list", {name:"Pizzas del pedido"});
  await expect(page.getByText(/Desliza para ver el pedido completo/)).toBeVisible();
  await expect(page.locator(".pl-pay-total")).toBeInViewport({ratio:1});
  expect(await list.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await list.evaluate(el => {el.scrollTop = el.scrollHeight;});
  await expect(list.getByRole("listitem").last()).toBeInViewport({ratio:1});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({path:test.info().outputPath("pedido-largo.png")});
});
