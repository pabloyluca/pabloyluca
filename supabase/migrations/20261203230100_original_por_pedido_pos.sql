-- El POS permite a ADMIN y OWNER solicitar una copia a partir de un original.
do $migration$
begin
  if not exists(select from pg_roles where rolname='pl_catalog_editor') then return; end if;
  create policy pl_pos_label_copy on public.sandbox_label_jobs for insert to pl_catalog_editor
  with check (
    not original and batch<>order_id and payload->>'environment'='PRODUCCION' and payload->>'channel'='VENTA DIRECTA'
    and exists(select from public.profiles p where p.id=nullif(current_setting('pl.staff_id',true),'')::uuid and p.role in ('OWNER','ADMIN'))
    and exists(select from public.orders o where o.id=order_id and o.channel='pos' and o.payment_status='manual' and o.paid_at is not null and o.status<>'cancelled')
  );
  create policy pl_pos_reprint_audit on public.audit_logs for insert to pl_catalog_editor
  with check (action='order.reprint' and actor=current_setting('pl.staff_id',true)
    and exists(select from public.profiles p where p.id=actor::uuid and p.role in ('OWNER','ADMIN')));
end
$migration$;
