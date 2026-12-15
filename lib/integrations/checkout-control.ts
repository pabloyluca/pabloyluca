import "server-only";
import { z } from "zod";
import type { CheckoutFlags, PaymentControlData, ProviderStatus } from "../checkout-types";
import { db, webDb } from "../db";
import { isSandbox } from "../mode";
import { lock, requireState } from "../domain/common";
import { gateway, configuration, simulator, paymentSettings } from "./mp-config";
import { paymentConnectionIdentity } from "./mercadopago";
import { capabilities, stripeConfig, stripeRelease, wallets } from "./stripe-config";

const eventInput = z.object({
  session: z.uuid(), method: z.enum(["apple_pay","google_pay","link","brick"]).optional(),
  event: z.enum(["checkout_started","express_checkout_available","payment_method_selected",
    "payment_started","payment_cancelled","payment_failed"]),
}).strict();
function device(req: Request) {
  const ua = req.headers.get("user-agent") || "";
  return /iPhone|iPad|iPod/i.test(ua) ? "ios" : /Android/i.test(ua) ? "android" :
    /Windows|Macintosh|Linux/i.test(ua) ? "desktop" : "other";
}
export async function collectEvent(req: Request, raw: unknown) {
  const v = eventInput.parse(raw);
  await (await webDb()).query(
    "insert into checkout_events(session_id,event,method,device) values($1,$2,$3,$4) on conflict do nothing",
    [v.session,v.event,v.method || "",device(req)]);
}
// El navegador nunca controla ni el vínculo a una orden ni el resultado del pago.
export async function attachCheckout(req: Request, orderId: string) {
  const session = z.uuid().safeParse(req.headers.get("x-pl-checkout"));
  if (!session.success) return;
  try {
    await (await webDb()).query(
      "insert into checkout_events(session_id,event,device,order_id) values($1,'order_created',$2,$3) on conflict do nothing",
      [session.data,device(req),orderId]);
  } catch { console.warn("[checkout] Métrica de sesión omitida"); }
}
const flagSchema = z.object({
  express: z.boolean(), apple_pay: z.boolean(), google_pay: z.boolean(), link: z.boolean(), brick: z.boolean(),
}).strict();
export async function currentFlags() {
  const [flags] = await (await webDb()).query<CheckoutFlags>(
    "select express,apple_pay,google_pay,link,brick from checkout_flags where singleton");
  return flagSchema.parse(flags);
}
export async function saveFlags(actor: string, raw: unknown) {
  const f = flagSchema.parse(raw);
  if (!f.brick) {
    requireState(isSandbox(), "Mercado Pago debe permanecer activo en producción.");
    requireState(f.express && wallets.some(k => f[k]), "Mantén al menos un método disponible.");
    const { methods } = await capabilities(stripeConfig(true));
    requireState(methods.some(k => f[k]), "Activa y verifica una wallet antes de deshabilitar el Brick.");
  }
  await (await db()).tx(async d => {
    await d.query("select set_config('pl.staff_id',$1,true)", [actor]);
    await lock(d);
    const [saved] = await d.query(
      "update checkout_flags set express=$1,apple_pay=$2,google_pay=$3,link=$4,brick=$5 where singleton returning singleton",
      [f.express,f.apple_pay,f.google_pay,f.link,f.brick]);
    requireState(saved, "No tienes permiso para modificar los pagos.", 403);
    await d.query("insert into audit_logs(actor,action,entity) values($1,'checkout.flags',$2)", [actor,JSON.stringify(f)]);
  });
}

async function providers(flags: CheckoutFlags, actor: string) {
  const d = await webDb();
  const [dates] = await d.query<{ stripe: string|null; mp: string|null; hook: string|null }>(
    `select (select max(checked_at) from stripe_attempts) stripe,
    (select max(checked_at) from mp_attempts) mp,
    (select max(received_at) from stripe_webhook_audit where result='processed') hook`);
  const mpAudit = await (await db()).tx(async tx => {
    await tx.query("select set_config('pl.staff_id',$1,true)", [actor]);
    return tx.query<{ received_at: string; result: string }>("select received_at,result from mp_webhook_audit order by received_at desc limit 10");
  });
  const mp: ProviderStatus = {
    configured: false, connection: "Sin verificar", environment: gateway() === "production" ? "Producción" : simulator() ? "Simulador local" : "Sandbox",
    methods: [], domain: "No requiere alta de wallets en Brick", webhook: mpAudit[0]?.received_at || null,
    reconciliation: dates.mp, errors: mpAudit.filter(r=>r.result.startsWith("Error")).slice(0,3).map(r=>r.result.split(" · ")[0]),
  };
  const stripe: ProviderStatus = {
    configured: false, connection: "Pendiente de configuración", environment: gateway() === "production" ? "Producción" : "Sandbox",
    methods: [], domain: "Sin verificar", webhook: dates.hook, reconciliation: dates.stripe, errors: [],
  };
  const errors = await d.query<{ provider: string; reason: string }>(
    `select * from (
       select 'stripe' provider,'Webhook '||result reason,received_at as ts from stripe_webhook_audit where result in ('failed','invalid')
       union all select 'stripe','Conciliación pendiente',checked_at from stripe_attempts where error is not null and status<>'cancelled'
       union all select 'mp','Incidencia de cobro',checked_at from mp_attempts where error is not null
     ) e order by ts desc limit 6`);
  for (const e of errors) (e.provider === "mp" ? mp : stripe).errors.push(e.reason);
  await Promise.all([
    (async () => {
      if (simulator()) { mp.connection = "Simulado"; mp.methods = flags.brick ? ["Simulador"] : []; return; }
      try {
        configuration(false,true);
        mp.configured = true;
        const [identity, cfg] = await Promise.all([paymentConnectionIdentity(),paymentSettings(d)]);
        const ok = identity.collectorMatches && identity.seller.mexican &&
          identity.seller.testUser === (gateway() === "test");
        mp.connection = ok ? "Cuenta MX verificada" : "Revisar cuenta o entorno";
        if (flags.brick && cfg.enabled && ok) mp.methods = [cfg.credit && "Crédito", cfg.debit && "Débito"].filter(Boolean) as string[];
      } catch { mp.connection = mp.configured ? "Sin conexión" : "Falta configuración"; }
    })(),
    (async () => {
      try {
        const cfg = stripeConfig();
        stripe.configured = true;
        const result = await capabilities(cfg);
        stripe.domain = cfg.domain + (result.verified ? " · registrado" : " · pendiente");
        stripe.connection = result.connected ? "Cuenta MX verificada" : "Cuenta no habilitada";
        try { stripeConfig(true); } catch { stripe.connection += " · activación pendiente"; return; }
        const pilot = stripeRelease().mode === "pilot";
        if (pilot) stripe.connection += " · piloto restringido de Apple Pay";
        const names = { apple_pay: "Apple Pay", google_pay: "Google Pay", link: "Link" };
        stripe.methods = flags.express
          ? result.methods.filter(m => flags[m] && (!pilot || m === "apple_pay")).map(m => names[m]) : [];
      } catch { if (stripe.configured) stripe.connection = "Sin conexión"; }
    })(),
  ]);
  return { stripe, mercadopago: mp };
}
export async function paymentControl(actor: string): Promise<PaymentControlData> {
  const flags = await currentFlags(), d = await webDb();
  const [health, [funnel], sales, transactions, reviews] = await Promise.all([
    providers(flags,actor),
    d.query<PaymentControlData["funnel"]>(`
      with sessions as (
        select session_id, min(at) filter(where event in ('checkout_started','order_created')) as start_at,
          (array_agg(order_id) filter(where order_id is not null))[1] as order_id,
          bool_or(event='express_checkout_available') available, bool_or(event='payment_cancelled') cancelled,
          bool_or(event='payment_failed') failed, bool_or(event='payment_method_selected') selected,
          bool_or(event='payment_started') attempts
        from checkout_events where at>=now()-interval '30 days' group by session_id
      )
      select count(*)::int started,count(o.paid_at)::int completed,
        count(*) filter(where o.paid_at is null and coalesce(o.expires_at,start_at+interval '15 minutes')<=now())::int abandoned,
        round(avg(extract(epoch from o.paid_at-start_at)))::int seconds,
        count(*) filter(where available)::int available,count(*) filter(where cancelled)::int cancelled,
        count(*) filter(where failed)::int failed,count(*) filter(where selected)::int selected,
        count(*) filter(where attempts)::int attempts
      from sessions s left join orders o on o.id=s.order_id where start_at is not null`),
    d.query<PaymentControlData["sales"][number]>(`
      select coalesce(p.provider,case when o.payment_gateway='simulator' then 'Simulador' else 'mercadopago' end) provider,
        coalesce(p.method,'Sin detalle') method, coalesce(e.device,'Sin atribuir') device,
        count(*)::int as count, sum(p.amount)::float8 gross,sum(p.refunded)::float8 refunded,
        case when count(p.fee)=count(*) then sum(p.fee)::float8 end fee,
        case when count(p.net)=count(*) then sum(p.net)::float8 end net
      from orders o join payments p on p.id=o.settled_payment_id and p.order_id=o.id
      left join checkout_events e on e.order_id=o.id
      where o.channel='store' and o.paid_at>=now()-interval '30 days' and p.currency='MXN'
      group by 1,2,3 order by gross desc`),
    d.query<PaymentControlData["transactions"][number]>(`
      select o.number,o.paid_at as paid,
        coalesce(p.provider,case when o.payment_gateway='simulator' then 'Simulador' else 'mercadopago' end) provider,
        coalesce(p.method,'Sin detalle') method,p.amount gross,p.fee,p.net,p.refunded,
        case when o.status='review' or s.error is not null or m.error is not null then 'Revisar'
          when p.status='disputed' then 'En disputa'
          when p.status='charged_back' then 'Contracargo'
          when p.status='refunded' or (p.refunded>0 and p.refunded=p.amount) then 'Reembolso total'
          when p.refunded>0 then 'Reembolso parcial'
          when p.status<>'approved' then 'Revisar'
          when p.fee is null or p.net is null then 'Desglose pendiente'
          when p.credited_at is null or p.credited_at>now() then 'Saldo pendiente'
          else 'Saldo disponible' end reconciliation
      from orders o join payments p on p.id=o.settled_payment_id and p.order_id=o.id
      left join stripe_attempts s on s.order_id=o.id and s.payment_id=p.id
      left join mp_attempts m on m.order_id=o.id and m.payment_id=p.id
      where o.channel='store' and o.paid_at is not null and p.currency='MXN'
      order by o.paid_at desc,o.number desc limit 15`),
    d.query<PaymentControlData["reviews"][number]>(`
      select o.number::text as number,case when s.id is null then 'Mercado Pago' else 'Stripe' end provider,
        case when o.status='review' then 'Revisión de pago y disponibilidad'
          when o.payment_status='disputed' then 'Disputa abierta' else 'Conciliación pendiente' end reason
      from orders o left join stripe_attempts s on s.order_id=o.id and s.status<>'cancelled'
      left join mp_attempts m on m.order_id=o.id
      where o.channel='store' and (o.status='review' or o.payment_status='disputed' or s.error is not null or m.error is not null
        or (o.paid_at is null and o.expires_at<=now() and
           (s.status in ('creating','processing','pending','rejected') or (m.order_id is not null and o.payment_status='processing'))))
      order by o.created_at desc limit 30`),
  ]);
  return { flags, brickRequired: !isSandbox(), ...health, funnel, sales, transactions, reviews };
}
