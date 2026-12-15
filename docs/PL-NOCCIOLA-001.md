# La Nocciola · Le Dolci

La ficha de 25 cm cuesta $149 MXN. El cartel original de campaña se conserva en [PNG](branding/la-nocciola/promocional-original.png). La fotografía cenital es una recreación con ImageGen a partir de la pizza del cartel y la foto de Margherita del catálogo. Solo se sirven los WebP optimizados. Si cambia el precio del CMS, el checkout sustituye el cartel inicial de $149 por la foto hasta que se suba otro cartel.

## Publicación

1. Aplicar la migración `20261215222033_nocciola_catalog.sql`. Las dos columnas nuevas admiten los clientes previos.
2. Desplegar el catálogo y verificar la tienda, PIZZA MIA y los canales vigentes.
3. Ejecutar `supabase/catalog/la-nocciola.sql` en una transacción después del catálogo base. El alta es idempotente. Ante una identidad ambigua se detiene. El sandbox instala la ficha después de preparar los datos de prueba de los productos existentes.
4. Verificar en `/api/menu` que la ficha tenga `archived=false`, `available=false`, `standardAvailable=false`, `veganAvailable=false` e `isNew=true`. Para retirar la campaña sin borrar historial, archivar la ficha en el CMS antes de revertir la aplicación.

## Primera preparación y autorización de venta

La receta preliminar utiliza una bolita de masa según la receta madre vigente, Nutella 60 g, avellanas tostadas 15 g, azúcar glass 5 g y una caja. El control por lotes reserva una bola. El alta no registra compras, costos de adquisición ni movimientos de inventario.

En la primera prueba física hay que verificar los gramajes y el ciclo habitual, hornear la base sola y añadir los tres ingredientes dulces después del horno. Confirmar trigo, avellanas, leche y soya en las etiquetas de los insumos. Ajustar las cantidades en **Tienda / CMS → Pizzas → Editar receta**. Completar los costos con datos de compra reales en el ERP.

Registrar existencias reales y verificar la masa lista. Solo después de la autorización del responsable, en **Editar La Nocciola** marcar **Disponible en la tienda**, confirmar existencias, receta y etiquetas, y guardar. El servidor valida el rol, los componentes y el saldo libre tras reservas. Reponer, reabrir la cocina y cambiar de día mantienen el bloqueo manual. Archivar y restaurar devuelve la ficha agotada.

Si La Nocciola está agotada, la ficha sigue visible en Le Dolci y el carrito pasa directamente a Entrega y pago. El pop-up solo aparece al continuar desde el carrito cuando La Nocciola se puede agregar y el pedido aún no incluye postre. Si se agota con el pop-up abierto, el checkout continúa sin agregarla. La modalidad Dolce del personalizador permanece desactivada.

## Verificación local

Usar `npm run sandbox:setup`, `npm run typecheck`, `npm test` y `npm run build`. Las pruebas específicas se ejecutan con `PIZZA_MIA_ENABLED=true npm run test:e2e -- nocciola`. El comando `node --import tsx scripts/qa-express-postgres.mjs /ruta/postgres/bin` crea y cierra su propio clúster local. Las pruebas de contratos de pagos y navegador usan proveedores simulados.
