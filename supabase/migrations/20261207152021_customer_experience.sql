-- Preferencias de Auth y vínculo con pedidos existentes. profiles sólo contiene personal.
create table public.customer_preferences (
  user_id uuid primary key,
  name text not null default '' check(length(name)<=100),
  phone text not null default '' check(length(phone)<=20),
  addresses jsonb not null default '[]' check(jsonb_typeof(addresses)='array' and jsonb_array_length(addresses)<=8)
);
create table public.customer_orders (
  order_id uuid primary key references public.orders(id),
  user_id uuid not null
);
create index customer_orders_owner on public.customer_orders(user_id);
alter table public.customer_preferences enable row level security;
alter table public.customer_orders enable row level security;
revoke all on public.customer_preferences, public.customer_orders from public;
do $migration$
begin
  if to_regclass('auth.users') is not null then
    alter table public.customer_preferences add foreign key(user_id) references auth.users(id) on delete cascade;
    alter table public.customer_orders add foreign key(user_id) references auth.users(id) on delete cascade;
  end if;
  if exists(select from pg_roles where rolname='anon') then
    revoke all on public.customer_preferences, public.customer_orders from anon;
  end if;
  if exists(select from pg_roles where rolname='authenticated') then
    revoke all on public.customer_preferences, public.customer_orders from authenticated;
    -- Sin acceso directo desde la Data API. Las escrituras requieren identidad validada en servidor.
    create policy own_preferences on public.customer_preferences for select to authenticated using(user_id=(select auth.uid()));
    create policy own_links on public.customer_orders for select to authenticated using(user_id=(select auth.uid()));
  end if;
  if exists(select from pg_roles where rolname='pl_web_checkout') then
    grant select,insert,update on public.customer_preferences to pl_web_checkout;
    grant select,insert on public.customer_orders to pl_web_checkout;
    create policy web_preferences on public.customer_preferences to pl_web_checkout
      using(user_id=nullif(current_setting('pl.customer_id',true),'')::uuid)
      with check(user_id=nullif(current_setting('pl.customer_id',true),'')::uuid);
    create policy web_links on public.customer_orders to pl_web_checkout
      using(user_id=nullif(current_setting('pl.customer_id',true),'')::uuid)
      with check(user_id=nullif(current_setting('pl.customer_id',true),'')::uuid);
  end if;
end
$migration$;
