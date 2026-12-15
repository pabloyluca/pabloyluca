-- Amplía la partida protegida por las políticas existentes. Sin nuevos permisos,
-- valores por defecto ni actualizaciones de compras anteriores.
alter table public.order_items add column mia jsonb
  check (mia is null or (
    jsonb_typeof(mia)='object'
    and mia ?& array['version','selection','items','basePrice','extraPrice','cost','partial']
    and jsonb_typeof(mia->'items')='array' and jsonb_array_length(mia->'items')>0
    and (mia->>'basePrice')::int + (mia->>'extraPrice')::int = unit_price
    and (mia->>'cost')::int = partial_cost
  ));

create function public.pl_lock_mia_snapshot() returns trigger
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if old.mia is not null or (tg_op='UPDATE' and new.mia is not null) then
    raise exception 'La partida PIZZA MIA es inmutable' using errcode='23514';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end
$$;
revoke all on function public.pl_lock_mia_snapshot() from public;
create trigger pl_lock_mia_snapshot before update or delete on public.order_items
  for each row execute function public.pl_lock_mia_snapshot();
