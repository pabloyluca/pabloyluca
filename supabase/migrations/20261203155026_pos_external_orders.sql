alter table public.orders
  add column external_platform text references public.sales_channels,
  add column external_folio text,
  add constraint orders_external_reference check (
    (external_platform is null and external_folio is null)
    or (external_platform is not null and external_platform in ('uber','rappi','didi')
      and external_folio is not null and external_folio ~ '^[A-Z0-9][A-Z0-9_-]{0,79}$')
  ),
  add constraint orders_pos_external_settlement check (
    channel <> 'pos' or external_platform is null or
    (payment_status='external_pending_settlement' and payment_gateway='manual'
      and paid_at is null and settled_payment_id is null and discount=0 and pos_surcharge=0 and fee=0)
  ),
  add constraint orders_platform_folio_unique unique (external_platform, external_folio);

do $migration$
declare
  actor text := $sql$nullif(current_setting('pl.staff_id',true),'')::uuid$sql$;
  manager text := format('exists(select 1 from public.profiles p where p.id=%s and p.role in (''OWNER'',''ADMIN''))',actor);
  admin text := format('exists(select 1 from public.profiles p where p.id=%s and p.role=''ADMIN'')',actor);
  origin text := $sql$exists(select 1 from public.orders o where o.id=order_id and o.channel='pos'
    and o.payment_status='external_pending_settlement' and o.external_platform is not null)$sql$;
  label text := $sql$payload->>'environment'='PRODUCCION' and payload->>'channel' in ('UBER EATS','RAPPI','DIDI FOOD')$sql$;
  worker text := $sql$current_setting('pl.print_agent',true)='production'$sql$;
begin
  if not exists(select from pg_roles where rolname='pl_catalog_editor') then return; end if;

  execute format('create policy pl_pos_external_order on public.orders for insert to pl_catalog_editor with check
    (%s and pos_operator=(%s)::text and channel=''pos'' and external_platform is not null
      and exists(select 1 from public.store_settings where singleton and (value->>''open'')::boolean))',manager,actor);
  execute format('create policy pl_pos_external_sale on public.finance_sales for insert to pl_catalog_editor with check
    (%s and (fee is null or (%s and fee<=gross)) and exists(select 1 from public.orders o where o.id=order_id
      and o.channel=''pos'' and o.external_platform=finance_sales.channel and o.total=finance_sales.gross))',manager,admin);
  grant update(fee) on public.finance_sales to pl_catalog_editor;
  execute format('create policy pl_pos_external_commission on public.finance_sales for update to pl_catalog_editor
    using (%s and %s) with check (%s and %s and (fee is null or fee between 0 and gross))',admin,origin,admin,origin);
  execute format('create policy pl_pos_external_commission_audit on public.audit_logs for insert to pl_catalog_editor
    with check (%s and actor=(%s)::text and action=''pos.externalCommission'')',admin,actor);
  execute format('create policy pl_pos_external_label on public.sandbox_label_jobs for insert to pl_catalog_editor with check
    (%s and %s and %s and (original or batch<>order_id))',manager,origin,label);
  execute format('create policy pl_pos_external_spool_read on public.sandbox_label_jobs for select to pl_catalog_editor using (%s and %s)',worker,label);
  execute format('create policy pl_pos_external_spool_report on public.sandbox_label_jobs for update to pl_catalog_editor
    using (%s and %s) with check (%s and %s)',worker,label,worker,label);
end
$migration$;
