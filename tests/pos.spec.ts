import { expect, test } from "@playwright/test";
import type { AdminData } from "../lib/contracts";

test("mostrador en móvil y escritorio, doble clic y recuperación de un cobro confirmado sin respuesta", async ({page, context, baseURL}) => {
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  const auth = await page.request.post("/api/auth/login", {form:{
    email:process.env.SANDBOX_ADMIN_EMAIL!, password:process.env.SANDBOX_ADMIN_PASSWORD!,
  }, maxRedirects:0});
  expect(auth.headers().location).toContain("/admin");
  const read = async (): Promise<AdminData> => (await page.request.get("/api/admin")).json();
  const initial = await read();
  const write = (action:string,payload:object) => page.request.post("/api/ops",{data:{action,payload}});
  const chef = await context.newPage();
  try {
    expect((await write("settings.save",{open:true})).ok()).toBe(true);
    await chef.goto("/kitchen");
    await page.setViewportSize({width:1440,height:960});
    await page.goto("/admin");
    await page.getByRole("link",{name:"POS · Venta directa"}).click();
    await page.getByRole("button",{name:"Agregar Pepperoni",exact:true}).click();
    const ticket=page.locator(".pos-ticket");
    await ticket.getByRole("button",{name:"Añadir una Pepperoni"}).click();
    await expect(ticket.getByLabel("Importe a cobrar")).toHaveValue("298.00");
    await page.screenshot({path:test.info().outputPath("pos-escritorio.png")});
    await page.setViewportSize({width:390,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
    await ticket.getByRole("button",{name:"Personalizar línea 1"}).click();
    const dialog=page.getByRole("dialog");
    await dialog.getByRole("radio",{name:/Queso vegano/}).check();
    await dialog.getByRole("checkbox",{name:"Pepperoni",exact:true}).check();
    await dialog.getByRole("textbox").fill("Cortar en ocho");
    await dialog.getByRole("button",{name:/Guardar cambios/}).click();
    await expect(ticket.getByLabel("Importe a cobrar")).toHaveValue("328.00");
    await ticket.getByLabel("Importe a cobrar").fill("275.50");
    await ticket.getByLabel("Método de pago").selectOption("mercadopago");
    await expect(ticket.getByText("$52.50",{exact:true})).toBeVisible();
    await ticket.scrollIntoViewIfNeeded();
    await page.screenshot({path:test.info().outputPath("pos-movil.png")});
    let charges=0;
    await page.route("**/api/ops",async route=>{
      charges++;
      const response=await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort("failed");
    });
    await ticket.getByRole("button",{name:"COBRAR Y ENVIAR A COCINA"}).evaluate((el:HTMLButtonElement)=>{el.click();el.click();});
    await expect(ticket.getByRole("button",{name:"REINTENTAR EL MISMO COBRO"})).toBeEnabled();
    await expect(ticket.getByRole("alert")).toBeVisible();
    expect(charges).toBe(1);
    await page.unroute("**/api/ops");
    await page.reload();
    await ticket.getByRole("button",{name:"REINTENTAR EL MISMO COBRO"}).click();
    await expect(ticket.getByRole("status").filter({ hasText: "comanda enviada" })).toBeVisible();
    await expect(ticket.getByLabel("Importe a cobrar")).toHaveValue("0.00");
    const end=await read();
    const orders=end.orders.filter(o=>o.channel==="pos" && !initial.orders.some(old=>old.id===o.id));
    expect(orders).toHaveLength(1);
    const [order]=orders;
    expect(order.posReceipt).toMatchObject({subtotal:32800,discount:5250,method:"mercadopago"});
    expect(order.total).toBe(27550);
    const kds=chef.locator(".kds-order").filter({hasText:"VENTA DIRECTA"}).filter({hasText:"Cortar en ocho"});
    await expect(kds).toHaveCount(1);
    await expect(kds.getByRole("timer")).toHaveCount(2);
    expect(end.sales.filter(s=>s.channel==="pos").length).toBe(initial.sales.filter(s=>s.channel==="pos").length+1);
    // Libera las unidades de QA mediante las transiciones de cocina existentes.
    for(const unit of order.units){
      expect((await write("unit.start",{id:unit.id})).ok()).toBe(true);
      expect((await write("unit.ready",{id:unit.id})).ok()).toBe(true);
    }
    expect((await write("order.ready",{id:order.id})).ok()).toBe(true);
    expect((await write("order.pickup",{id:order.id})).ok()).toBe(true);
  } finally {
    await write("settings.save",{open:initial.settings.open});
    await chef.close();
  }
});
