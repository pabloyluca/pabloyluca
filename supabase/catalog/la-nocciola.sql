-- Alta única después de instalar el catálogo base. No restablecer la ficha,
-- la disponibilidad o las cantidades que posteriormente haya validado el CMS.
do $nocciola$
declare
  pizza constant uuid := '00000000-0000-4000-8001-000000000149';
  masa constant uuid := '00000000-0000-4000-8002-000000000011';
  caja constant uuid := '00000000-0000-4000-8002-000000000009';
  bola numeric;
  item record;
  matches uuid[];
  insumo uuid;
begin
  perform singleton from store_settings where singleton for update;
  if exists(select 1 from products where id=pizza and slug='la-nocciola') then return; end if;
  if exists(select 1 from products where lower(trim(name))='la nocciola' or slug='la-nocciola' or id=pizza) then
    raise exception 'Revisar la identidad de La Nocciola antes de continuar.';
  end if;
  -- La receta madre expresa el bollo en gramos. Con control por lotes, el
  -- motor de reservas sustituye esta fila por exactamente una bola disponible.
  select (mother_formula->>'ballGrams')::numeric into strict bola from ingredients
    where id=masa and unit='g' and mother_formula->>'kind'='masa';
  if bola is null or bola<=0 or not exists(select 1 from ingredients where id=caja and unit='pz') then
    raise exception 'Verificar el peso de la bola de masa y la caja en el ERP.';
  end if;
  insert into products (id,slug,name,category,size_cm,description,price,image,promo_image,is_new,
                         ingredients,removable,available,archived,position,cheese_mode,diet_verified)
  values (pizza,'la-nocciola','La Nocciola','Le Dolci',25,
          'Pizza artesanal con Nutella, avellanas tostadas y un delicado toque de azúcar glass.',
          14900,'/media/catalogo-v21/la-nocciola.webp','/media/campanas/la-nocciola.webp',true,
          array['Masa artesanal','Nutella','Avellanas tostadas','Azúcar glass'],'{}',false,false,
          (select coalesce(max(position),0)+1 from products),'none',false);
  insert into recipes(product_id,complete,cost_pending) values(pizza,false,true);
  insert into recipe_items(product_id,ingredient_id,quantity,unit,category,base_quantity) values
    (pizza,masa,bola,'g','masa',bola),(pizza,caja,1,'pz','empaque',1);
  insert into product_ingredient_labels(product_id,ingredient_id,label)
    values(pizza,masa,'Masa artesanal'),(pizza,caja,'Caja');
  for item in select * from (values
      ('Nutella',60,'nutella'),
      ('Avellanas tostadas',15,'^avellanas?( tostadas?)?( trituradas?)?$'),
      ('Azúcar glass',5,'^azucar (glass?|impalpable|en polvo)$')
    ) as propuesto(nombre,gramos,patron)
  loop
    select array_agg(id) into matches from ingredients
      where translate(lower(trim(name)),'áéíóú','aeiou') ~ item.patron;
    if matches is null then
      -- Sin compra, movimientos ni costo unitario. El saldo inicial por defecto es cero.
      insert into ingredients(name,unit,purchase_unit) values(item.nombre,'g','g') returning id into insumo;
    elsif cardinality(matches)=1 and exists(select 1 from ingredients where id=matches[1] and unit='g') then
      insumo := matches[1];
    else
      raise exception 'Revisar duplicados o unidad del insumo %.',item.nombre;
    end if;
    insert into recipe_items(product_id,ingredient_id,quantity,unit,category,base_quantity)
      values(pizza,insumo,item.gramos,'g','toppings',item.gramos);
    insert into product_ingredient_labels(product_id,ingredient_id,label) values(pizza,insumo,item.nombre);
  end loop;
  insert into audit_logs(actor,action,entity) values('PL-NOCCIOLA-001','product.save',pizza::text);
  update store_signals set version=version+1 where topic in ('public','staff','kitchen');
end
$nocciola$;
