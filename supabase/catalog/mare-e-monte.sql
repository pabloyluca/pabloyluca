-- Ejecutar en una transacción. La misma ficha alimenta catálogo, venta y cocina.
do $update$
declare
  product_key constant uuid := '00000000-0000-4000-8001-000000000004';
  previous products%rowtype;
  staff_actor text := coalesce(nullif(current_setting('pl.staff_id',true),''),'sandbox');
  labels text[] := array['Masa artesanal','Salsa de tomate','Albahaca','Mozzarella base','Mozzarella fresca','Jamón serrano','Salmón ahumado','Arúgula','Aceite de oliva al ajo'];
  count_lines int;
  step text := 'identidad';
begin
  perform singleton from store_settings where singleton for update;
  select * into strict previous from products where id=product_key for update;
  if previous.name='Mare e Monte' then return; end if;
  if lower(previous.name) <> 'mediterránea' or exists(select 1 from products where lower(name)='mare e monte' and id<>product_key) then
    raise exception 'Revisar identidad del producto antes de sustituir Mediterránea.';
  end if;
  step := 'reservas';
  if exists(select 1 from order_items oi join orders o on o.id=oi.order_id
            where oi.product_id=product_key and o.status='pending' and o.expires_at>now()) then
    raise exception 'Hay una reserva de Mediterránea en curso. Reintentar al terminar.';
  end if;
  -- Conserva la ficha anterior y su receta incluso si el CMS cambió el seed.
  step := 'archivo de Mediterránea';
  insert into audit_logs(actor,action,entity) select staff_actor,'product.save',
    jsonb_build_object('event','mare-e-monte.previous','product',to_jsonb(previous),'recipe',(select to_jsonb(r) from recipes r where product_id=product_key),
      'items',(select jsonb_agg(to_jsonb(x)) from recipe_items x where product_id=product_key),
      'labels',(select jsonb_agg(to_jsonb(l)) from product_ingredient_labels l where product_id=product_key))::text;

  step := 'ficha comercial';
  update products set name='Mare e Monte',description='Lo mejor del mar y la montaña. Mitad jamón serrano, mitad salmón ahumado, acompañados de mozzarella fresca, arúgula y un toque de aceite de oliva al ajo, sobre nuestra base artesanal de tomate, albahaca y mozzarella.',
    category='Pizzas especiales / Premium',price=26900,image='/media/catalogo-v21/mare-e-monte.webp',
    ingredients=labels,removable=array['Salsa de tomate','Mozzarella base','Mozzarella fresca','Jamón serrano','Salmón ahumado','Arúgula','Aceite de oliva al ajo'],
    diet_class='plant',diet_verified=false where id=product_key;
  -- El CMS conserva los enlaces históricos. Solo los nombres de removable se aceptan en pedidos nuevos.
  step := 'receta anterior';
  delete from recipe_items where product_id=product_key;

  -- Usa porciones vigentes de las fichas de referencia. La salsa madre ya incluye albahaca.
  -- Las tres porciones explícitas del propietario prevalecen sobre la porción entera de proteína.
  step := 'porcionado';
  insert into recipe_items(product_id,ingredient_id,quantity,base_quantity,unit,category)
    select product_key,i.id,coalesce(v.portion,x.base_quantity),coalesce(v.portion,x.base_quantity),i.unit,x.category
    from (values
      (11,11,null::numeric,'masa','g'),(11,12,null,'salsa','g'),
      (1,2,null,'toppings','g'),(11,20,42.5,'toppings','g'),
      (11,19,25,'toppings','g'),(5,6,25,'toppings','g'),
      (11,15,null,'toppings','g'),(11,5,null,'toppings','ml'),(11,9,null,'empaque','pz')
    ) v(source,ingredient,portion,cat,u)
    join recipe_items x on x.product_id=('00000000-0000-4000-8001-'||lpad(v.source::text,12,'0'))::uuid
      and x.ingredient_id=('00000000-0000-4000-8002-'||lpad(v.ingredient::text,12,'0'))::uuid and x.category=v.cat
    join ingredients i on i.id=x.ingredient_id and i.unit=v.u and i.unit_cost is not null and x.base_quantity>0;
  get diagnostics count_lines=row_count;
  if count_lines<>9 then raise exception 'Revisar recetas o costos vigentes de Serrano, Salmone y Margherita.'; end if;
  step := 'omisiones';
  insert into product_ingredient_labels(product_id,ingredient_id,label)
    select product_key,x.ingredient_id,v.label from (values (12,labels[2]),(2,labels[4]),(20,labels[5]),(19,labels[6]),(6,labels[7]),(15,labels[8]),(5,labels[9])) v(n,label)
    join recipe_items x on x.product_id=product_key and x.ingredient_id=('00000000-0000-4000-8002-'||lpad(v.n::text,12,'0'))::uuid
    on conflict(product_id,ingredient_id,label) do nothing;
  step := 'costeo';
  insert into recipes(product_id,complete,cost_pending,cost_updated_at)
    values(product_key,true,false,now()) on conflict(product_id) do update set complete=true,cost_pending=false,cost_updated_at=now();
  step := 'registro del cambio';
  insert into audit_logs(actor,action,entity) values(staff_actor,'product.save',product_key::text);
  step := 'sincronización';
  update store_signals set version=version+1 where topic in ('public','staff','kitchen');
exception
  when insufficient_privilege then
    raise exception 'Mare e Monte · % · %',step,sqlerrm using errcode='P0001';
end
$update$;
