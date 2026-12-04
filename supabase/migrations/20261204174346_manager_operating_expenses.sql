-- El CRM registra gastos y ventas externas contables sin crear pedidos.
-- Se conservan las políticas de compras, POS y lectura existentes.
do $migration$
declare
  manager text := $policy$exists (
    select 1 from public.profiles p
    where p.id=nullif(current_setting('pl.staff_id',true),'')::uuid
      and p.role in ('OWNER','ADMIN')
  )$policy$;
begin
  if not exists (select 1 from pg_roles where rolname='pl_catalog_editor') then return; end if;
  execute format('create policy pl_manager_expense on public.expenses for insert to pl_catalog_editor
    with check (%s and category in (''equipment'',''packaging'',''services'',''marketing'',''fees'',''other''))',manager);
  execute format('create policy pl_manager_external_entry on public.finance_sales for insert to pl_catalog_editor
    with check (%s and order_id is null and channel in (''whatsapp'',''uber'',''rappi'',''didi'',''other'')
      and product_sales=''[]''::jsonb and refund=0)',manager);
  execute format('create policy pl_manager_finance_audit on public.audit_logs for insert to pl_catalog_editor
    with check (%s and actor=current_setting(''pl.staff_id'',true) and action in (''expense.create'',''sale.create''))',manager);
end
$migration$;
