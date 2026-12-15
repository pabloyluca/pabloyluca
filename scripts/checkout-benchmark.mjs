// Ejecutar en la raíz de un build local. No acepta URL de destino.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { chromium, request } from "@playwright/test";

const samples = Number(process.argv[3] || 3);
assert.ok(Number.isInteger(samples) && samples > 0 && samples <= 20);
const dir = resolve(process.argv[2] || "test-results/checkout-benchmark");
mkdirSync(dir, { recursive: true });
const baseURL = "http://127.0.0.1:3288";
const password = randomUUID(), email = "checkout@example.test";
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "3288"], {
  stdio: "inherit",
  env: {
    PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1", APP_URL: baseURL, COMMERCE_MODE: "sandbox",
    MP_ENVIRONMENT: "", ENABLE_REAL_PAYMENTS: "false", PABLO_DATA_DIR: "memory://",
    SANDBOX_OWNER_EMAIL: email, SANDBOX_OWNER_PASSWORD: password, SANDBOX_SESSION_SECRET: randomUUID(),
  },
});
let browser, admin;
try {
  for (let n = 0; n < 100 && server.exitCode == null; n++) {
    if (await fetch(baseURL + "/icon-192.png").then(r => r.ok, () => false)) break;
    await new Promise(r => setTimeout(r, 200));
  }
  assert.equal(server.exitCode, null);
  admin = await request.newContext({ baseURL });
  const login = await admin.post("/api/auth/login", { form: { email, password }, maxRedirects: 0 });
  assert.equal(login.headers().location, "/admin");
  async function save(action, payload) {
    const result = await admin.post("/api/ops", {data: {action, payload}});
    assert.ok(result.ok(), await result.text());
  }
  await save("settings.save", { open: true, directEnabled: true, delivery: true, pickup: true });
  await save("zone.save", { id: randomUUID(), name: "Aqua", fee: 0, postcodes: ["77560"], enabled: true });
  const menu = await (await admin.get("/api/menu")).json();
  assert.equal(menu.products.length, 12);
  const dessert = menu.products.find(p => p.name === "La Nocciola");
  assert.equal(dessert?.price, 14900);
  assert.equal(dessert?.available, false);
  const order = await admin.post("/api/checkout", {
    headers: {"Idempotency-Key": randomUUID()},
    data: {
      name: "Invitada", phone: "9980000000", mode: "delivery", address: "Calle Luna, Ext. 10",
      zoneId: menu.zones.find(z => z.name === "Aqua").id, postcode: "77560",
      items: ["Pepperoni","Mare e Monte"].map(name => ({
        productId: menu.products.find(p => p.name === name).id, quantity: 1, removed: [],
      })),
    },
  });
  assert.equal(order.status(), 201);
  const { paymentUrl } = await order.json();
  assert.equal(new URL(paymentUrl, baseURL).origin, baseURL);
  browser = await chromium.launch({ channel: existsSync("/Applications/Google Chrome.app") ? "chrome" : undefined });
  const data = {browser: browser.version(), samples: []};
  for (const viewport of [{width:390,height:844},{width:1366,height:900}]) {
    for (let sample = 0; sample <= samples; sample++) {
      const page = await browser.newPage({baseURL, viewport, serviceWorkers: "block"});
      const external = [];
      page.on("request", r => {
        if (new URL(r.url()).origin !== baseURL) external.push(new URL(r.url()).origin);
      });
      await page.addInitScript(() => {
        window.lcp = window.cls = 0;
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) window.lcp = entry.startTime;
        }).observe({type:"largest-contentful-paint", buffered:true});
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.cls += entry.value;
        }).observe({type:"layout-shift", buffered:true});
      });
      for (const [route,url] of [["menu","/pizza-mia"],["pago",paymentUrl]]) {
        await page.goto(url);
        await page.locator(route === "menu" ? ".pl-badge" : ".pl-test-pay").waitFor();
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(600);
        const result = await page.evaluate(() => {
          const list = [...performance.getEntriesByType("resource"), ...performance.getEntriesByType("navigation")];
          return {
            width: innerWidth, requests:list.length,
            bytes:list.reduce((total,v) => total + v.transferSize,0),
            jsBytes:list.filter(v => /\.js($|\?)/.test(v.name)).reduce((a,b) => a+b.transferSize,0),
            lcpMs: Math.round(window.lcp), cls: Number(window.cls.toFixed(4)),
            overflow: document.documentElement.scrollWidth > innerWidth,
          };
        });
        assert.equal(result.overflow,false);
        if (sample) data.samples.push({route, sample, ...result});
        if (sample === 1 && route === "pago") await page.screenshot({path:join(dir, "pago-" + viewport.width + ".png"),fullPage:true});
      }
      assert.deepEqual(external, []);
      await page.context().close();
    }
  }
  writeFileSync(join(dir,"mediciones.json"),JSON.stringify(data,null,2)+"\n");
  console.log(JSON.stringify(data));
} finally {
  await browser?.close();
  await admin?.dispose();
  server.kill();
}
