-- Detalle original de la entrada para trazabilidad de costo y reintentos.
alter table public.inventory_movements add column entry_details jsonb;

-- El rol de conexión del catálogo existe solo en entornos con CMS.
do $migration$
declare
  manager text := $policy$exists (
    select 1 from public.profiles p
    where p.id=nullif(current_setting('pl.staff_id',true),'')::uuid
      and p.role in ('OWNER','ADMIN')
  )$policy$;
  resource text;
begin
  if not exists (select 1 from pg_roles where rolname='pl_catalog_editor') then return; end if;

  grant insert on public.ingredient_purchases, public.inventory_movements,
    public.dough_batches, public.expenses to pl_catalog_editor;
  grant update(status,remaining) on public.dough_batches to pl_catalog_editor;
  grant insert(dedupe,type,recipient,subject,order_id,payload,state), select(dedupe)
    on public.notification_events to pl_catalog_editor;

  foreach resource in array array['ingredient_purchases','dough_batches'] loop
    execute format('create policy pl_inventory_insert on public.%I for insert to pl_catalog_editor with check (%s)',resource,manager);
  end loop;
  execute format('create policy pl_inventory_insert on public.inventory_movements for insert to pl_catalog_editor
    with check (%s and order_id is null and reservation_id is null)',manager);
  execute format('create policy pl_inventory_insert on public.expenses for insert to pl_catalog_editor
    with check (%s and category=''inventory'')',manager);
  execute format('create policy pl_inventory_update on public.dough_batches for update to pl_catalog_editor
    using (%s) with check (%s)',manager,manager);
  -- ON CONFLICT(dedupe) consulta esa clave al deduplicar los avisos de stock.
  execute format('create policy pl_inventory_notice_key on public.notification_events for select to pl_catalog_editor
    using (%s and type=''low_stock'' and order_id is null)',manager);
  execute format('create policy pl_inventory_notice on public.notification_events for insert to pl_catalog_editor
    with check (%s and type=''low_stock'' and order_id is null and dedupe like ''low_stock/%%'')',manager);
end
$migration$;
