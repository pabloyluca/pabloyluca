import type { DB } from "./index";

export const serranoId = "00000000-0000-4000-8001-000000000011";
const ham = "00000000-0000-4000-8002-000000000019";
const fresh = "00000000-0000-4000-8002-000000000020";

// Caller holds the catalog lock and a transaction. Do not overwrite later CMS edits.
export async function installSerrano(d: DB, actor: string) {
  if ((await d.query("select id from products where id=$1", [serranoId])).length) return;
  const conflicts = await d.query(`select id from products where lower(trim(name))='serrano' or slug='serrano'
    union all select id from ingredients where lower(trim(name)) in ('jamón serrano','mozzarella fresca')`);
  if (conflicts.length) throw Error("Revisa los registros existentes de SERRANO.");
  await d.query(`insert into ingredients(id,name,unit,purchase_unit,purchase_quantity,purchase_price,presentation,unit_cost,stock,minimum)
    values ($1,'Jamón serrano','g','g',150,15200,'150 g',15200::numeric/150,300,0),
           ($2,'Mozzarella fresca','g','g',456,15300,'456 g',15300::numeric/456,456,0)`, [ham, fresh]);
  // Conteo de apertura confirmado por el propietario. No genera compras ni egresos.
  await d.query(`insert into inventory_movements(ingredient_id,quantity,type,reason,entry_details)
    select id,stock,'opening','Existencia inicial · SERRANO',jsonb_build_object(
      'action','opening.create','ingredientId',id,'unit',unit,'quantity',stock,'price',round(stock*unit_cost))
    from ingredients where id in ($1,$2)`,[ham,fresh]);
  await d.query(`insert into products(id,name,slug,description,price,image,ingredients,removable,available,position)
    select $1,'SERRANO','serrano',
      'Jamón serrano, mozzarella fresca y arúgula baby sobre nuestra salsa de tomate artesanal, con un toque de aceite de oliva extra virgen.',
      24900,'/media/catalogo-v21/serrano.webp',
      array['Masa artesanal','Salsa de tomate','Jamón serrano','Mozzarella fresca','Arúgula baby','Aceite de oliva extra virgen'],
      array['Salsa de tomate','Jamón serrano','Mozzarella fresca','Arúgula baby','Aceite de oliva extra virgen'],
      true,coalesce(max(position),0)+1 from products`,[serranoId]);
  await d.query("insert into recipes(product_id,complete,cost_pending,cost_updated_at) values($1,true,true,now())",[serranoId]);
  const lines = await d.query(`insert into recipe_items(product_id,ingredient_id,quantity,base_quantity,unit,category)
    select $1,i.id,v.qty,v.qty,i.unit,v.cat from (values
      (11,273,'masa','g'),(12,73.71,'salsa','g'),(19,50,'toppings','g'),(20,42.5,'toppings','g'),
      (15,15,'toppings','g'),(5,15,'toppings','ml'),(9,1,'empaque','pz')
    ) v(n,qty,cat,u) join ingredients i on i.id=('00000000-0000-4000-8002-'||lpad(v.n::text,12,'0'))::uuid
    and i.unit=v.u and i.unit_cost is not null returning ingredient_id`, [serranoId]);
  if (lines.length !== 7) throw Error("Faltan insumos o costos para SERRANO.");
  const labels = await d.query(`insert into product_ingredient_labels(product_id,ingredient_id,label)
    select r.product_id,i.id,case when i.name='Arúgula' then 'Arúgula baby' else i.name end
    from recipe_items r join ingredients i on i.id=r.ingredient_id join products p on p.id=r.product_id
    where r.product_id=$1 and (case when i.name='Arúgula' then 'Arúgula baby' else i.name end)=any(p.removable)
    returning ingredient_id`,[serranoId]);
  if (labels.length !== 5) throw Error("Revisa las omisiones de SERRANO.");
  const channels = await d.query(`update sales_channels set product_prices=jsonb_set(coalesce(product_prices,'{}'),array[$1::text],'28900'::jsonb)
    where id in ('rappi','uber','didi') returning id`,[serranoId]);
  if (channels.length !== 3) throw Error("Faltan canales de venta.");
  await d.query(`insert into audit_logs(actor,action,entity) values
    ($1,'ingredient.save',$2),($1,'ingredient.save',$3),($1,'recipe.save',$4),($1,'channel.presentation',$4),($1,'product.save',$4)`,
    [actor,ham,fresh,serranoId]);
}
