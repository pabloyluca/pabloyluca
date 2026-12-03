-- Prepared batches remain inventory items. Their raw materials are costed once, at batch level.
alter table ingredients alter column unit_cost type numeric,
  add column mother_formula jsonb,
  add column cost_updated_at timestamptz;
alter table recipes add column cost_updated_at timestamptz;
create function pl_price_ingredient() returns trigger language plpgsql security invoker
set search_path=public,pg_temp as $$
declare f jsonb=new.mother_formula; tomato numeric; basil numeric; oil numeric;
begin
  if f->>'kind'='salsa' then
    select unit_cost into tomato from ingredients where id=(f->>'tomatoId')::uuid;
    select unit_cost into basil from ingredients where id=(f->>'basilId')::uuid;
    select unit_cost into oil from ingredients where id=(f->>'oilId')::uuid;
    new.unit_cost := case when (f->>'yieldGrams') is not null
      and (f->>'basilGrams') is not null and (f->>'oilMl') is not null
      and basil is not null and oil is not null
      then (tomato*(f->>'tomatoGrams')::numeric+basil*(f->>'basilGrams')::numeric+oil*(f->>'oilMl')::numeric)/(f->>'yieldGrams')::numeric
      else tomato end;
  end if;
  if tg_op='INSERT' or (old.unit_cost,old.purchase_price,old.purchase_quantity,old.purchase_unit,old.mother_formula)
    is distinct from (new.unit_cost,new.purchase_price,new.purchase_quantity,new.purchase_unit,new.mother_formula)
    then new.cost_updated_at=now(); end if;
  return new;
end $$;
create trigger pl_ingredient_price before insert or update on ingredients for each row execute function pl_price_ingredient();
create function pl_refresh_sauce() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  update ingredients set mother_formula=mother_formula where mother_formula->>'kind'='salsa'
    and new.id::text in (mother_formula->>'tomatoId',mother_formula->>'basilId',mother_formula->>'oilId');
  return null;
end $$;
create trigger pl_sauce_input after update on ingredients for each row
 when (old.unit_cost is distinct from new.unit_cost and new.mother_formula is null) execute function pl_refresh_sauce();

create function pl_install_costing_v21() returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare p uuid[]; i uuid[]; row record; toppings text[];
begin
  perform 1 from store_settings where singleton for update;
  if not exists(select 1 from audit_logs where action='seed.vegan.v1')
    or exists(select 1 from audit_logs where action='seed.costing.v21') then return; end if;
  select array_agg(('00000000-0000-4000-8001-'||lpad(n::text,12,'0'))::uuid order by n) into p from generate_series(1,10) n;
  select array_agg(('00000000-0000-4000-8002-'||lpad(n::text,12,'0'))::uuid order by n) into i from generate_series(1,18) n;

  insert into audit_logs(actor,action,entity)
    select 'migration','costing.v21.previous',jsonb_build_object('id',id,'name',name,'price',purchase_price,'quantity',purchase_quantity,
      'unit',purchase_unit,'referencePrice',reference_price,'unitCost',unit_cost)::text
    from ingredients where id=any(i);
  insert into ingredients(id,name,unit,purchase_unit) values
    (i[17],'Tomate Prime sin piel','g','g'),(i[18],'Albahaca fresca','g','g');
  update ingredients a set purchase_unit=a.unit,purchase_quantity=v.qty,purchase_price=v.cents,
    unit_cost=v.cents::numeric/v.qty,presentation=v.qty||' '||a.unit,reference_price=null,cost_updated_at=now()
    from (values (1,10000,19948),(2,2260,30000),(3,2260,39700),(4,800,15800),(5,2000,30500),
      (6,100,20900),(7,500,22000),(9,1,1200),(10,400,8000),(13,1000,9800),(17,400,2600)) v(n,qty,cents)
    where a.id=i[v.n];
  insert into audit_logs(actor,action,entity)
    select 'migration','costing.v21.acquisition',jsonb_build_object('id',id,'price',purchase_price,'quantity',purchase_quantity,
      'unit',purchase_unit,'currency','MXN','sourceDate','2026-11-29')::text
    from ingredients where id in (i[1],i[2],i[3],i[4],i[5],i[6],i[7],i[9],i[10],i[13],i[17]);
  update ingredients set name='Atún premium de corte sashimi' where id=i[7];
  update ingredients set name='Masa artesanal',purchase_quantity=273,purchase_price=350,unit_cost=350::numeric/273,
    presentation='Bollo provisional de 273 g',mother_formula='{"kind":"masa","version":"1.0","costStatus":"provisional","balls":3,"flourGrams":500,"waterMl":300,"waterC":40,"yeastTsp":1,"saltTbsp":1,"hydration":60,"ballGrams":273,"targetCm":30,"steps":["Incorporar la levadura al agua.","Agregar la harina.","Amasar durante 1 minuto.","Incorporar la sal.","Amasar 2 minutos más.","Dividir la masa en bollos.","Fermentar una sola vez durante 60 a 120 minutos.","Estirar a mano conservando el cornicione.","Hornear a 250 °C aproximadamente 9 minutos.","Dar acabado leopardo con soplete Truper apto para repostería."]}' where id=i[11];
  update ingredients set purchase_quantity=0,purchase_price=0,presentation='Preparación madre · tomate con su líquido',
    mother_formula=jsonb_build_object('kind','salsa','tomatoId',i[17],'tomatoGrams',400,'basilId',i[18],'oilId',i[5],
    'basilGrams',null,'oilMl',null,'yieldGrams',null) where id=i[12];

  for row in select * from (values (8,'Olive Nere','olive-nere','Aceitunas negras'),
    (9,'Funghi','funghi','Champiñones'),(10,'Pepperoni & Funghi','pepperoni-funghi','Pepperoni,Champiñones')) v(n,name,slug,extra)
  loop
    toppings=array['Salsa de tomate','Mozzarella']||string_to_array(row.extra,',');
    insert into products(id,name,slug,description,price,image,ingredients,removable,available,position,cheese_mode,diet_class)
      values(p[row.n],row.name,row.slug,array_to_string(toppings,', ')||'.',14900,'/media/catalogo-v21/'||row.slug||'.webp',
      toppings,toppings,true,row.n,'swap',case when row.n=10 then 'plant' else 'option' end);
    insert into recipes(product_id) values(p[row.n]);
  end loop;
  update products set name='Pepperoni & Olive' where id=p[3];
  update products set description='Masa artesanal con salsa de tomate, mozzarella, atún premium de corte sashimi, arúgula y aceite de oliva extra virgen.',
    ingredients=array['Masa artesanal','Salsa de tomate','Mozzarella','Atún premium de corte sashimi','Arúgula','Aceite de oliva extra virgen'],
    removable=array['Salsa de tomate','Mozzarella','Atún premium de corte sashimi','Arúgula','Aceite de oliva extra virgen'] where id=p[6];
  update products set ingredients=array_replace(ingredients,'Masa de fermentación lenta','Masa artesanal'),
    description=replace(description,'masa de fermentación lenta','masa artesanal') where id=p[7];
  update products pr set image='/media/catalogo-v21/'||v.slug||'.webp'
    from (values (1,'margherita','/media/catalogo-v3/margherita.webp'),
      (2,'pepperoni','/media/catalogo-v2/pepperoni.webp'),(3,'pepperoni-olive','/media/catalogo-v2/pepperoni-olivas.webp')) v(n,slug,previous)
    where pr.id=p[v.n] and pr.image=v.previous;
  update products set image=replace(image,'catalogo-v2','catalogo-v21') where
    (id=p[5] and image='/media/catalogo-v2/salmone.webp') or (id=p[6] and image='/media/catalogo-v2/tonno.webp');
  for row in select * from (values (1,139,159),(2,149,169),(3,159,189),(5,259,299),(6,249,289),
    (7,179,209),(8,149,169),(9,149,169),(10,159,189)) v(n,direct,platform)
  loop
    update products set price=row.direct*100 where id=p[row.n];
    update sales_channels set product_prices=jsonb_set(product_prices,array[p[row.n]::text],to_jsonb(row.platform*100)),
      commission=coalesce(commission,30) where id in ('uber','rappi','didi');
  end loop;
  -- Only superseded current Tonno associations. Historical line items and reservations keep their snapshots.
  delete from recipe_items where product_id=p[6] and ingredient_id=i[16];
  delete from product_ingredient_labels where product_id=p[6] and label<>all((select removable from products where id=p[6])::text[]);
  insert into recipe_items(product_id,ingredient_id,quantity,base_quantity,unit,category)
  select p[n],i[v.ing],v.qty,v.qty,a.unit,v.cat from (values
    (array[1,2,3,5,6,7,8,9,10],11,273,'masa'),(array[1,2,3,6,7,8,9,10],12,73.71,'salsa'),
    (array[1,2,3,6,8,9,10],2,113.40,'toppings'),(array[7],10,113.40,'toppings'),
    (array[2,3,10],3,50,'toppings'),(array[3,7,8],14,30,'toppings'),(array[7,9,10],13,56.70,'toppings'),
    (array[1,6,7],5,15,'toppings'),(array[5,6,7],15,15,'toppings'),(array[6],7,50,'toppings'),
    (array[5],6,40,'toppings'),(array[5],4,30,'toppings'),(array[1,2,3,5,6,7,8,9,10],9,1,'empaque')
  ) v(pizzas,ing,qty,cat) cross join lateral unnest(v.pizzas)n join ingredients a on a.id=i[v.ing]
  on conflict(product_id,ingredient_id,category) do update set quantity=excluded.quantity,base_quantity=excluded.base_quantity,unit=excluded.unit;
  insert into product_ingredient_labels(product_id,ingredient_id,label)
    select pr.id,a.id,l from products pr cross join lateral unnest(pr.ingredients) l
    join ingredients a on l=a.name or (l='Tomate' and a.id=i[12]) or (l='Queso cremoso' and a.id=i[4])
    where pr.id=any(p) and pr.id<>p[4] on conflict do nothing;
  update recipes set complete=product_id not in(p[1],p[5]),cost_pending=true,cost_updated_at=now()
    where product_id=any(p) and product_id<>p[4];
  insert into audit_logs(actor,action) values('migration','seed.costing.v21');
end $$;
revoke all on function pl_install_costing_v21(),pl_refresh_sauce(),pl_price_ingredient() from public;
select pl_install_costing_v21();
