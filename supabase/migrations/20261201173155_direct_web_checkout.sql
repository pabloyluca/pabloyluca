alter table orders add column checkout_flow text not null default 'bricks'
  check (checkout_flow in ('bricks','pro'));
alter table orders add column estimated_at timestamptz;
alter table promotions add column web_only boolean not null default false,
  add constraint promotions_direct_limit check (not web_only or percent between 0 and 30);
insert into promotions(code,percent,enabled,web_only) values ('DIRECTO30',30,false,true)
  on conflict(code) do nothing;
