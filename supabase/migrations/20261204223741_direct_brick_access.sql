-- El pool de catálogo sólo asume este rol dentro de la transacción de pago.
-- No hereda los permisos y no puede activar cobros ni cambiar la cocina.
do $migration$
declare
  t text;
  web text := $p$channel='store' and checkout_flow='bricks' and payment_gateway='production'$p$;
  linked text := $p$exists(select 1 from public.orders o where o.id=order_id and o.channel='store'
    and o.checkout_flow='bricks' and o.payment_gateway='production')$p$;
  unit_web text := $p$exists(select 1 from public.order_items i join public.orders o on o.id=i.order_id
    where i.id=item_id and o.channel='store' and o.checkout_flow='bricks' and o.payment_gateway='production')$p$;
  staff text := $p$exists(select 1 from public.profiles p where p.id=nullif(current_setting('pl.staff_id',true),'')::uuid
    and p.role in ('ADMIN','OWNER','KITCHEN'))$p$;
  worker text := $p$current_setting('pl.print_agent',true)='production' and payload->>'channel'='PEDIDO DIRECTO / WEB'
    and payload->>'environment'='PRODUCCION'$p$;
begin
  if not exists(select from pg_roles where rolname='pl_catalog_editor') then return; end if;
  create role pl_web_checkout nologin noinherit nobypassrls;
  grant pl_web_checkout to pl_catalog_editor with inherit false, set true;
  grant usage on schema public,pl_stock to pl_web_checkout;
  grant execute on function pl_stock.active_holds(),public.pl_line_recipe(uuid,text[],boolean) to pl_web_checkout;
  foreach t in array array['products','product_ingredient_labels','ingredients','recipes','recipe_items','dough_batches',
    'store_settings','mp_settings','store_signals','delivery_zones','promotions'] loop
    execute format('grant select on public.%I to pl_web_checkout',t);
    execute format('create policy web_read on public.%I for select to pl_web_checkout using (true)',t);
  end loop;
  grant update(singleton) on public.store_settings to pl_web_checkout;
  create policy web_lock on public.store_settings for update to pl_web_checkout using(singleton) with check(false);
  grant update(version) on public.store_signals to pl_web_checkout;
  create policy web_signal on public.store_signals for update to pl_web_checkout using(true) with check(true);
  grant select,insert,update(status,payment_status,paid_at,estimated_at,updated_at,settled_payment_id)
    on public.orders to pl_web_checkout;
  -- El límite de capacidad incluye también el trabajo activo del POS.
  execute format('create policy web_orders_read on public.orders for select to pl_web_checkout using
    ((%s) or status in (''pending'',''confirmed'',''preparing'',''baking''))',web);
  execute format('create policy web_new on public.orders for insert to pl_web_checkout with check
    (%s and status=''pending'' and paid_at is null and settled_payment_id is null
     and exists(select from public.mp_settings where singleton and enabled and (credit or debit))
     and exists(select from public.store_settings where singleton and (value->>''open'')::boolean
       and (value->>''directEnabled'')::boolean))',web);
  execute format('create policy web_update on public.orders for update to pl_web_checkout using (%s) with check (%s)',web,web);
  grant select,insert on public.order_items,public.order_item_units,public.payment_events,public.inventory_movements,
    public.sandbox_label_jobs,public.payments,public.finance_sales,public.mp_attempts,public.inventory_reservations to pl_web_checkout;
  grant select(order_id) on public.payment_preferences to pl_web_checkout;
  grant update(status,finished_at) on public.order_item_units to pl_web_checkout;
  grant update(status),delete on public.inventory_reservations to pl_web_checkout;
  grant update(status,refunded,fee,updated_at,method,net,taxes,credited_at,provider_created_at) on public.payments to pl_web_checkout;
  grant update(payment_id,checked_at,error,challenge) on public.mp_attempts to pl_web_checkout;
  grant update(refund,fee) on public.finance_sales to pl_web_checkout;
  grant update(state) on public.sandbox_label_jobs to pl_web_checkout;
  grant insert on public.mp_webhook_audit to pl_web_checkout;
  create policy web_audit on public.mp_webhook_audit for insert to pl_web_checkout with check(true);
  foreach t in array array['order_items','payment_events','inventory_movements','payments','finance_sales','mp_attempts','payment_preferences'] loop
    execute format('create policy web_order on public.%I to pl_web_checkout using (%s) with check (%s)',t,linked,linked);
  end loop;
  execute format('create policy web_labels on public.sandbox_label_jobs to pl_web_checkout using (%s)
    with check (%s and original and payload->>''environment''=''PRODUCCION'' and payload->>''channel''=''PEDIDO DIRECTO / WEB'')',linked,linked);
  execute format('create policy web_units on public.order_item_units to pl_web_checkout using (%s) with check (%s)',unit_web,unit_web);
  create policy web_capacity on public.order_items for select to pl_web_checkout using
    (exists(select from public.orders o where o.id=order_id and o.status in ('pending','confirmed','preparing','baking')));
  execute format('create policy web_holds on public.inventory_reservations for select to pl_web_checkout using (%s)',linked);
  execute format('create policy web_reserve on public.inventory_reservations for insert to pl_web_checkout with check (%s and status=''held'')',linked);
  execute format('create policy web_release on public.inventory_reservations for update to pl_web_checkout using (%s and status=''held'') with check (%s and status in (''released'',''consumed''))',linked,linked);
  execute format('create policy web_renew on public.inventory_reservations for delete to pl_web_checkout using (%s and status=''held'')',linked);
  grant update(stock) on public.ingredients to pl_web_checkout;
  grant update(remaining) on public.dough_batches to pl_web_checkout;
  create policy web_stock on public.ingredients for update to pl_web_checkout using
    (exists(select from public.inventory_reservations r where r.ingredient_id=ingredients.id and r.status='held')) with check(stock>=0);
  create policy web_dough on public.dough_batches for update to pl_web_checkout using
    (exists(select from public.inventory_reservations r where r.batch_id=dough_batches.id and r.status='held')) with check(remaining>=0);
  grant insert(dedupe,type,recipient,subject,order_id,payload,state),select(dedupe) on public.notification_events to pl_web_checkout;
  create policy web_dedupe on public.notification_events for select to pl_web_checkout using (true);
  execute format('create policy web_notice on public.notification_events for insert to pl_web_checkout with check
    ((%s) or (order_id is null and type=''low_stock''))',linked);
  execute format('create policy web_kds on public.orders for update to pl_catalog_editor using
    (%s and %s and paid_at is not null) with check (%s and %s and paid_at is not null)',staff,web,staff,web);
  execute format('create policy web_kds_units on public.order_item_units for update to pl_catalog_editor using
    (%s and %s) with check (%s and %s)',staff,unit_web,staff,unit_web);
  execute format('create policy web_kds_notice on public.notification_events for insert to pl_catalog_editor with check (%s and %s)',staff,linked);
  execute format('create policy web_dispatch_audit on public.audit_logs for insert to pl_catalog_editor with check
    (%s and actor=current_setting(''pl.staff_id'',true) and action in (''order.dispatch'',''order.deliver''))',staff);
  execute format('create policy web_spool on public.sandbox_label_jobs for select to pl_catalog_editor using (%s)',worker);
  execute format('create policy web_report on public.sandbox_label_jobs for update to pl_catalog_editor using (%s) with check (%s)',worker,worker);
end
$migration$;
