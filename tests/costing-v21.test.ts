import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { db } from "../lib/db";
import { adminData, getMenu, mutate } from "../lib/domain";

process.env.COMMERCE_MODE = "sandbox";
process.env.PABLO_DATA_DIR = "memory://";
after(async () => (await db()).close());
const save = (action: string, payload: unknown) =>
  mutate(action, payload, "ADMIN", "qa");

test("porciones, compras, rendimiento, contribución y salsa sin duplicar", async () => {
  const data = await adminData();
  const ingredient = (name: string) =>
    data.ingredients.find((i) => i.name === name)!;
  const recipe = (name: string) =>
    data.recipes.find(
      (r) => r.productId === data.products.find((p) => p.name === name)?.id,
    )!;
  for (const [name, qty, cents] of [
    ["Harina Selecta", 10000, 19948],
    ["Tomate Prime sin piel", 400, 2600],
    ["Mozzarella", 2260, 30000],
    ["Pepperoni", 2260, 39700],
    ["Champiñones", 1000, 9800],
    ["Queso vegano GÜD", 400, 8000],
    ["Atún premium de corte sashimi", 500, 22000],
    ["Salmón", 100, 20900],
    ["Queso Philadelphia", 800, 15800],
    ["Aceite de oliva extra virgen", 2000, 30500],
    ["Cajas", 1, 1200],
  ] as const) {
    const row = ingredient(name);
    assert.equal(row.purchaseQuantity, qty);
    assert.equal(row.purchasePrice, cents);
    assert.equal(row.unitCost, cents / qty);
  }
  const tuna = ingredient("Atún premium de corte sashimi");
  const tonno = recipe("Tonno");
  const quantity = (pizza: string, name: string) =>
    recipe(pizza).items.find((i) => i.ingredientId === ingredient(name).id)
      ?.quantity;
  assert.equal(tuna.purchaseQuantity / quantity("Tonno", tuna.name)!, 10);
  assert.equal(quantity("Tonno", "Mozzarella"), 113.4);
  assert.equal(quantity("Funghi", "Champiñones"), 56.7);
  assert.equal(quantity("Funghi", "Salsa de tomate"), 73.71);
  assert.equal(tonno.packagingCost, 1200);
  assert.ok(Math.abs(tonno.motherCost! - (350 + 73.71 * 6.5)) < 1e-9);
  const sal = recipe("Salmone");
  assert.equal(sal.costPending, true);
  assert.equal(sal.complete, false);
  assert.equal(quantity("Salmone", "Salsa de tomate"), undefined);
  assert.equal(quantity("Salmone", "Mozzarella"), undefined);
  assert.equal(quantity("Salmone", "Queso Philadelphia"), 30);
  const salmon = ingredient("Salmón");
  assert.equal(quantity("Salmone", salmon.name)! * salmon.unitCost!, 8360);
  await save("recipe.save", {
    ...sal,
    items: sal.items.map((item) =>
      item.ingredientId === salmon.id ? { ...item, quantity: 50 } : item,
    ),
  });
  const newer = (await adminData()).recipes.find(
    (r) => r.productId === sal.productId,
  )!;
  assert.equal(newer.partialCost - sal.partialCost, 2090);
  assert.equal(
    Math.round(
      25900 - newer.motherCost! - newer.toppingCost! - newer.packagingCost!,
    ),
    12908,
  );
  const menu = await getMenu();
  assert.equal(menu.commercial.direct.percent, 15.87);
  assert.equal(menu.promotions.length, 0);
  const sauce = ingredient("Salsa de tomate"),
    basil = ingredient("Albahaca fresca"),
    tomato = ingredient("Tomate Prime sin piel");
  await assert.rejects(
    save("recipe.save", {
      ...tonno,
      items: [
        ...tonno.items,
        { ingredientId: tomato.id, unit: "g", category: "salsa", quantity: 10 },
      ],
    }),
    /receta madre/,
  );
  await save("sauce.save", {
    id: sauce.id,
    basilGrams: 5,
    oilMl: 4,
    yieldGrams: 380,
  });
  await save("ingredient.save", {
    ...basil,
    purchaseQuantity: 100,
    purchasePrice: 3000,
  });
  const current = await adminData();
  assert.ok(
    Math.abs(
      current.ingredients.find((i) => i.id === sauce.id)!.unitCost! -
        (2600 + 5 * 30 + 4 * 15.25) / 380,
    ) < 1e-12,
  );
  assert.equal(
    current.recipes.find((r) => r.productId === tonno.productId)?.cost,
    Math.round(
      tonno.toppingCost! + 1200 + 350 + 73.71 * ((2600 + 150 + 61) / 380),
    ),
  );
});

test("la actualización sobre una venta completada conserva pedido, línea, venta, stock e imagen personalizada", async () => {
  const pg = await PGlite.create();
  try {
    const files = (await readdir("supabase/migrations"))
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const update = files.pop()!;
    for (const f of files)
      await pg.exec(await readFile("supabase/migrations/" + f, "utf8"));
    const seed = await readFile("supabase/seed.sql", "utf8");
    await pg.exec(seed.replace("perform pl_install_costing_v21();", ""));
    await pg.exec(`insert into orders(token,request_key,request_hash,status,mode,customer_name,phone,email,address,postcode,delivery_references,notes,subtotal,fee,discount,total,channel,expires_at,paid_at)
      values ('review','old','old','picked_up','pickup','QA','','','','','','',19900,0,0,19900,'store',now(),now());
      insert into order_items(order_id,product_id,name,image,unit_price,unit_cost,partial_cost,quantity,removed,note)
        select o.id,p.id,p.name,p.image,p.price,7958,7958,1,'{}','' from orders o cross join products p where p.name='Tonno';
      insert into finance_sales(order_id,date,channel,gross,discount,refund,cost,units,product_sales)
        select id,now(),'store',19900,0,0,7958,1,'[]' from orders;
      update products set image='/api/files/custom' where name='Tonno';`);
    const snapshot = async () =>
      (
        await pg.query(`select to_jsonb(o) as header,to_jsonb(l) as line,to_jsonb(s) as sale
      from orders o join order_items l on l.order_id=o.id join finance_sales s on s.order_id=o.id`)
      ).rows;
    const before = await snapshot();
    await pg.exec(await readFile("supabase/migrations/" + update, "utf8"));
    await pg.exec("select pl_install_costing_v21()");
    assert.deepEqual(await snapshot(), before);
    assert.equal(
      (
        await pg.query<{ image: string }>(
          "select image from products where name='Tonno'",
        )
      ).rows[0].image,
      "/api/files/custom",
    );
    assert.equal(
      (
        await pg.query<{ n: number }>(
          "select count(*)::int n from ingredients where stock<>0",
        )
      ).rows[0].n,
      0,
    );
    assert.equal(
      (await pg.query<{ n: number }>("select count(*)::int n from products"))
        .rows[0].n,
      10,
    );
  } finally {
    await pg.close();
  }
});
