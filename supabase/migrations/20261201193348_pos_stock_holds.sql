-- El catálogo solo necesita la suma reservada por recurso, nunca pedidos o clientes.
create schema if not exists pl_stock;
revoke all on schema pl_stock from public;
create function pl_stock.active_holds()
returns table(resource_id uuid, is_batch boolean, quantity numeric)
language sql stable security definer set search_path = pg_catalog as $$
  select coalesce(r.ingredient_id,r.batch_id), r.batch_id is not null, sum(r.quantity)
  from public.inventory_reservations r join public.orders o on o.id=r.order_id
  where r.status='held' and o.expires_at>now()
  group by 1,2
$$;
revoke all on function pl_stock.active_holds() from public;
do $$ begin
  if exists(select 1 from pg_roles where rolname='pl_catalog_editor') then
    grant usage on schema pl_stock to pl_catalog_editor;
    grant execute on function pl_stock.active_holds() to pl_catalog_editor;
  end if;
end $$;
