-- El servidor web puede observar los interruptores, nunca activarlos.
create table public.checkout_flags (
  singleton boolean primary key default true check(singleton),
  express boolean not null default false,
  apple_pay boolean not null default false,
  google_pay boolean not null default false,
  link boolean not null default false,
  brick boolean not null default true,
  check(brick or (express and (apple_pay or google_pay or link)))
);
insert into public.checkout_flags(singleton) values(true);

-- Sin IP, user agent, token de seguimiento, carrito ni datos del comprador.
create table public.checkout_events (
  session_id uuid not null,
  event text not null check (event in ('checkout_started','express_checkout_available',
    'payment_method_selected','payment_started','payment_cancelled','payment_failed','order_created')),
  method text not null default '' check(method in ('','brick','apple_pay','google_pay','link')),
  device text not null check(device in ('ios','android','desktop','other')),
  at timestamptz not null default now(),
  order_id uuid unique references public.orders,
  check ((event='order_created')=(order_id is not null)),
  primary key(session_id,event,method)
);
create index checkout_recent on public.checkout_events(at);
create table public.stripe_webhook_audit (
  event_id text primary key,
  result text not null check(result in ('processed','ignored','failed','invalid')),
  received_at timestamptz not null default now()
);
create index stripe_recent on public.stripe_webhook_audit(received_at);
alter table public.checkout_flags enable row level security;
alter table public.checkout_events enable row level security;
alter table public.stripe_webhook_audit enable row level security;
revoke all on public.checkout_flags,public.checkout_events,public.stripe_webhook_audit from public;
do $roles$
declare
  manager text := $m$exists(select from public.profiles p where p.id=nullif(current_setting('pl.staff_id',true),'')::uuid and p.role in ('OWNER','ADMIN'))$m$;
  r text;
begin
  foreach r in array array['anon','authenticated'] loop
    if exists(select from pg_roles where rolname=r) then
      execute format('revoke all on public.checkout_flags,public.checkout_events,public.stripe_webhook_audit from %I',r);
    end if;
  end loop;
  if exists(select from pg_roles where rolname='pl_web_checkout') then
    grant select on public.checkout_flags to pl_web_checkout;
    create policy flags_web on public.checkout_flags for select to pl_web_checkout using (true);
    grant select,insert on public.checkout_events,public.stripe_webhook_audit to pl_web_checkout;
    grant update(result,received_at) on public.stripe_webhook_audit to pl_web_checkout;
    create policy audit_web on public.stripe_webhook_audit to pl_web_checkout using(true) with check(true);
    create policy analytics_web on public.checkout_events to pl_web_checkout using(true)
      with check(order_id is null or exists(select from public.orders o where o.id=order_id and o.channel='store' and o.checkout_flow='bricks' and o.payment_gateway='production'));
  end if;
  if exists(select from pg_roles where rolname='pl_catalog_editor') then
    grant select,update(express,apple_pay,google_pay,link,brick) on public.checkout_flags to pl_catalog_editor;
    execute format('create policy flags_admin on public.checkout_flags to pl_catalog_editor using (%s) with check (%s)',manager,manager);
    execute format('create policy flags_audit on public.audit_logs for insert to pl_catalog_editor with check (%s and actor=current_setting(''pl.staff_id'',true) and action=''checkout.flags'')',manager);
    grant select(received_at,result) on public.mp_webhook_audit to pl_catalog_editor;
    execute format('create policy mp_admin_health on public.mp_webhook_audit for select to pl_catalog_editor using (%s)',manager);
  end if;
end
$roles$;
