// Ejecutar con los dos builds optimizados y aislados del SOT, nunca contra el comercio.
import { chromium,request } from "@playwright/test";
import assert from "node:assert/strict";
import {mkdirSync, writeFileSync} from "node:fs";
process.loadEnvFile(".env.local");
const pages={antes:"http://127.0.0.1:3421",despues:"http://127.0.0.1:3423"};
const direct = process.argv.includes("--direct");
// La repetición independiente conserva el clic y las condiciones de la serie
// pareada. Cada muestra abre un contexto nuevo y sólo personaliza una vez.
const confirm = process.argv.includes("--confirm");
if (confirm) delete pages.antes;
const output = "docs/qa/pizza-mia/performance"+(direct?"-direct":"")+(confirm?"-confirm":"")+".json";
mkdirSync("docs/qa/pizza-mia", {recursive:true});
const samples=[];
const browser=await chromium.launch({channel:"chrome"});
try {
  for(const baseURL of Object.values(pages)){
    const api=await request.newContext({baseURL});
    const login=await api.post("/api/auth/login",{form:{email:process.env.SANDBOX_OWNER_EMAIL,password:process.env.SANDBOX_OWNER_PASSWORD},maxRedirects:0});
    assert.equal(login.headers().location,"/admin");
    assert.ok((await api.post("/api/ops",{data:{action:"settings.save",payload:{open:true,pickup:true}}})).ok());
    await api.dispose();
  }
  for (const [width,height] of [[390,844],[1440,900]]) {
    for (let round=0;round<(confirm?10:5);round++) {
      for(const version of confirm?["despues"]:round%2?["despues","antes"]:["antes","despues"]){
        const page=await browser.newPage({viewport:{width,height},serviceWorkers:"block",isMobile:width===390,hasTouch:direct && width===390});
        const cdp=await page.context().newCDPSession(page);
        await cdp.send("Network.enable");
        await cdp.send("Network.emulateNetworkConditions",{offline:false,latency:40,downloadThroughput:1250000,uploadThroughput:500000});
        await cdp.send("Emulation.setCPUThrottlingRate",{rate:2});
        await page.addInitScript(()=>{
          const perf=window.lab={lcp:0,cls:0,interactions:[]};
          new PerformanceObserver(e=>e.getEntries().forEach(i=>perf.lcp=i.startTime)).observe({type:"largest-contentful-paint",buffered:true});
          new PerformanceObserver(e=>e.getEntries().forEach(i=>{if(!i.hadRecentInput)perf.cls+=i.value;})).observe({type:"layout-shift",buffered:true});
          new PerformanceObserver(e=>e.getEntries().forEach(i=>{if(i.interactionId) perf.interactions.push(i.duration);})).observe({type:"event",durationThreshold:16,buffered:true});
        });
        await page.goto(pages[version] + (version === "despues" ? "/pizza-mia" : "/"),{timeout:60000});
        await page.waitForTimeout(800);
        const nav=await page.evaluate(()=>{
          const list=[...performance.getEntriesByType("resource"),...performance.getEntriesByType("navigation")];
          return {lcp:Math.round(lab.lcp),cls:+lab.cls.toFixed(4),bytes:list.reduce((s,e)=>s+e.transferSize,0),
            js:list.filter(e=>e.name.match(/\.js(\?|$)/)).reduce((s,e)=>s+e.transferSize,0),
            overflow:document.documentElement.scrollWidth>innerWidth};
        });
        const action=version==="antes"?"Personalizar Pepperoni":/^Pepperoni ·/;
        const button=page.getByRole("button",{name:action,exact:true}).first();
        if (direct) {
          await button.scrollIntoViewIfNeeded();
          const {x,y,width:w,height:h} = await button.boundingBox();
          await page.waitForTimeout(350);
          if (width===390) await page.touchscreen.tap(x+w/2,y+h/2);
          else await page.mouse.click(x+w/2,y+h/2);
          if(version==="despues") assert.equal(await button.getAttribute("aria-pressed"),"true");
          else await page.getByRole("dialog").first().waitFor({state:"visible",timeout:3000});
        } else await button.click();
        await page.waitForTimeout(450);
        // Un fotograma muy lento puede publicarse después de la primera lectura.
        // No sustituir muestras ausentes por ceros ni descartarlas del p75.
        if (version === "despues") {
          assert.equal(await button.getAttribute("aria-pressed"), "true");
          await page.locator(".mia-piece").nth(12).waitFor({ state:"attached" });
        }
        if (!await page.evaluate(()=>lab.interactions.length)) {
          await page.waitForFunction(()=>lab.interactions.length > 0,null,{timeout:3500}).catch(()=>{});
        }
        const latency=await page.evaluate(()=>Math.max(0,...lab.interactions)||null);
        assert.ok(nav.lcp>0&&!nav.overflow);
        samples.push({width,round,version,...nav,interactionMs:latency});
        console.log(samples.at(-1));
        writeFileSync(output,JSON.stringify({browser:browser.version(),samples},null,2));
        await page.context().close();
      }
    }
  }
} finally {await browser.close();}

for(const width of [390,1440]) {
  const times=samples.filter(s=>s.version==="despues"&&s.width===width).map(s=>s.interactionMs);
  assert.equal(times.length,confirm?10:5);
  assert.ok(times.every(Number.isFinite),"Falta una medición de Event Timing");
  times.sort((a,b)=>a-b);
  const p75=times[Math.ceil(times.length*0.75)-1];
  console.log(width, "p75",p75,"ms");
  if(p75>=200) process.exitCode=1;
}
