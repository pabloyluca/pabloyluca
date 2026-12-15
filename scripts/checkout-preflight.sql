-- Diagnóstico de solo lectura. Ejecutar con acceso al catálogo de PostgreSQL.
-- La ausencia de un objeto previo requiere comparar el esquema y el historial.
-- Ninguna consulta lee ventas, datos de clientes o credenciales.
with required(stage, relation, fields) as (
  values
    ('base', 'orders', array['id','checkout_flow','estimated_at','payment_gateway','settled_payment_id',
      'paid_at','zone_id','promo_code','pos_surcharge','external_platform','external_folio']),
    ('base', 'payments', array['id','provider','method','credited_at','fee','net','refunded','currency']),
    ('base', 'payment_events', array['id','payment_id','order_id']),
    ('base', 'payment_preferences', array['order_id']),
    ('base', 'mp_attempts', array['order_id','checked_at','payment_id','error','challenge']),
    ('base', 'mp_webhook_audit', array['result','received_at']),
    ('base', 'mp_settings', array['enabled','credit','debit']),
    ('base', 'inventory_reservations', array['order_id','status','quantity']),
    ('base', 'sandbox_label_jobs', array['order_id','original','box','payload']),
    ('base', 'finance_sales', array['order_id','fee','refund']),
    ('base', 'profiles', array['id','role']),
    ('base', 'audit_logs', array['actor','action','entity']),
    ('002', 'stripe_attempts', array['order_id','payment_id','environment','method','checked_at']),
    ('002', 'stripe_webhook_audit', array['event_id','result','received_at']),
    ('002', 'checkout_profiles', array['token_hash','order_id','expires_at']),
    ('002', 'checkout_flags', array['singleton','brick','express','apple_pay','google_pay','link']),
    ('002', 'checkout_events', array['session_id','device','order_id','event','at'])
), checks as (
  select stage, relation as object, array(
    select field from unnest(fields) field
    where not exists (
      select from pg_catalog.pg_attribute a where a.attrelid=to_regclass('public.' || relation)
      and a.attname=field and a.attnum>0 and not a.attisdropped
    )
  ) missing from required
  union all
  select 'catalog-cms', role_name, case when to_regrole(role_name) is null then array['rol'] else '{}'::text[] end
  from unnest(array['pl_catalog_editor','pl_web_checkout']) role_name
  union all
  select 'historial', 'supabase_migrations.schema_migrations',
    case when to_regclass('supabase_migrations.schema_migrations') is null then array['tabla'] else '{}'::text[] end
)
select stage, object, missing from checks order by stage, object;
