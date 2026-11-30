# Pablo & Luca · Revisión de costeo y recetas V2.1

29 de noviembre de 2026, Cancún. Base de revisión `5f0c485`, coincidente con el remoto canónico. Importes en MXN por pizza. Esta versión está preparada para revisión local.

[Captura del costeo administrativo](qa/v21/costeo.png) · [Captura del catálogo](qa/v21/catalogo.png) · [Seis fotografías de producción](qa/v21/referencias)

## Adquisiciones

La columna anterior corresponde al catálogo instalado por las migraciones previas. Las referencias por porción de champiñones y caja eran estimaciones. El tomate se costea por el contenido útil de la lata, incluido el líquido.

| Insumo | Referencia anterior | Presentación V2.1 | Costo V2.1 |
|---|---|---:|---:|
| Harina Selecta | $199.48 / 10 kg | 10,000 g | $199.48 |
| Tomate Prime sin piel | Sin compra registrada. Salsa estimada en $4 / 70 g | 400 g | $26.00 |
| Mozzarella | $330 / 2,200 g | 2,260 g | $300.00 |
| Pepperoni | $397 / 2,260 g | 2,260 g | $397.00 |
| Champiñones | $9.60 / 80 g | 1,000 g | $98.00 |
| Queso vegano GÜD | $80 / 400 g | 400 g | $80.00 |
| Atún premium | $102 / 150 g y referencia secundaria de $129 / 150 g | 500 g útiles | $220.00 |
| Salmón | $500 / 400 g | 100 g | $209.00 |
| Philadelphia | $158 / 800 g | 800 g | $158.00 |
| EVOO | $305 / 2 L | 2,000 ml | $305.00 |
| Caja kraft | $10 / pieza | 1 pieza | $12.00 |

## Rentabilidad de las nueve pizzas

El costo de alimentos incluye masa, salsa y toppings. Producción añade una caja de $12. La contribución de plataforma descuenta el 30 % del precio de la pizza. Las tres plataformas parten del mismo precio propuesto y permiten configurar su comisión por separado en Finanzas. Se excluyen envío y gastos fijos. Cada columna se redondea al presentar el resultado.

| Pizza | Directo | Plataforma | Alimentos | Producción | Food cost directo | Contrib. directa | Margen directo | Contrib. plataforma | Margen plataforma |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Margherita | $139 | $159 | $25.63 | $37.63 | 18.44 % | $101.37 | 72.93 % | $73.67 | 46.33 % |
| Pepperoni | $149 | $169 | $32.13 | $44.13 | 21.56 % | $104.87 | 70.38 % | $74.17 | 43.89 % |
| Olive Nere | $149 | $169 | $28.34 | $40.34 | 19.02 % | $108.66 | 72.92 % | $77.96 | 46.13 % |
| Pepperoni & Olive | $159 | $189 | $37.13 | $49.13 | 23.35 % | $109.87 | 69.10 % | $83.17 | 44.01 % |
| Funghi | $149 | $169 | $28.90 | $40.90 | 19.40 % | $108.10 | 72.55 % | $77.40 | 45.80 % |
| Pepperoni & Funghi | $159 | $189 | $37.68 | $49.68 | 23.70 % | $109.32 | 68.75 % | $82.62 | 43.71 % |
| Bosco Vegana | $179 | $209 | $47.82 | $59.82 | 26.71 % | $119.18 | 66.58 % | $86.48 | 41.38 % |
| Tonno | $249 | $289 | $51.63 | $63.63 | 20.74 % | $185.37 | 74.45 % | $138.67 | 47.98 % |
| Salmone | $259 | $299 | $97.03 | $109.03 | 37.46 % | $149.98 | 57.91 % | $100.28 | 33.54 % |

Margherita y Salmone tienen costo parcial. Faltan el gramaje y costo de la hoja de albahaca de montaje y de la ralladura de limón, respectivamente. El margen de esas dos pizzas es un máximo con los costos conocidos. Las demás filas son estimaciones porque el bollo y la salsa aún tienen costos provisionales. Arúgula y aceitunas conservan sus estimaciones anteriores de $4 por 15 g y $5 por 30 g. Mediterránea sigue disponible en el catálogo anterior y su receta permanece incompleta.

**Tonno.** La receta usa 50 g de atún, a $0.44/g, y rinde diez pizzas por presentación. Los $63.63 incluyen $22 de atún, el bollo, la salsa, mozzarella, arúgula, EVOO de montaje y caja. La ficha anterior de la base marcaba $199 directos. Para la revisión se tomó el precio explícito V2.1 de $249 y $289 en plataforma.

**Salmone.** La ficha anterior declaraba salmón, arúgula, queso cremoso y ralladura de limón. El costeo conserva esa composición sobre masa artesanal. La proteína pasa de $83.60 a $104.50 al subir de 40 a 50 g. En el editor, ese cambio reduce la contribución directa parcial de $149.98 a $129.08. Philadelphia queda asociada a «Queso cremoso» para las omisiones de cocina.

**Queso.** La sustitución reemplaza 113.40 g de mozzarella por el mismo peso de GÜD. La porción cuesta $15.05 o $22.68. A un suplemento de $15, la contribución incremental es $7.37 directa o $2.87 con comisión del 30 %. Bosco incluye su propio queso.

## Operación y persistencia

- En **Recetas y costos → Recetas madre**, el número de pizzas escala la fórmula de tres bollos. La cocina conserva cucharaditas y cucharadas hasta medir su equivalencia en gramos. El objetivo de 30 cm continúa sujeto a validación del estirado.
- Cada pizza consume una sola porción de salsa preparada de 73.71 g. El tomate aporta $4.79 de base. Al registrar el precio de albahaca y confirmar sus gramos, los ml de aceite y los g de rendimiento terminado, PostgreSQL calcula el costo de la preparación por gramo. Los cambios de precio de sus insumos se propagan a las recetas. El EVOO de montaje figura aparte solo cuando lo indica la receta.
- **Recetas y costos → Simulador de rentabilidad** muestra precios, costos, comisión, contribución, márgenes y fecha de actualización. En **Recetario → Editar receta** se ve el efecto de cambiar un gramaje antes de guardar. La ficha expresa en onzas de peso los ingredientes medidos en gramos.
- La [migración incremental](../supabase/migrations/20261130015737_costing_v21.sql) se aplica sobre una base existente y también desde el seed de una instalación nueva. Registra los valores sustituidos y las once nuevas referencias en la bitácora. Las compras reales continúan en el historial existente. Los datos de costeo carecen de efectos de caja o stock al migrar. Los pedidos conservan la foto, el precio y el costo capturados al comprarlos.
- Las fichas y el checkout operativo leen PostgreSQL. Las dos vistas estáticas se regeneraron desde un sandbox limpio para que coincidan con las fichas operativas. El recetario, el ERP y los pedidos utilizan los mismos insumos y gramajes.
- El máximo de ahorro para los precios propuestos es **15.87 %**, de $189 a $159, redondeado hacia abajo para el anuncio. El banner compara los precios de los canales visibles y recalcula al cambiar el catálogo. El servidor aplica un cupón solo si el cliente envía un código activo. El arte social anterior llevaba un distintivo «−30 %». La [variante de revisión](../public/branding/og-pabloyluca-v21.jpg) lo retira de la imagen y de sus metadatos. El PNG institucional y el hero se conservan.

## Revisión fotográfica

La referencia de encuadre e iluminación es la Bosco aprobada. Las seis tomas reales del 29 de noviembre documentan cornicione, cobertura de queso, champiñones y pepperoni. Los WebP son de 840 × 560 px. Ocho recreaciones de catálogo quedan pendientes de aprobación visual.

| Pizza | Archivo | Estado |
|---|---|---|
| Margherita | [Ver imagen](../public/media/catalogo-v21/margherita.webp) | Recreada desde la toma real con hoja central |
| Pepperoni | [Ver imagen](../public/media/catalogo-v21/pepperoni.webp) | Recreada desde la toma real en ángulo |
| Olive Nere | [Ver imagen](../public/media/catalogo-v21/olive-nere.webp) | Nueva, con aceituna negra |
| Pepperoni & Olive | [Ver imagen](../public/media/catalogo-v21/pepperoni-olive.webp) | Recreada con base de pepperoni real |
| Funghi | [Ver imagen](../public/media/catalogo-v21/funghi.webp) | Nueva, guiada por la toma real de champiñones |
| Pepperoni & Funghi | [Ver imagen](../public/media/catalogo-v21/pepperoni-funghi.webp) | Nueva combinación de los dos toppings |
| Bosco Vegana | [Ver imagen](../public/media/catalogo-v2/bosco-vegana.webp) | Se conserva la referencia aprobada |
| Tonno | [Ver imagen](../public/media/catalogo-v21/tonno.webp) | Propuesta con cinco lajas finas para representar 50 g |
| Salmone | [Ver imagen](../public/media/catalogo-v21/salmone.webp) | Propuesta con cuatro cintas finas para representar 40 g |

Se utilizó ImageGen integrado. La dirección común fue reproducir la masa estirada a mano, el tostado y el tamaño de toppings de las fotos reales, con la pizza completa centrada, mesa de madera oscura, luz cálida y encuadre horizontal de Bosco. La indicación individual de toppings fue la ficha de cada pizza. Para Tonno y Salmone se especificó el número moderado de lajas y se excluyeron ingredientes ajenos a su composición. El peso servido requiere contraste físico en cocina.

## Validación y aprobaciones

La compilación optimizada de Next.js y la comprobación de TypeScript terminaron correctamente. Pasaron **18/18 pruebas de dominio e integraciones** y **10/10 pruebas Playwright** contra el servidor compilado en Chrome. La base de pruebas fue PostgreSQL local mediante PGlite.

| Comprobación | Resultado observado |
|---|---|
| Adquisición, rendimiento y porciones | Once presentaciones verificadas. Diez porciones de atún. Mozzarella 113.40 g, hongos 56.70 g, salsa 73.71 g y caja de $12. |
| Recetas madre | Escalar a seis pizzas mostró 1,000 g de harina y 600 ml de agua. Se rechazó una línea duplicada de tomate en la salsa y se comprobó el recálculo al registrar rendimiento y costo de albahaca. |
| CMS y margen | Salmone pasó de 40 a 50 g en el editor. El margen cambió antes de guardar y la base confirmó un incremento de $20.90 por pizza. El precio de venta permaneció en $259. |
| Historial | Se migró una base de la versión anterior con una venta completada de Tonno a $199. Se compararon todos los campos de pedido, línea y venta antes y después. También se verificó la conservación de una foto personalizada y del inventario. |
| Checkout, stock y KDS | El carrito mixto sumó $472 por dos Margheritas, un suplemento y una Bosco. El pago de prueba llegó a cocina. Se comprobaron las reservas, el consumo correcto de queso, los relojes independientes, el pago duplicado y el rechazo por falta de stock. |
| Catálogo y promoción | Coinciden los precios del CMS y la tienda, las diez imágenes cargan en escritorio y móvil, y el banner usa el ahorro por canal. Se verificaron el suplemento nativo de $0 y los cupones explícitos sin descuento automático. |
| Acceso y publicación | Pasaron las pruebas de roles PostgreSQL, acceso a la administración y metadatos sociales. La instancia de revisión se dejó en modo sandbox con cocina cerrada. |


Quedan por confirmar el diámetro alcanzable, los pesos de levadura y sal, el costo completo del bollo, los gramajes de albahaca y EVOO de la salsa, las compras de albahaca, el rendimiento de salsa terminada, los gramajes provisionales de salmón, Philadelphia y EVOO de montaje, las guarniciones sin pesar y las estimaciones de arúgula y aceitunas. El precio directo de Bosco, los precios y comisiones de plataforma, la decisión sobre Mediterránea, las fotografías y la variante social requieren revisión del propietario antes de producción.

## Archivos de esta revisión

- `app/` — `layout.tsx`.
- `components/ops/` — `CostMatrix.tsx`, `MotherRecipes.tsx`, `Resources.tsx`, `SalesChannelEditor.tsx`.
- `components/store/` — `Storefront.tsx`.
- `docs/` — `SOT-COSTEO-V21.md`, `SOT.md`.
- `docs/qa/v21/` — `catalogo.png`, `costeo.png`.
- `docs/qa/v21/referencias/` — `funghi-detalle-alta.jpeg`, `funghi-detalle.jpeg`, `funghi-entera.jpeg`, `margherita.jpeg`, `pepperoni-detalle.jpeg`, `pepperoni-frontal.jpeg`.
- `lib/` — `contracts.ts`, `published-menu.json`, `sales-channels.ts`.
- `lib/db/` — `index.ts`.
- `lib/domain/` — `commerce.ts`, `common.ts`, `staff.ts`.
- `lib/preview/` — `catalog.json`.
- `public/branding/` — `og-pabloyluca-v21.jpg`.
- `public/media/catalogo-v21/` — `funghi.webp`, `margherita.webp`, `olive-nere.webp`, `pepperoni-funghi.webp`, `pepperoni-olive.webp`, `pepperoni.webp`, `salmone.webp`, `tonno.webp`.
- `styles/` — `ops.css`.
- `supabase/migrations/` — `20261130015737_costing_v21.sql`.
- `supabase/` — `seed.sql`.
- `tests/` — `costing-v21.spec.ts`, `costing-v21.test.ts`, `domain-commerce.test.ts`, `sales-channels.spec.ts`, `social-sharing.spec.ts`, `store.spec.ts`, `vegan-menu.test.ts`, `vegan-store.spec.ts`.
