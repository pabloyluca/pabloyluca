create table public.label_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 100),
  blocks jsonb not null check (jsonb_typeof(blocks)='array' and jsonb_array_length(blocks)<=24),
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into public.label_templates(name,blocks) values
('Promoción 2x1 — Pedido #1','[{"kind":"text","text":"Promoción 2x1","size":30,"bold":true,"align":"center","spacing":12},{"kind":"rule","spacing":12},{"kind":"text","text":"Pedido #1","size":20,"bold":false,"align":"center","spacing":0}]'),
('Instrucciones de recalentado','[{"kind":"text","text":"Para recalentar tu pizza","size":22,"bold":true,"align":"left","spacing":12},{"kind":"text","text":"Retira la pizza de la caja. Caliéntala en una sartén a fuego bajo hasta que la base esté crujiente y el centro esté caliente.","size":15,"bold":false,"align":"left","spacing":0}]'),
('Agradecimiento al cliente','[{"kind":"text","text":"¡Gracias por tu pedido!","size":25,"bold":true,"align":"center","spacing":14},{"kind":"text","text":"De nuestra cocina a tu mesa. Esperamos que disfrutes tu pizza.","size":16,"bold":false,"align":"center","spacing":0}]'),
('Etiqueta promocional en blanco','[]');

alter table public.label_templates enable row level security;
revoke all on public.label_templates from public;

alter table public.sandbox_label_jobs alter column order_id drop not null;
alter table public.sandbox_label_jobs add constraint label_job_source check (
  case when payload->>'channel'='LABEL STUDIO' then
    order_id is null and not original and box=1 and payload ? 'pdf'
  else order_id is not null end
);

do $$
declare
  manager text := $role$exists (select 1 from public.profiles p where p.id=nullif(current_setting('pl.staff_id',true),'')::uuid and p.role in ('OWNER','ADMIN'))$role$;
  promo text := $job$order_id is null and payload->>'channel'='LABEL STUDIO' and payload->>'environment'='PRODUCCION'$job$;
  worker text := $agent$current_setting('pl.print_agent',true)='production'$agent$;
  role_name text;
begin
  foreach role_name in array array['anon','authenticated'] loop
    if exists(select from pg_roles where rolname=role_name) then
      execute format('revoke all on public.label_templates from %I',role_name);
    end if;
  end loop;
  if exists(select from pg_roles where rolname='pl_catalog_editor') then
    grant select,insert,update,delete on public.label_templates to pl_catalog_editor;
    execute format('create policy label_template_managers on public.label_templates to pl_catalog_editor using (%s) with check (%s)',manager,manager);
    execute format('create policy studio_enqueue on public.sandbox_label_jobs for insert to pl_catalog_editor with check (%s and %s)',manager,promo);
    execute format('create policy studio_jobs_read on public.sandbox_label_jobs for select to pl_catalog_editor using ((%s or %s) and %s)',manager,worker,promo);
    execute format('create policy studio_jobs_agent on public.sandbox_label_jobs for update to pl_catalog_editor using (%s and %s) with check (%s and %s)',worker,promo,worker,promo);
  end if;
end $$;
