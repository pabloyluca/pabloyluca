-- Interacciones anónimas. La compra se deriva de órdenes liquidadas, nunca del navegador.
create table public.pizza_mia_events (
  id uuid primary key,
  at timestamptz not null default now(),
  session_id uuid not null,
  event text not null check (event in (
    'pizza_mia_viewed','pizza_mia_started','ingredient_added','ingredient_removed',
    'half_and_half_enabled','pizza_named','pizza_mia_added_to_cart','pizza_mia_shared','pizza_mia_checkout_started'
  )),
  ingredient text check (ingredient in ('pepperoni','funghi','olive','serrano','salmon','tonno','fresca','arugula','vegan')),
  checkout_id uuid unique,
  check ((event in ('ingredient_added','ingredient_removed'))=(ingredient is not null)),
  check ((event='pizza_mia_checkout_started')=(checkout_id is not null))
);
create index pizza_mia_recent on public.pizza_mia_events(at);
alter table public.pizza_mia_events enable row level security;

-- Los eventos de pago se materializan al leer la vista, incluso si el navegador se cerró.
-- checkout_events.order_id es único. Un pedido mixto cuenta una sola vez.
create view public.pizza_mia_funnel with (security_invoker = true) as
  select at,session_id,event,ingredient from public.pizza_mia_events
  union all
  select o.paid_at,e.session_id,'pizza_mia_purchase_completed',null::text
  from public.orders o
  left join public.checkout_events c on c.order_id=o.id and c.event='order_created'
  left join public.pizza_mia_events e on e.checkout_id=c.session_id
  where o.channel='store' and o.paid_at is not null and o.settled_payment_id is not null
    and (current_user<>'pl_catalog_editor' or exists (
      select from public.profiles p where p.id=nullif(current_setting('pl.staff_id',true),'')::uuid and p.role in ('OWNER','ADMIN')
    ))
    and exists (select from public.order_items i where i.order_id=o.id and i.mia is not null);

revoke all on public.pizza_mia_events,public.pizza_mia_funnel from public;
do $roles$
declare
  manager text := $m$exists(select from public.profiles p where p.id=nullif(current_setting('pl.staff_id',true),'')::uuid and p.role in ('OWNER','ADMIN'))$m$;
  r text;
begin
  foreach r in array array['anon','authenticated'] loop
    if exists(select from pg_roles where rolname=r) then
      execute format('revoke all on public.pizza_mia_events,public.pizza_mia_funnel from %I',r);
    end if;
  end loop;
  if exists(select from pg_roles where rolname='pl_web_checkout') then
    grant insert(id,session_id,event,ingredient,checkout_id) on public.pizza_mia_events to pl_web_checkout;
    create policy mia_collect on public.pizza_mia_events for insert to pl_web_checkout with check (true);
  end if;
  if exists(select from pg_roles where rolname='pl_catalog_editor') then
    grant select on public.pizza_mia_events,public.pizza_mia_funnel to pl_catalog_editor;
    grant select(session_id,event,order_id) on public.checkout_events to pl_catalog_editor;
    execute format('create policy mia_metrics on public.pizza_mia_events for select to pl_catalog_editor using (%s)',manager);
    execute format('create policy mia_attribution on public.checkout_events for select to pl_catalog_editor using (%s and event=''order_created'')',manager);
  end if;
end
$roles$;
