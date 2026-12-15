-- payment_gateway conserva el entorno de la orden. El proveedor pertenece al
-- cobro individual. Los registros históricos y del POS se dejan intactos.
alter table public.payments add column provider text
  check (provider in ('mercadopago','stripe'));

-- Un intento se confirma en la base antes de contactar a Stripe. Nunca
-- almacenar el ConfirmationToken, client_secret ni instrumentos de pago.
create table public.stripe_attempts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders,
  payment_id text unique check (payment_id ~ '^pi_[A-Za-z0-9_]{1,96}$'),
  environment text not null check (environment in ('test','production')),
  method text not null check (method in ('apple_pay','google_pay','link')),
  status text not null default 'creating' check (status in
    ('creating','pending','processing','approved','rejected','cancelled','refunded','disputed','charged_back')),
  created_at timestamptz not null default now(),
  checked_at timestamptz,
  error text,
  check (status in ('creating','cancelled') or payment_id is not null)
);
-- Un rechazo aún puede admitir otra confirmación en Stripe. Sólo la
-- cancelación verificada de ese Intent libera el pedido para otra pasarela.
create unique index stripe_attempt_active on public.stripe_attempts(order_id) where status<>'cancelled';
create index stripe_attempt_checked on public.stripe_attempts(checked_at) where status<>'cancelled';
alter table public.stripe_attempts enable row level security;
revoke all on public.stripe_attempts from public;
do $roles$
begin
  if exists(select from pg_roles where rolname='anon') then
    revoke all on public.stripe_attempts from anon;
  end if;
  if exists(select from pg_roles where rolname='authenticated') then
    revoke all on public.stripe_attempts from authenticated;
  end if;
  if exists(select from pg_roles where rolname='pl_web_checkout') then
    grant select,insert,update(payment_id,status,checked_at,error) on public.stripe_attempts to pl_web_checkout;
    create policy web_stripe on public.stripe_attempts to pl_web_checkout
      using (environment='production' and exists(
        select from public.orders o where o.id=order_id and o.channel='store'
          and o.checkout_flow='bricks' and o.payment_gateway='production'))
      with check (environment='production' and exists(
        select from public.orders o where o.id=order_id and o.channel='store'
          and o.checkout_flow='bricks' and o.payment_gateway='production'));
  end if;
end
$roles$;

-- Defensa adicional durante una reversión del código. Serializar por pedido
-- también a los servidores antiguos que sólo conocen mp_attempts.
create function public.pl_guard_payment_attempt() returns trigger
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  perform 1 from public.orders where id=new.order_id for update;
  if tg_table_name='mp_attempts' then
    if exists(select from public.stripe_attempts where order_id=new.order_id and status<>'cancelled') then
      raise exception 'Hay un pago express en curso' using errcode='23505';
    end if;
  elsif exists(select from public.mp_attempts where order_id=new.order_id)
    or exists(select from public.payment_preferences where order_id=new.order_id) then
    raise exception 'Hay un pago de Mercado Pago en curso' using errcode='23505';
  end if;
  return new;
end
$$;
revoke all on function public.pl_guard_payment_attempt() from public;
create trigger pl_guard_mp_attempt before insert on public.mp_attempts
  for each row execute function public.pl_guard_payment_attempt();
create trigger pl_guard_stripe_attempt before insert on public.stripe_attempts
  for each row execute function public.pl_guard_payment_attempt();
