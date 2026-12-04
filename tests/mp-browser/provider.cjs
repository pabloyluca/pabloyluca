// Solo el proceso de Playwright carga este transporte, en PostgreSQL efímero.
if (
  process.env.PABLO_DATA_DIR !== "memory://" ||
  process.env.MP_ENVIRONMENT !== "test"
)
  throw Error("Sandbox de pruebas requerido");
const original = global.fetch;
const payments = new Map();
const preferences = new Map();
const sequences = {80001:["pending","approved","approved","refunded"],80002:["rejected"],80003:["cancelled"]};
global.fetch = async (input, options = {}) => {
  const path = new URL(input.url || input);
  if (path.origin !== "https://api.mercadopago.com")
    return original(input, options);
  if (path.pathname === "/checkout/preferences") {
    const body = JSON.parse(options.body);
    const ref = body.external_reference;
    if (preferences.has(ref) || options.method !== "POST" || body.items[0].currency_id !== "MXN"
        || body.items[0].quantity !== 1 || !body.notification_url.startsWith("https://checkout.example.invalid/")
        || !Object.values(body.back_urls).every(url => url.startsWith("https://checkout.example.invalid/seguimiento/"))
        || new Date(body.expiration_date_to) <= new Date()) return new Response(null,{status:422});
    const id = String(80001 + preferences.size);
    preferences.set(ref, id);
    payments.set(id, { id, status: "pending", collector_id: 55, live_mode: false,
      currency_id: "MXN", external_reference: ref, transaction_amount: body.items[0].unit_price,
      transaction_details: {net_received_amount: body.items[0].unit_price - 4}, fee_details: [{fee_payer:"collector",amount:4}],
      date_last_updated:new Date().toISOString() });
    return Response.json({id:"qa-"+id,sandbox_init_point:"https://sandbox.mercadopago.com.mx/checkout/v1/redirect?pref_id="+id});
  }
  if(path.pathname==="/v1/payments/search") return Response.json({results:[]});
  if (path.pathname === "/v1/payment_methods")
    return Response.json([
      { id: "visa", status: "active", payment_type_id: "credit_card" },
    ]);
  if (path.pathname === "/v1/payments") {
    const form = JSON.parse(options.body);
    const id = String(70001 + payments.size);
    payments.set(id, {
      id,
      status: "pending",
      collector_id: 55,
      live_mode: false,
      external_reference: form.external_reference,
      payment_method_id: "visa",
      currency_id: "MXN",
      transaction_amount: form.transaction_amount,
      date_last_updated: new Date().toISOString(),
      three_ds_info: {
        external_resource_url: "https://challenge.example.invalid",
        creq: "qa-challenge",
      },
    });
    return Response.json(payments.get(id));
  }
  const id = path.pathname.split("/").pop();
  const p = payments.get(id);
  if (p && Number(id) >= 80001) {
    // La secuencia representa lecturas sucesivas de la API para cada escenario.
    const states=sequences[id] || ["pending"];
    const status = states.length > 1 ? states.shift() : states[0];
    return Response.json({...p,status,date_last_updated: new Date(Date.parse(p.date_last_updated)+["pending","approved","refunded","rejected","cancelled"].indexOf(status)*1000).toISOString()});
  }
  if (p)
    return Response.json({
      ...p,
      status: "approved",
      date_last_updated: new Date().toISOString(),
    });
  throw Error("Solicitud no contemplada en el contrato de pruebas.");
};
