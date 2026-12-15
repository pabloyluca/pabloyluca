-- Sólo se vincula una autorización opaca con un pedido. No se copia el domicilio.
create table public.checkout_profiles (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  order_id uuid not null references public.orders(id) on delete cascade,
  expires_at timestamptz not null default (now() + interval '30 days')
);
create index checkout_profiles_expiration on public.checkout_profiles (expires_at);
create index checkout_profiles_order on public.checkout_profiles (order_id);
alter table public.checkout_profiles enable row level security;
revoke all on public.checkout_profiles from public;
do $migration$
begin
  if exists (select from pg_roles where rolname='anon') then
    revoke all on public.checkout_profiles from anon;
  end if;
  if exists (select from pg_roles where rolname='authenticated') then
    revoke all on public.checkout_profiles from authenticated;
  end if;
  if exists (select from pg_roles where rolname='pl_web_checkout') then
    grant select, insert(token_hash,order_id), delete on public.checkout_profiles to pl_web_checkout;
    create policy checkout_device on public.checkout_profiles to pl_web_checkout
      using (token_hash=current_setting('pl.checkout_device',true) or expires_at<=now())
      with check (token_hash=current_setting('pl.checkout_device',true) and
        exists (select from public.orders o where o.id=order_id and o.channel='store' and o.status='pending'));
  end if;
end
$migration$;
