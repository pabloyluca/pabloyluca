create schema if not exists pl_finance;
create table pl_finance.pos_income_history (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders(id),
  actor text not null,
  created_at timestamptz not null default now(),
  previous_amount integer not null check (previous_amount >= 0),
  new_amount integer not null check (new_amount between 0 and 100000000 and new_amount <> previous_amount),
  reason text not null check (length(trim(reason)) between 1 and 300)
);
create index pos_income_order_history on pl_finance.pos_income_history(order_id,id);
alter table pl_finance.pos_income_history enable row level security;

-- El historial y el ingreso se confirman en la misma transacción. El recibo de pago conserva el cobro original.
create function pl_finance.apply_pos_income() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  list_total integer;
  reduction integer;
begin
  select subtotal + fee into strict list_total from public.orders
    where id=new.order_id and channel='pos' and payment_gateway='manual'
      and payment_status='manual' and settled_payment_id='pos/' || id::text
      and total=new.previous_amount for update;
  reduction := greatest(0,list_total-new.new_amount);
  update public.orders set total=new.new_amount, discount=reduction,
    pos_surcharge=greatest(0,new.new_amount-list_total) where id=new.order_id;
  update public.finance_sales set gross=greatest(list_total,new.new_amount), discount=reduction
    where order_id=new.order_id and channel='pos' and gross-discount=new.previous_amount;
  if not found then raise exception 'El ingreso registrado cambió. Actualiza el pedido.'; end if;
  return new;
end $$;
revoke all on function pl_finance.apply_pos_income() from public;
create trigger record_pos_income after insert on pl_finance.pos_income_history
  for each row execute function pl_finance.apply_pos_income();

do $$
begin
  if not exists(select 1 from pg_roles where rolname='pl_catalog_editor') then return; end if;
  grant usage on schema pl_finance to pl_catalog_editor;
  grant select on pl_finance.pos_income_history to pl_catalog_editor;
  grant insert(order_id,actor,previous_amount,new_amount,reason) on pl_finance.pos_income_history to pl_catalog_editor;
  create policy pos_income_read on pl_finance.pos_income_history for select to pl_catalog_editor using
    (exists(select 1 from public.profiles p where p.id=nullif(current_setting('pl.staff_id',true),'')::uuid and p.role in ('ADMIN','OWNER')));
  create policy pos_income_admin on pl_finance.pos_income_history for insert to pl_catalog_editor with check
    (actor=current_setting('pl.staff_id',true) and exists(select 1 from public.profiles p where p.id=actor::uuid and p.role='ADMIN'));
  create policy pos_admin_adjustment on public.orders as restrictive for insert to pl_catalog_editor with check
    (channel<>'pos' or (discount=0 and pos_surcharge=0) or exists(select 1 from public.profiles p
      where p.id=nullif(current_setting('pl.staff_id',true),'')::uuid and p.role='ADMIN'));
end $$;
