-- Los pedidos anteriores conservan su flujo de conciliación por webhook.
alter table orders add column payment_gateway text not null default 'legacy',
  add column zone_id uuid, add column promo_code text;
alter table payments add column method text, add column net integer,
  add column taxes integer, add column credited_at timestamptz, add column provider_created_at timestamptz;

create table mp_settings (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false,
  credit boolean not null default true, debit boolean not null default true,
  opens text, closes text, weekdays integer[] not null default '{1,2,3,4,5,6,0}',
  check(not enabled or ((credit or debit) and opens is not null and closes is not null and cardinality(weekdays)>0))
);
insert into mp_settings(singleton) values(true);

-- Una sola operación de creación por pedido, incluso al perder la respuesta HTTP.
create table mp_attempts (
  order_id uuid primary key references orders,
  payment_id text unique, created_at timestamptz not null default now(),
  checked_at timestamptz, challenge jsonb, error text
);
create table mp_refunds (
  id uuid primary key, payment_id text not null references payments, actor uuid not null,
  amount integer not null check(amount>0), reason text not null,
  state text not null default 'pending' check(state in ('pending','accepted','failed')),
  provider_id text unique, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index mp_one_pending_refund on mp_refunds(payment_id) where state='pending';
create index mp_refunds_payment on mp_refunds(payment_id);
create index if not exists payments_order_idx on payments(order_id);
create table mp_webhook_audit (
  id bigint generated always as identity primary key, received_at timestamptz not null default now(),
  payment_id text, result text not null
);
alter table mp_settings enable row level security;
alter table mp_attempts enable row level security;
alter table mp_refunds enable row level security;
alter table mp_webhook_audit enable row level security;
do $$ begin
  if exists(select 1 from pg_roles where rolname='anon') then
    revoke all on mp_settings,mp_attempts,mp_refunds,mp_webhook_audit from anon,authenticated;
  end if;
end $$;
alter table mp_refunds add column target_refunded integer not null;
