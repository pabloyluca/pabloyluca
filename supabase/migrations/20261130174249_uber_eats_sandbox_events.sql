create table public.uber_eats_sandbox_events (
  event_id uuid primary key,
  event_type text not null,
  store_id uuid not null,
  order_id uuid not null,
  event_time bigint not null check (event_time >= 0),
  received_at timestamptz not null default now()
);

alter table public.uber_eats_sandbox_events enable row level security;
revoke all on public.uber_eats_sandbox_events from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.uber_eats_sandbox_events from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on public.uber_eats_sandbox_events from authenticated;
  end if;
end;
$$;
