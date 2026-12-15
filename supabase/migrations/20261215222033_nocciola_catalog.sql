-- Metadatos opcionales. La visibilidad (archived) y la autorización manual
-- de venta (available) permanecen independientes de las existencias.
alter table public.products
  add column promo_image text not null default '',
  add column is_new boolean not null default false;
