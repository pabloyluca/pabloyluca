import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { AdminData } from "../lib/contracts";

test("POS explica faltantes, comparte la receta y liquida la última porción una vez", async ({ page, baseURL }) => {
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  const login = await page.request.post("/api/auth/login", { form: {
    email: process.env.SANDBOX_ADMIN_EMAIL!, password: process.env.SANDBOX_ADMIN_PASSWORD!,
  }, maxRedirects: 0 });
  expect(login.headers().location).toContain("/admin");
  const read = async (): Promise<AdminData> => (await page.request.get("/api/admin")).json();
  const write = (action: string, payload: object) => page.request.post("/api/ops", { data: { action, payload } });
  const before = await read();
  const pizza = before.products.find(p => p.name === "Pepperoni")!;
  const sauce = before.ingredients.find(i => i.name === "Salsa de tomate")!;
  const topping = before.ingredients.find(i => i.name === "Pepperoni")!;
  const mass = before.ingredients.find(i => i.name === "Masa artesanal")!;
  const menuPizza = async () => (await (await page.request.get("/api/menu")).json()).products.find((p: { id: string }) => p.id === pizza.id);
  const card = page.locator("article").filter({has: page.getByRole("heading",{name:pizza.name,exact:true})});
  const add = card.getByRole("button", {name:"Agregar Pepperoni",exact:true});
  const line = { productId: pizza.id, quantity: 1, removed: [], note: "" };
  const requestId = randomUUID();
  const sale = { requestId, method:"cash", expectedSubtotal:pizza.price, collected:12750, items:[line] };
  try {
    expect((await write("settings.save",{open:true,limitDough:true})).ok()).toBe(true);
    for (const i of [mass,sauce,topping]) {
      if (i.stock) expect((await write("movement.create",{ingredientId:i.id,type:"adjustment",quantity:-i.stock,reason:"Conteo de sandbox"})).ok()).toBe(true);
    }
    await page.goto("/admin?section=pos");
    await expect(add).toBeDisabled();
    await expect(card).toContainText("Salsa de tomate (73.71 g)");
    await expect(card).toContainText("Pepperoni (50 g)");
    expect(await menuPizza()).toMatchObject({available:false});
    expect(await menuPizza()).not.toHaveProperty("stockPortions");

    expect((await write("opening.create",{ingredientId:sauce.id,quantity:73.71,unit:"g",price:3000,requestId:randomUUID()})).ok()).toBe(true);
    await expect(card).not.toContainText("Salsa de tomate (73.71 g)");
    await card.getByRole("button",{name:"Personalizar Pepperoni"}).click();
    const editor=page.getByRole("dialog");
    await editor.getByRole("checkbox",{name:"Pepperoni",exact:true}).check();
    await expect(editor.getByRole("button",{name:/Agregar al carrito/})).toBeEnabled();
    await editor.getByRole("button",{name:/Cerrar/}).first().click();

    expect((await write("purchase.create",{ingredientId:topping.id,quantity:0.05,unit:"kg",price:2500,requestId:randomUUID()})).ok()).toBe(true);
    await expect(add).toBeEnabled();
    expect(await menuPizza()).toMatchObject({available:true});
    const excess = await write("pos.charge",{...sale,requestId:randomUUID(),expectedSubtotal:pizza.price*2,items:[{...line,quantity:2}]});
    expect(excess.status()).toBe(409);
    const start = await read();
    await add.click();
    await expect(add).toBeDisabled();
    await page.getByLabel("Importe a cobrar").fill("127.50");
    const charged = page.waitForRequest(r => r.url().endsWith("/api/ops") && r.postDataJSON()?.action==="pos.charge");
    await page.getByRole("button",{name:"COBRAR Y ENVIAR A COCINA"}).click();
    await expect(page.getByRole("status").filter({hasText:"comanda enviada"})).toBeVisible();
    const payload=(await charged).postDataJSON().payload;
    expect((await write("pos.charge",payload)).ok()).toBe(true);
    const after = await read();
    const order=after.orders.find(o=>o.channel==="pos" && !start.orders.some(old=>old.id===o.id))!;
    expect(order.total).toBe(12750);
    expect((await (await page.request.get("/api/kitchen")).json()).orders.find((o:{id:string})=>o.id===order.id).units).toHaveLength(1);
    const receipts=after.sales.filter(s=>!start.sales.some(old=>old.id===s.id));
    expect(receipts).toHaveLength(1);
    expect(receipts[0].gross-receipts[0].discount).toBe(12750);
    expect(after.ingredients.find(i=>i.id===sauce.id)?.stock).toBe(0);
    expect(after.ingredients.find(i=>i.id===topping.id)?.stock).toBe(0);
    const consumed=after.movements.filter(m=>!start.movements.some(old=>old.id===m.id));
    expect(consumed.filter(m=>m.ingredientId===topping.id).map(m=>m.quantity)).toEqual([-50]);
    expect(consumed.filter(m=>!m.ingredientId).map(m=>m.quantity)).toEqual([-1]);
    await expect(add).toBeDisabled();
    expect(await menuPizza()).toMatchObject({available:false});
  } finally {
    for (const i of [mass,sauce,topping]) await write("ingredient.save",{...i});
    await write("settings.save",{open:before.settings.open,limitDough:before.settings.limitDough});
  }
});
