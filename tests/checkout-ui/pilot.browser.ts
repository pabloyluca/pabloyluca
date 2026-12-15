import { test, expect } from "@playwright/test";
import { createHmac, randomUUID } from "node:crypto";
import { sandboxLabels } from "../mp-browser/labels";
import type { AdminData, Menu } from "../../lib/contracts";

test("piloto por sesión y webhook HTTP firmado con reintento, duplicado y reversión", async ({page,request,baseURL}) => {
  expect(baseURL).toBe("http://127.0.0.1:3291");
  const api = "/api/pagos/express";
  const headers = {"x-forwarded-proto":"https"};
  const flags = { express:true, apple_pay:true, google_pay:true, link:true, brick:true };
  const login = async (role: "OWNER" | "KITCHEN" | "ADMIN") => {
    const result = await request.post("/api/auth/login", { maxRedirects:0, form:{
      email:process.env["SANDBOX_"+role+"_EMAIL"]!, password:process.env["SANDBOX_"+role+"_PASSWORD"]!,
    }});
    expect(result.headers().location).toBe(role === "KITCHEN" ? "/kitchen" : "/admin");
  };
  await login("OWNER");
  expect((await request.post("/api/ops", {data:{action:"settings.save",payload:{
    open:true,pickup:true,directEnabled:true,limitDough:true,
  }}})).ok()).toBe(true);
  expect((await request.post("/api/admin/checkout",{data:flags})).ok()).toBe(true);
  const menu:Menu = await (await request.get("/api/menu")).json();
  const pizza = menu.products.find(p=>p.name === "Margherita")!;
  const admin = async ():Promise<AdminData> => (await request.get("/api/admin")).json();
  const dough = (state:AdminData) => state.dough.reduce((sum,b)=>sum+b.remaining,0);
  const before = await admin();
  const order = await page.request.post("/api/checkout", {
    headers:{"Idempotency-Key":randomUUID(),"x-pl-checkout":randomUUID()},
    data:{name:"Cliente de prueba",phone:"9985550102",mode:"pickup",items:[{productId:pizza.id,quantity:1}]},
  });
  expect(order.status()).toBe(201);
  const {token, id, number, total, paymentUrl} = await order.json();
  expect(total).toBe(pizza.price);
  const data = {token,method:"apple_pay",confirmationToken:"ctoken_local"};
  // Un invitado conserva el pago tradicional y no puede reanudar un desafío privado.
  let requests = 0;
  page.on("request", r => { if (r.url().includes(api) || r.url().includes("stripe.com")) requests++; });
  await page.goto(paymentUrl+"?admin=true");
  await expect(page.locator(".pl-test-pay")).toBeVisible();
  expect(requests).toBe(0);
  expect(await (await page.request.get(api+"?admin=true",{headers})).json()).toEqual({brick:true,stripe:null});
  for (const input of [data,{token}])
    expect((await page.request.post(api+"?admin=true",{headers,data:input})).status()).toBe(403);
  for (const role of ["KITCHEN","ADMIN"] as const) {
    await login(role);
    expect((await request.post(api,{headers,data})).status()).toBe(403);
  }
  await login("OWNER");
  const control = await (await request.get("/api/admin/checkout")).json();
  expect(control.stripe.connection).toContain("piloto restringido");
  const methods = await request.get(api,{headers});
  expect(methods.headers()["cache-control"]).toContain("no-store");
  const status = await methods.json();
  expect(status.stripe).toMatchObject({apple_pay:true,google_pay:false,link:false});
  expect((await request.post(api,{headers,data:{...data,method:"link"}})).status()).toBe(403);
  expect(await (await request.post(api,{headers,data})).json()).toEqual({status:"pending"});
  const track = async () => (await page.request.get("/api/track/"+token)).json();
  expect((await track()).paid).toBe(0);
  expect((await request.post("/api/admin/checkout",{data:{
    express:false,apple_pay:false,google_pay:false,link:false,brick:true,
  }})).ok()).toBe(true);
  expect((await (await request.get(api,{headers})).json()).stripe).toBeNull();
  const raw = JSON.stringify({ id:"evt_qa_replay", type:"payment_intent.succeeded",
    object:"event",livemode:false,data:{object:{id:"pi_qa_webhook"}}});
  const deliver = async (body = raw) => {
    const time = Math.floor(Date.now()/1000);
    const mac = createHmac("sha256","whsec_"+process.env.PL_QA_WEBHOOK).update(time+"."+raw).digest("hex");
    return (await page.request.post("/api/webhooks/stripe",{
      headers:{"stripe-signature":"t="+time+",v1="+mac,"content-type":"application/json"},data:body,
    })).status();
  };
  expect(await deliver(raw+" ")).toBe(401);
  expect(await deliver()).toBe(503);
  expect((await track()).paid).toBe(0);
  expect((await admin()).sales).toHaveLength(before.sales.length);
  expect((await (await request.get("/api/kitchen")).json()).orders).toHaveLength(0);
  expect(await deliver()).toBe(200);
  expect(await deliver()).toBe(200);
  expect((await track()).paid).toBe(total);
  const panel = await (await request.get("/api/admin/checkout")).json();
  expect(panel.stripe.webhook).toBeTruthy();
  expect(panel.funnel.completed).toBe(1);
  expect(panel.transactions).toHaveLength(1);
  expect(panel.transactions[0]).toMatchObject({number,provider:"stripe",method:"apple_pay",
    gross:total,fee:500,net:total-500,reconciliation:"Saldo pendiente"});
  const kds = await (await request.get("/api/kitchen")).json();
  expect(kds.orders.filter((o:{id:string})=>o.id===id)).toHaveLength(1);
  expect(kds.orders[0].units).toMatchObject([{name:"Margherita",status:"queued"}]);
  expect(kds.orders[0]).not.toHaveProperty("phone");
  const paid = await admin();
  expect(paid.orders).toHaveLength(before.orders.length+1);
  expect(paid.orders.filter(o=>o.id===id)).toMatchObject([{
    number,name:"Cliente de prueba",phone:"9985550102",mode:"pickup",total,paymentStatus:"approved",
  }]);
  expect(paid.sales).toHaveLength(before.sales.length+1);
  expect(paid.sales.filter(s=>s.channel==="store")).toMatchObject([{gross:total,fee:500,units:1}]);
  expect(dough(paid)).toBe(dough(before)-1);
  const topping = before.recipes.find(r=>r.productId===pizza.id)!.items.find(i=>i.category==="toppings")!;
  const stock = (state:AdminData) => state.ingredients.find(i=>i.id===topping.ingredientId)!.stock;
  expect(stock(paid)).toBeCloseTo(stock(before)-topping.quantity);
  await sandboxLabels(request).verify(1);
});
