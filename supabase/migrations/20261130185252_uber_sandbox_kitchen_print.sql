alter table uber_eats_sandbox_events add column processed_at timestamptz, add column last_error text, add column available_at timestamptz not null default now();
create index uber_events_waiting on uber_eats_sandbox_events(received_at) where processed_at is null;
create table uber_sandbox_orders (
  external_id uuid primary key, store_id uuid not null,
  local_id uuid unique references orders, display_id text, source text not null check(source in ('fixture','api')),
  state text not null check(state in ('reserved','accepted','review','cancelled')),
  ready_at timestamptz, accepted_at timestamptz, issue text, ready_sync text,
  created_at timestamptz not null default now()
);
create table sandbox_label_jobs (
  id uuid primary key default gen_random_uuid(), order_id uuid not null references orders,
  batch uuid not null, original boolean not null, box integer not null, payload jsonb not null,
  state text not null default 'queued' check(state in ('queued','leased','submitted','completed','attention','cancelled')),
  available_at timestamptz not null default now(), lease_until timestamptz,
  cups_id integer, error text, created_at timestamptz not null default now(),
  unique(order_id,batch,box)
);
create unique index sandbox_label_original on sandbox_label_jobs(order_id,box) where original;
create index sandbox_label_pending on sandbox_label_jobs(available_at) where state in ('queued','leased','submitted');
alter table uber_sandbox_orders enable row level security;
alter table sandbox_label_jobs enable row level security;
revoke all on uber_sandbox_orders,sandbox_label_jobs from public;
do $$ declare role_name text; begin
  foreach role_name in array array['anon','authenticated'] loop
    if exists(select from pg_roles where rolname=role_name) then
      execute format('revoke all on uber_sandbox_orders,sandbox_label_jobs from %I',role_name);
    end if;
  end loop;
end $$;
