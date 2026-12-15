import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { assertCheckoutRoles } from "./express-rls.fixture";

test("RLS de comercio con roles de conexión independientes, perfiles y pedidos ficticios", async () => {
  const pg = await PGlite.create();
  try {
    await assertCheckoutRoles(pg);
  } finally {
    await pg.close();
  }
});
