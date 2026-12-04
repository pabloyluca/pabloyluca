-- El POS y los pedidos web siguen consumiendo únicamente remaining.
create function pl_stock.guard_batch_correction() returns trigger
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if current_user = 'pl_catalog_editor' and not exists (
    select 1 from public.profiles p
    where p.id = nullif(current_setting('pl.staff_id',true),'')::uuid and p.role = 'ADMIN'
  ) then
    raise insufficient_privilege using message = 'Solo ADMIN puede corregir lotes.';
  end if;
  return new;
end
$$;
revoke all on function pl_stock.guard_batch_correction() from public;
create trigger guard_batch_correction before update of
  prepared_at,ferment_start,ferment_hours,expires_at,balls,status on public.dough_batches
  for each row execute function pl_stock.guard_batch_correction();
do $$
begin
  if exists(select from pg_roles where rolname='pl_catalog_editor') then
    grant update(prepared_at,ferment_start,ferment_hours,expires_at,balls) on public.dough_batches to pl_catalog_editor;
  end if;
end
$$;
