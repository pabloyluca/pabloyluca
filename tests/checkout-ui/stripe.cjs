// Sólo se carga en el servidor de Playwright. El SDK de Stripe no sale a la red.
const https = require("node:https");
const { Writable, Readable } = require("node:stream");
const env = process.env;
if (env.COMMERCE_MODE !== "sandbox" || env.PABLO_DATA_DIR !== "memory://" ||
    env.APP_URL !== "https://localhost:3291" || env.ENABLE_REAL_PAYMENTS !== "false" ||
    !env.STRIPE_TEST_SECRET_KEY.startsWith("rk_test_")) throw Error("Se requiere el sandbox aislado");

let payment, reads = 0;
const wallet = { type: "card", card: { wallet: { type: "apple_pay" } } };
function reply(method, path, body) {
  if (method === "GET" && path === "/v1/account") return [200, {
    id:env.STRIPE_TEST_ACCOUNT_ID, country:"MX", default_currency:"mxn",
    charges_enabled:true, payouts_enabled:true, capabilities:{card_payments:"active"},
  }];
  if (method === "GET" && path === "/v1/payment_method_domains") return [200,{data:[{
    enabled:true, livemode:false, domain_name:"localhost", apple_pay:{status:"active"},
    google_pay:{status:"active"}, link:{status:"active"},
  }]}];
  if (method === "GET" && path === "/v1/confirmation_tokens/ctoken_local") return [200,{
    id:"ctoken_local", livemode:false, payment_method_preview:wallet,
  }];
  if (method === "POST" && path === "/v1/payment_intents" && !payment) {
    const params = new URLSearchParams(body);
    const amount = Number(params.get("amount"));
    payment = {
      id:"pi_qa_webhook", livemode:false, created:Math.floor(Date.now()/1000),
      status:"processing", currency:params.get("currency"), amount,
      metadata:Object.fromEntries(["pl_method","pl_order","pl_attempt"].map(k=>[k,params.get("metadata["+k+"]")])),
    };
    return [200,payment];
  }
  if (method === "GET" && path === "/v1/payment_intents/pi_qa_webhook" && payment) {
    if (++reads === 1) return [200,payment];
    if (reads === 2) return [503,{error:{type:"api_error",message:"Interrupción simulada"}}];
    const amount = payment.amount;
    return [200,{ ...payment, status:"succeeded", amount_received:amount, latest_charge:{
      id:"ch_local", payment_intent:payment.id, paid:true, captured:true, livemode:false,
      amount_captured:amount, amount_refunded:0, currency:"mxn", payment_method_details:wallet,
      balance_transaction:{ amount, currency:"mxn", fee:500, net:amount-500, status:"pending" },
    }}];
  }
  return [400,{error:{type:"invalid_request_error",message:"Solicitud fuera del contrato"}}];
}
https.request = options => {
  if (options.host !== "api.stripe.com") throw Error("Red externa bloqueada en el piloto local");
  let body = "";
  const req = new Writable({ write(data, _, done) { body += data; done(); } });
  req.setTimeout = () => req;
  req.on("finish", () => {
    const [statusCode, data] = reply(options.method, options.path.split("?")[0], body);
    req.emit("response", Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), {
      statusCode, complete:true, headers:{"content-type":"application/json","stripe-should-retry":"false"},
    }));
  });
  return req;
};
