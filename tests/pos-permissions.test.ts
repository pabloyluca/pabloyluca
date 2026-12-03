import assert from "node:assert/strict";
import { test } from "node:test";
import { mutate } from "../lib/domain";
import { DomainError } from "../lib/domain/common";

// Los permisos se comprueban antes de validar el contenido o abrir la base.
for (const action of [
  "pos.charge", "pos.income", "pos.externalCommission", "ingredient.save",
  "movement.create", "opening.create", "purchase.create", "dough.save", "dough.status",
]) {
  test(`KITCHEN no puede ejecutar ${action}`, async () => {
    await assert.rejects(mutate(action, {}, "KITCHEN"),
      (error) => error instanceof DomainError && error.status === 403);
  });
}

for (const action of ["pos.income", "pos.externalCommission"]) {
  test(`${action} exige ADMIN incluso a OWNER`, async () => {
    await assert.rejects(mutate(action, {}, "OWNER"),
      (error) => error instanceof DomainError && error.status === 403 && /Solo ADMIN/.test(error.message));
  });
}
