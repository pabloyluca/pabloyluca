insert into sales_channels(id,name,commission) values ('pos','POS / Venta directa',0);

alter table orders
  add column pos_operator text,
  add column pos_surcharge integer not null default 0 check (pos_surcharge >= 0 and (pos_surcharge = 0 or channel = 'pos')),
  drop constraint orders_check,
  add constraint orders_total_balance check (total >= 0 and total = subtotal + fee + pos_surcharge - discount);
