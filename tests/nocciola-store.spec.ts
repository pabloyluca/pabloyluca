import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { AdminData } from "../lib/contracts";
import { NOCCIOLA_ID } from "../lib/dolci";

async function enterCheckout(page: Page) {
  await page.getByRole("button", {name:"Personalizar Pepperoni", exact:true}).click();
  await page.getByRole("dialog").getByRole("button", {name:/Agregar al carrito/}).click();
  await page.getByRole("button", {name:"Carrito (1)", exact:true}).click();
  await page.getByRole("button", {name:"Continuar a entrega"}).click();
  return page.getByRole("dialog", {name:"¿Un postrecito?"});
}

test("Le Dolci · catálogo, bloqueo HTTP, oferta al checkout y activación manual", async ({page, request, baseURL}) => {
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  const login = await request.post("/api/auth/login", {
    form:{email:process.env.SANDBOX_OWNER_EMAIL!,password:process.env.SANDBOX_OWNER_PASSWORD!}, maxRedirects:0,
  });
  expect(login.headers().location).toBe("/admin");
  const read = async ():Promise<AdminData> => (await request.get("/api/admin")).json();
  const change = async (action:string, payload:object) => {
    const response = await request.post("/api/ops", {data:{action,payload}});
    expect(response.ok(), await response.text()).toBe(true);
  };
  const initial = await read();
  const product = initial.products.find(p => p.id === NOCCIOLA_ID)!;
  const toppings = initial.recipes.find(r => r.productId === product.id)!.items.filter(i => i.category === "toppings");
  const adjustments: typeof toppings = [];
  try {
    await change("settings.save",{open:true,directEnabled:true,pickup:true});
    const response = await request.post("/api/checkout", {
      headers:{"Idempotency-Key":randomUUID()},
      data:{name:"Prueba local",phone:"9985550101",mode:"pickup",items:[{productId:product.id,quantity:1}]},
    });
    expect(response.status()).toBe(409);
    expect((await response.json()).error).toContain("ya no está disponible");
    expect((await read()).orders.length).toBe(initial.orders.length);
    for (const [width,height] of [[1440,960],[390,844],[320,640]]) {
      await page.setViewportSize({width,height});
      await page.goto("/#le-dolci");
      const section = page.locator("#menu .pl-grid + #le-dolci");
      await expect(section.getByRole("heading", {name:"Le Dolci"})).toBeVisible();
      for (const value of ["Nuestras pizzas dulces","La Nocciola","$149 MXN","NUEVA","AGOTADA","25 cm",product.description])
        await expect(section).toContainText(value);
      await expect(section.getByRole("button",{name:"Agotada por hoy"})).toBeDisabled();
      await expect(section.getByRole("button",{name:/Agregar/})).toHaveCount(0);
      await section.locator("img").evaluate((img:HTMLImageElement)=>img.decode());
      await expect(section.locator("img")).toHaveCSS("opacity","1");
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await section.screenshot({path:test.info().outputPath("le-dolci-"+width+".png")});
      const offer = await enterCheckout(page);
      await expect(offer).toContainText("Agotada por hoy");
      await expect(offer.getByRole("button",{name:/Agregar/})).toHaveCount(0);
      await offer.locator("img").evaluate((img:HTMLImageElement)=>img.decode());
      const skip = offer.getByRole("button",{name:"Continuar sin postre"});
      await expect(skip).toBeInViewport({ratio:1});
      await page.screenshot({path:test.info().outputPath("checkout-"+width+".png")});
      await skip.click();
      await expect(page.locator(".pl-total dd")).toContainText("$149");
      await page.getByRole("button",{name:"Volver al carrito"}).click();
      await page.getByRole("button",{name:"Continuar a entrega"}).click();
      await expect(offer).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog",{name:"Entrega y pago"})).toBeVisible();
      await page.evaluate(()=>localStorage.removeItem("pablo-luca.cart.v1"));
      await page.goto("about:blank");
    }
    for(const topping of toppings) {
      await change("movement.create",{ingredientId:topping.ingredientId,quantity:topping.quantity,type:"adjustment",reason:"Prueba local de postre"});
      adjustments.push(topping);
    }
    expect((await read()).products.find(p => p.id === product.id)?.available).toBe(false);
    await change("product.save",{...product,available:true,confirmStock:true,price:15500});
    await page.goto("/");
    const upsell = await enterCheckout(page);
    await expect(upsell.locator("img")).toHaveAttribute("src",product.image);
    await upsell.getByRole("button",{name:"Agregar al pedido"}).click();
    await expect(page.locator(".pl-total dd")).toContainText("$304");
    await page.getByRole("button",{name:"Volver al carrito"}).click();
    await expect(page.getByText("1 × La Nocciola")).toBeVisible();
    await page.getByRole("button",{name:"Continuar a entrega"}).click();
    await expect(page.getByRole("dialog",{name:"Entrega y pago"})).toBeVisible();
  } finally {
    await change("product.save",product);
    for (const t of adjustments) await change("movement.create",{ingredientId:t.ingredientId,quantity:-t.quantity,type:"adjustment",reason:"Fin de prueba local"});
    await change("settings.save",{open:initial.settings.open,pickup:initial.settings.pickup,directEnabled:initial.settings.directEnabled});
  }
});
