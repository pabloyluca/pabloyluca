# Informe de activación de Apple Pay

**Pablo & Luca · 15 de diciembre de 2026 · BLOCKED para el Beto Test**

**La cuenta independiente de Pablo & Luca ya existe.** El correo consta como verificado y Stripe muestra México. La siguiente acción del titular es confirmar **Business type** en **Activate Payments**. Los dos dominios ya están habilitados para Apple Pay en el sandbox de Stripe. El acceso a la configuración LIVE dirige a la verificación del negocio. [Guía por entorno](PAYMENT-PROVIDERS-STATUS.md).

La tienda publicada sigue ofreciendo Mercado Pago. No se ha procesado ninguna compra real ni se han cambiado los métodos de la tienda.

## Evidencia posterior al alta de la cuenta

| Estado | Comprobación | Observación |
|---|---|---|
| PASS | Cuenta separada | El Dashboard identificó Pablo & Luca y su sandbox. Los identificadores difieren de NeumoPractice. El conector y la CLI siguen vinculados únicamente al comercio anterior. |
| PASS | Dominios de Stripe TEST | Se registraron `www.pabloyluca.com` y `pabloyluca.com`. La vista de dominios con el filtro **Apple Pay enabled** devolvió ambos hosts tras recargar. |
| PASS | Configuración de métodos TEST | Apple Pay, tarjetas y Link habilitados. Google Pay deshabilitado. Se conservaron los valores del proveedor. |
| PENDING USER ACTION | Activación comercial | El Dashboard indica 10 %, paso **Select business type**, país México. Faltan la confirmación fiscal del titular, el negocio, el banco y la revisión final. |
| BLOCKED | Registro LIVE | La interfaz de dominios LIVE redirigió a la activación. No se pudo comprobar la capacidad de cobros ni la de liquidaciones. |
| NOT TESTED | Pago del dispositivo | La validación del dominio en Stripe no incluye ningún pago, carga del botón oficial en iPhone, autorización ni prueba de Face ID. |

## Corte de producción

| Estado | Control | Evidencia |
|---|---|---|
| PASS | Base y despliegue | GitHub, Vercel y ambos alias coinciden con el checkpoint publicado `6b250d6`. [Detalle y alcance](PL-SOT-CHECKOUT-002-PHASE-II.md). |
| PASS | Lectura de tienda | `GET /api/menu` devolvió 200 con 11 productos. Margherita disponible a 13 900 centavos, **$139 MXN**. Venta directa y pickup habilitados. Cocina cerrada y entrega apagada. La zona Caseta 135 Aqua / Río figuraba con tarifa cero. |
| PASS | Métodos y permisos | `GET /api/pagos/express` devolvió 200 con `{"brick":true,"stripe":null}`. `GET /api/admin/checkout` sin sesión devolvió 401. Base con Brick, crédito y débito activos. Express, Apple Pay, Google Pay y Link apagados. |
| PASS | Red y seguridad | Los dos hosts tienen HTTPS válido. El raíz redirige al canónico www. No hubo cambios de DNS. |
| BLOCKED | Credenciales y eventos | Pendientes el acceso de integración a la cuenta nueva, las claves segregadas, la comprobación de capacidades y los webhooks. La configuración de dominio TEST se completó en el Dashboard. |
| FAIL | Aislamiento del Preview actual | Coincidencia del host público de Supabase con producción. El proyecto remoto de KDS no está al día para checkout. El piloto local no dependió de ninguno de los dos. |
| FAIL | Recuperación programada | Sin tarea de pagos cada cinco minutos ni `CRON_SECRET` en el proyecto. El cron diario de otra ruta no cubre el requisito. |
| NOT TESTED | Entrega automática actual de Mercado Pago | En el historial se observó un 401 del 4 de diciembre y cuatro resultados sin error registrado. Último registro observado el 12 de diciembre a las 22:37:34 UTC. Falta una entrega automática reciente validada para el vendedor. |
| NOT TESTED | Operación física y dinero | iPhone, Face ID, tiempo de confirmación, autorización, impresión física, comisión, neto y depósito bancario. |

## Pruebas aisladas

**90 casos distintos aprobados** en los grupos finales. Se suman 45 de lógica, 15 de contratos y 30 de Playwright. Tres casos de interfaz se repitieron en WebKit móvil emulado. El ensayo de PostgreSQL nativo se registra aparte. Ninguna ejecución envió una transacción a un proveedor de pagos. Esta batería corresponde al candidato `b9269b9`. El segundo corte actualizó exclusivamente documentación y evidencias. Se repitieron las lecturas de los hosts, el menú y los métodos públicos.

| Estado | Prueba | Resultado y límite |
|---|---|---|
| PASS | Compilación y tipado | Next.js 16.4.6 con webpack, 33 páginas estáticas, TypeScript sin errores. |
| PASS | PostgreSQL local 18.7 | Clúster aislado por socket, migraciones, RLS, competencia por una masa, aprobación única, etiqueta única y vencimiento durante el bloqueo. |
| PASS | Stripe SDK de servidor y PaymentIntent | SDK real contra transporte local. Cuenta MX, método, dominio, claves incompatibles y total derivados de datos de prueba. |
| PASS | Express Checkout y fallback simulados | Chromium y WebKit. Contrato de eventos, disponibilidad, cancelación, rechazo y regreso a tarjeta sin dibujar un botón falso. Resumen probado a 320 px. |
| NOT TESTED | Botón y cuenta reales | Falta cargar el elemento oficial con una cuenta y origen registrados y comprobar elegibilidad verdadera, hoja de Apple Pay y Face ID. Google Pay y Link tampoco se comprobaron en dispositivos reales. |
| PASS | Entrega y pickup | Invitado, recuperación con consentimiento, eliminación de datos guardados, entrega Aqua, descuento, pickup sin dirección, cocina cerrada y falta de masa o ingredientes. |
| PASS | Piloto en servidor | Sesión autorizada solo ve Apple Pay. Invitado, perfil de cocina y ADMIN distinto rechazados. Se comprobaron el vencimiento, el parámetro público sin efecto y la exclusión de Link. |
| PASS | Webhook HTTP y reintentos | Firma de prueba sobre el cuerpo original. Cuerpo alterado recibió 401. Lectura interrumpida recibió 503 y dejó cero ventas nuevas y cero comandas. Reintento y duplicado recibieron 200 tras apagar Express. |
| PASS | Conciliación | Se probaron retrasos, moneda o importes incompatibles, rechazo, disputa, reembolso simulado y bloqueo entre pasarelas. Un intento incierto impide pagar otra vez hasta aclararlo. |
| PASS | Una Margherita de prueba | Una orden, una venta, un pago asociado, un registro por folio de Stripe y Apple Pay, una conversión, una unidad en KDS y una etiqueta. El historial administrativo conservó los datos de prueba. El KDS excluyó el teléfono. Se descontó una masa y se cotejó un ingrediente con su cantidad de receta. |
| PASS | Finanzas simuladas | Bruto de $139 MXN. Comisión ficticia de $5 y neto de $134, con saldo pendiente. Estos importes de prueba no estiman la comisión comercial. |
| PASS | Ticket de sandbox | PDF de una página de 288 × 432 puntos, rasterizado a 203 ppp. Coincidieron los 841 módulos del QR con el original y Core Image leyó `https://pabloyluca.com`. El consumidor y los acuses de impresión se simularon. |
| PASS | Controles y regresión local | Reversión a Mercado Pago, permisos de pagos, último evento procesado, transacciones, errores, métricas, Bricks, Checkout Pro, tienda, inventario, POS, Rappi, Uber Eats, CMS y cocina en los escenarios cubiertos. |

## Incidencias y reproducción

La primera ejecución conjunta agotó existencias en un escenario anterior a Mare e Monte. Se repitió con datos frescos por grupo. En WebKit, la primera interceptación de red no sustituyó el envío local. Se aisló el rechazo en el simulador del navegador y se ensayó el envío HTTP por separado contra el servidor real de pruebas. Se corrigió el origen del servidor local para que coincidiera con el que normaliza Next.js. Los fallos de preparación quedaron resueltos en las ejecuciones finales.

El informe anterior registraba una desviación de LCP de +48 ms móvil y +40 ms escritorio en simulación. No se repitió ese indicador en esta fase. El tiempo del Beto Test se mide por separado.

Para repetir, usar una copia limpia, sin secretos reales, con dependencias del lockfile, `npm run sandbox:setup` y datos desechables. Ejecutar las suites de navegador por grupos aislados y sin un servidor previo en el puerto. El archivo de evidencia de la entrega conserva los grupos y resultados.

```sh
npm run build
npm run typecheck
node --import tsx --test --test-concurrency=2 tests/*.test.ts
node --conditions=react-server --import tsx --test --test-concurrency=2 tests/*.contract.ts
node --import tsx scripts/qa-express-postgres.mjs "$POSTGRES_BIN"
npm run test:mp:browser
npm run test:mp:pro
npm run test:checkout:ui
PL_QA_WEBKIT=1 npm run test:checkout:ui
node_modules/.bin/playwright test --config tests/checkout-ui/pilot.config.ts
```

El siguiente hito es validar Stripe TEST y la entrega firmada en un origen HTTPS aislado. El [protocolo de aceptación](LIVE-PAYMENT-VALIDATION.md) enumera los pasos posteriores. No se puede certificar ausencia de regresiones de producción a partir de esta batería local.
