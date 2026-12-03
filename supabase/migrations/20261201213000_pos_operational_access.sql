-- El rol de conexión comercial actúa con la identidad verificada por el backend.
-- El agente autenticado solo reclama o informa etiquetas del entorno productivo.
do $migration$
declare
  actor text := $sql$nullif(current_setting('pl.staff_id',true),'')::uuid$sql$;
  manager text := format('exists(select 1 from public.profiles p where p.id=%s and p.role in (''OWNER'',''ADMIN''))', actor);
  staff text := format('exists(select 1 from public.profiles p where p.id=%s and p.role in (''OWNER'',''ADMIN'',''KITCHEN''))', actor);
  pos_order text := 'exists(select 1 from public.orders o where o.id=order_id and o.channel=''pos'')';
  pos_item text := 'exists(select 1 from public.order_items i join public.orders o on o.id=i.order_id where i.id=item_id and o.channel=''pos'')';
  worker text := $sql$current_setting('pl.print_agent',true)='production' and payload->>'environment'='PRODUCCION' and payload->>'channel'='VENTA DIRECTA'$sql$;
begin
  if not exists(select 1 from pg_roles where rolname='pl_catalog_editor') then return; end if;

  grant insert on public.orders,public.order_items,public.order_item_units,public.inventory_reservations,
    public.inventory_movements,public.payments,public.finance_sales,public.sandbox_label_jobs to pl_catalog_editor;
  grant update(status,settled_payment_id,updated_at) on public.orders to pl_catalog_editor;
  grant update(status,oven_id,started_at,ends_at,finished_at) on public.order_item_units to pl_catalog_editor;
  grant update(status) on public.inventory_reservations to pl_catalog_editor;
  grant update(remaining) on public.dough_batches to pl_catalog_editor;
  grant select(id,method,order_id) on public.payments to pl_catalog_editor;
  grant select on public.sandbox_label_jobs to pl_catalog_editor;
  grant update(state,lease_until,cups_id,error) on public.sandbox_label_jobs to pl_catalog_editor;

  execute format('create policy pl_pos_new on public.orders for insert to pl_catalog_editor with check
    (%s and pos_operator=(%s)::text and channel=''pos'' and payment_gateway=''manual'' and payment_status=''manual''
      and exists(select 1 from public.store_settings where singleton and (value->>''open'')::boolean))',manager,actor);
  execute format('create policy pl_pos_update on public.orders for update to pl_catalog_editor using (%s and channel=''pos'') with check (%s and channel=''pos'')',staff,staff);
  execute format('create policy pl_pos_items on public.order_items for insert to pl_catalog_editor with check (%s and %s)',manager,pos_order);
  execute format('create policy pl_pos_units on public.order_item_units for insert to pl_catalog_editor with check (%s and %s)',manager,pos_item);
  execute format('create policy pl_pos_unit_state on public.order_item_units for update to pl_catalog_editor using (%s and %s) with check (%s and %s)',staff,pos_item,staff,pos_item);
  execute format('create policy pl_pos_reserve on public.inventory_reservations for insert to pl_catalog_editor with check (%s and %s and status=''held'')',manager,pos_order);
  execute format('create policy pl_pos_consume on public.inventory_reservations for update to pl_catalog_editor using (%s and %s) with check (%s and %s and status=''consumed'')',manager,pos_order,manager,pos_order);
  execute format('create policy pl_pos_dough on public.dough_batches for update to pl_catalog_editor using (%s and status=''ready'') with check (%s and status=''ready'')',manager,manager);
  execute format('create policy pl_pos_movement on public.inventory_movements for insert to pl_catalog_editor with check (%s and %s and reservation_id is not null and type=''consumption'')',manager,pos_order);
  execute format('create policy pl_pos_tender on public.payments for insert to pl_catalog_editor with check (%s and %s and status=''manual'')',manager,pos_order);
  execute format('create policy pl_pos_receipt on public.payments for select to pl_catalog_editor using (%s and %s)',manager,pos_order);
  execute format('create policy pl_pos_sale on public.finance_sales for insert to pl_catalog_editor with check (%s and %s and channel=''pos'')',manager,pos_order);
  execute format('create policy pl_pos_label on public.sandbox_label_jobs for insert to pl_catalog_editor with check (%s and %s and original and payload->>''environment''=''PRODUCCION'' and payload->>''channel''=''VENTA DIRECTA'')',manager,pos_order);
  execute format('create policy pl_pos_spool_read on public.sandbox_label_jobs for select to pl_catalog_editor using (%s or (%s and %s))',worker,manager,pos_order);
  execute format('create policy pl_pos_spool_report on public.sandbox_label_jobs for update to pl_catalog_editor using (%s) with check (%s)',worker,worker);
  -- SELECT FOR UPDATE comparte el bloqueo del ERP y del horno con cocina.
  execute format('create policy pl_pos_store_lock on public.store_settings for update to pl_catalog_editor using (singleton and %s) with check (singleton and %s and current_setting(''pl.pos_settings'',true)=''on'')',staff,manager);
  execute format('create policy pl_pos_oven_read on public.ovens for select to pl_catalog_editor using (id=''primary'' and %s)',staff);
  execute format('create policy pl_pos_oven_lock on public.ovens for update to pl_catalog_editor using (id=''primary'' and %s) with check (false)',staff);
  execute format('create policy pl_pos_kds_signal on public.store_signals for update to pl_catalog_editor using (%s and topic in (''kitchen'',''staff'',''public'')) with check (%s and topic in (''kitchen'',''staff'',''public''))',staff,staff);
  execute format('create policy pl_pos_kds_audit on public.audit_logs for insert to pl_catalog_editor with check (%s and actor=(%s)::text and action in (''unit.start'',''unit.extend'',''unit.ready'',''order.accept'',''order.ready'',''order.pickup''))',staff,actor);
end
$migration$;
