# PIZZA MIA! · Configurador de tienda

El configurador aparece con `PIZZA_MIA_ENABLED=true` en el entorno de pruebas. El servidor construye el catálogo, restringe las opciones de Studio, determina el importe, reserva la masa y los ingredientes y conserva la receta de cada partida. La versión comercial parte desactivada. Además de la bandera necesita una configuración aprobada por un administrador.

## Datos y publicación

Las dos migraciones aditivas se aplican en orden antes de desplegar el backend compatible, incluso si la bandera permanece apagada. La primera añade la [receta inmutable](../supabase/migrations/20261215205840_pizza_mia_snapshot.sql) y la segunda añade los [eventos y políticas](../supabase/migrations/20261215205919_pizza_mia_events.sql). Los pedidos anteriores conservan sus datos. Al revertir la portada desde Studio se mantiene el procesamiento de las órdenes ya creadas.

El sandbox local usa precios ficticios. Para escenarios privados de QA se admite `PIZZA_MIA_PREVIEW_RATES` únicamente en servidor, con `COMMERCE_MODE=sandbox` o `visual-preview`, fuera de producción. Es un objeto JSON con `basePrice` en centavos y `extras` con cada clave del configurador y un par de enteros en centavos para porción completa y media. No almacenar esa variable, los informes económicos ni capturas de precios en el repositorio. El modo visual se utiliza en previews con protección de acceso y pagos bloqueados.

## Rendimiento de la interfaz

- Los botones y el precio tienen prioridad. React difiere la composición de las piezas y el navegador decodifica sus imágenes en forma asíncrona.
- La categoría visible anticipa sus recortes cuando el navegador está libre. Se respeta el ahorro de datos y se omiten las variantes en conexiones 2G, con ingredientes agotados o con fotos sustituidas en Studio.
- Las solicitudes de telemetría del selector esperan al siguiente fotograma. La cola se vacía también al salir de la página y al comenzar el checkout.
- El pulso de cocina usa opacidad y escala. Se conservan la resolución, las sombras, la distribución de los ingredientes y el movimiento reducido.

## Prueba reproducible

Con Node 24 y las dependencias del lockfile, ejecutar `npm run sandbox:setup` en una copia aislada. Usar Chrome con Playwright. Desde una terminal local, con variables comerciales ausentes y ambos interruptores de cobro desactivados, ejecutar lo siguiente.

```sh
npm run build
COMMERCE_MODE=sandbox PABLO_DATA_DIR=memory:// PIZZA_MIA_ENABLED=true \
  ENABLE_REAL_PAYMENTS=false ENABLE_STRIPE_LIVE=false APP_URL=http://127.0.0.1:3423 \
  node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3423
```

En otra terminal, las siguientes pruebas utilizan exclusivamente el servidor de loopback y abren la cocina de simulación.

```sh
node scripts/benchmark-mia.mjs --confirm
node scripts/benchmark-mia.mjs --confirm --direct
node scripts/qa-pizza-mia.mjs
MIA_WEBKIT=1 node scripts/qa-pizza-mia.mjs
```

Cada serie de confirmación abre diez contextos nuevos por tamaño. Chrome emula 390 × 844 y 1440 × 900 con una red de 10/4 Mbps, 40 ms de latencia y CPU limitada a la mitad. El primer ensayo activa el botón con Playwright. El segundo usa entrada táctil en móvil y ratón en escritorio. Event Timing registra el máximo del primer gesto. El percentil 75 es el octavo valor ordenado de diez. Un dato ausente o un p75 de 200 ms o más marca el comando como fallido. Este indicador de laboratorio cubre la primera selección y no sustituye la medición de INP de campo.

El comando sin `--confirm` requiere además la portada anterior de `80c09c8` en el puerto 3421 con las mismas credenciales locales. Alterna cinco rondas por versión y tamaño. Los JSON y capturas se guardan en `docs/qa/pizza-mia/` fuera del control de versiones.

## Resultado de laboratorio · 15 de diciembre de 2026

| P75 de la primera interacción | 390 × 844 | 1440 × 900 |
|---|---:|---:|
| Cinco muestras por tamaño, serie alternada | 80 ms | 80 ms |
| Diez muestras por tamaño, confirmación | 80 ms | 80 ms |
| Diez muestras por tamaño, toque o ratón por coordenadas | 64 ms | 104 ms |

En la confirmación, el LCP p75 fue de 340 ms en móvil y 832 ms en escritorio y el CLS previo al gesto fue cero. Las variantes de la primera categoría añaden unos 178 kB en la ventana medida frente a la revisión anterior del configurador. La prueba se ejecutó con Chrome 159.0.8154.59 sobre builds optimizados en localhost.
