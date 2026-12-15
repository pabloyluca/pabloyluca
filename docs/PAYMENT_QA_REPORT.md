# Verificación de checkout · PL-SOT-CHECKOUT-002

**15 de diciembre de 2026 · México · Pruebas locales con datos ficticios · Sin cobros reales**

**Decisión de entrega** · Candidato funcional en el sandbox local, con Mercado Pago por defecto y Stripe apagado. Quedan pendientes la aceptación comercial y la prueba en dispositivos. Tras la validación local, el propietario solicitó push y redespliegue cuando estuviera listo. La promoción queda sujeta a compatibilidad de esquema y validación operativa.

| Estado | Resultado |
|---|---|
| PASS | Compilación, tipos, transacciones locales, RLS, recuperación de pago, integración con KDS, inventario, POS, etiquetas en PDF, checkout de invitado, configuración y simulaciones de proveedor. |
| FAIL | La comparación final de LCP aumentó en las cuatro combinaciones de pantalla y ruta. No se alcanzó el criterio de evitar cualquier regresión de carga. |
| BLOCKED | El esquema del sandbox remoto está atrasado respecto de la base del candidato. No se acreditó autorización de wallets en la cuenta MP. Stripe queda pendiente de activación por elección del propietario. |
| NOT TESTED | Apple Pay, Google Pay o Link con autorización de un titular, dispositivos físicos, compra en menos de 15 segundos, entrega real de webhooks, hardware Beeprt, liquidación bancaria y tráfico del sitio publicado. |
| PENDING USER ACTION | Cuando se retome la activación, identificar el comercio y validar condiciones, tarifas y cuenta de abono. Acordar el destino de QA remoto y la prueba física. No compartir claves por chat. Cualquier paso comercial o productivo exige autorización separada. |

## Matriz de aceptación

Cada PASS se limita a la evidencia de la misma fila. La simulación reemplaza al proveedor externo, al dispositivo de cobro o al sistema de impresión según se indica.

| Caso | Estado | Evidencia y límite |
|---|---|---|
| iPhone con Apple Pay | BLOCKED | Sin cuenta y dominio de Stripe de Pablo & Luca habilitados. Face ID y cargo de prueba en teléfono, NOT TESTED. |
| Android con Google Pay | BLOCKED | Falta configuración comercial de pruebas. Biometría y autorización en dispositivo, NOT TESTED. |
| Escritorio con wallet, Safari y Link | BLOCKED | Se verificó el filtro de disponibilidad en pruebas aisladas. No se acreditó una sesión de wallet real. |
| Escritorio sin wallet | PASS | Playwright, simulador de tarjeta y Brick con SDK sustituido. Selector accesible sin wallet y sin cargar Stripe.js con Express apagado. |
| Mercado Pago tradicional | PASS | Transporte local y Chromium. Brick, desafío recuperable, firma inválida rechazada, entrega válida repetida y conciliación. Checkout Pro también se ejercitó por separado. Entrega automática del proveedor, NOT TESTED. |
| Cancelación de wallet | PASS | Eventos de prueba del elemento. Cerrar antes de enviar permite volver al selector. Una confirmación duplicada origina un solo envío. Hoja nativa, NOT TESTED. |
| Rechazo y reintento | PASS | Tarjeta simulada conserva carrito. Intent rechazado libera la alternativa sólo tras cancelación verificada. |
| Webhook repetido o desordenado | PASS | SDK Stripe con firma de prueba y consulta autenticada simulada. MP con firma de prueba y recursos locales. Se conservan una liquidación y los eventos terminales. |
| Doble clic, simultaneidad y cambio de proveedor | PASS | PostgreSQL local, claves por intento, bloqueo mutuo MP y Stripe, intento sin respuesta, búsqueda eventual y respuesta perdida. La garantía se refiere al mismo pedido. |
| Cierre de pestaña o pérdida de red | PASS | Contratos sin navegador que recuperan el recurso posteriormente. No se procesa una venta por la URL de retorno. |
| Última masa | PASS | Dos conexiones en PostgreSQL 18.7. Una reserva ganadora, una venta, una salida de masa y un solo original. |
| Cocina cerrada antes o durante el pago | PASS | Se impide pedir. Si la cocina cerró tras la autorización se envía a revisión sin venta ni KDS. |
| Expiración bajo bloqueo y falta de disponibilidad | PASS | Se valida la hora efectiva al recuperar el bloqueo. Aprobación tardía o reserva incompleta pasa a revisión. Sin venta, trabajo de etiqueta o consumo. |
| Pickup | PASS | Recolección sin domicilio. Consentimiento, recuperación sólo del perfil pagado, modificación, revocación, aislamiento de navegador y GPC. |
| Entrega Aqua | PASS | Se comprueba zona, CP, domicilio y total. Datos del envío y contacto comprobados en el original en cola. |
| Promoción activa | PASS | Pedido de prueba por $149 MXN, con 10 % de descuento, cobro por 13 410 centavos y envío gratis. Se rechaza un total manipulado. |
| KDS y cocina | PASS | Unidades, personalización y cronómetros independientes para varias pizzas. Una liquidación visible tras confirmación en servidor. |
| Inventario y ERP | PASS | Consumo único de masa e insumos, historial y venta única. No se repone automáticamente comida elaborada al devolver fondos. |
| Beeprt BY-480BT | PASS en cola y PDF · NOT TESTED en hardware | Una etiqueta original por caja. Tres PDF de una página a 288 × 432 puntos, QR y folios. Doble acuse del agente simulado y cola final vacía. Pendiente verificar impresión, legibilidad y lectura óptica físicas. |
| Reembolso, disputa y contracargo | PASS | Recursos simulados con comisión y neto pendientes y luego confirmados, devolución parcial y total, disputa y pérdida total. Pérdida parcial a revisión. |
| Stripe deshabilitado | PASS | Roles y acciones del panel, vuelta a MP sin despliegue y rechazo de nuevas autorizaciones deshabilitadas. Un cobro en vuelo conserva su confirmación al retirar Express. |
| POS manual | PASS | Cobro, pérdida de respuesta, permisos, existencias y doble clic. El cobro web no liquida un folio manual. |
| Rappi y DiDi | PASS | Captura manual como plataforma externa, rechazo de duplicados y separación por canal. Rappi también en navegador. Sin conexión comercial externa. |
| Uber Eats | PASS | Adaptador en modo fixture, notificación repetida, una masa, un folio KDS y una etiqueta. Sin cobro web ni llamadas al marketplace. |
| Administración, privacidad y embudo | PASS | Roles de PostgreSQL y Playwright. Se rechazan datos extra y éxitos declarados por cliente. No se exponen claves. Se distingue la atribución de sesión de la contabilidad. |

## Evidencia de ejecución

Pasaron los **54 casos distintos de lógica y contratos** y **20 casos de Playwright**, además de las pruebas de concurrencia en PostgreSQL nativo. En una repetición con carga alta el caso Brick superó los 160 segundos durante la limpieza. Al repetirlo en solitario con un límite de 300 segundos finalizó correctamente en 53 segundos. No se relajó ninguna comprobación funcional.

Ejemplos de la cola de prueba en [Brick, caja única](qa/checkout-002/etiquetas/brick-1.pdf) y [Checkout Pro, primera caja](qa/checkout-002/etiquetas/pro-1.pdf) y [segunda caja](qa/checkout-002/etiquetas/pro-2.pdf). Las etiquetas son de prueba. El QR mantiene el recurso del sistema de impresión existente.

## Ejecución reproducible

Usar una copia local limpia de la entrega, Node compatible con el proyecto, `npm ci`, `npm run sandbox:setup`, Chrome o Chromium de Playwright y ninguna variable comercial activa. El ensayo nativo requiere los binarios de PostgreSQL. Las pruebas de navegador abren servidores locales independientes y bases desechables.

| Serie | Resultado |
|---|---|
| `npm run typecheck` y `npm run build` | PASS. Next.js 16.4.6 con webpack. |
| `node --import tsx --test --test-concurrency=2 tests/*.test.ts` | 43/43 en la pasada completa. Después se añadió la prueba de Aqua con retiro de Express y se repitió el archivo `tests/express-domain.test.ts` con 7/7. Total de 44 casos distintos. |
| `npm run test:stripe`, `npm run test:mp`, `npm run test:checkout` | 6/6, 3/3 y 1/1. SDK, transportes simulados y embudo de servidor. |
| `node --import tsx scripts/qa-express-postgres.mjs /ruta/postgres/bin` | PASS. Clúster temporal por socket privado, migraciones completas, consulta previa, políticas y contención real entre conexiones. |
| `npm run test:checkout:ui` | 3 pruebas de Chromium. Formulario, consentimiento, cancelación simulada y resumen largo a 320 px. |
| `npm run test:mp:browser` y `npm run test:mp:pro` | Un caso por flujo. La prueba Pro selecciona un archivo independiente del de Brick. |
| `npm run test:e2e -- tests/store.spec.ts tests/vegan-store.spec.ts tests/payment-control.spec.ts tests/access.spec.ts` | Ocho casos de tienda, acceso y controles. |
| `npm run test:e2e -- tests/kitchen-admin.spec.ts tests/label-studio.spec.ts tests/ops.spec.ts tests/pos-external.spec.ts tests/pos-stock.spec.ts tests/pos.spec.ts` | Siete casos de operación. |

En las primeras pasadas se detectaron selectores anteriores al checkout directo, expectativas que mezclaban los relojes de preparación y horno, y un simulador de impresión que no declaraba la capacidad de Label Studio. También se corrigió el origen de las peticiones del checkout y se vinculó la prueba Pro con el flujo correcto. Se verificaron de nuevo los escenarios afectados. Las suites se ejecutan por grupos para no compartir estado de cocina entre escenarios independientes.

## Rendimiento y límites

Las [mediciones y capturas](EXPRESS_CHECKOUT_UX.md) incluyen tres series. En la última, LCP mediano del pago de 390 px de 80 a 184 ms y de 1366 px de 108 a 288 ms. El menú descargó 2 360 bytes menos de JS y la página de pago añadió 8 176 bytes de JS con el menú en caché. El CLS fue cero y no se detectó desbordamiento horizontal en las 40 observaciones finales. Medición local con variabilidad, sin SDK externos ni red móvil. Confirmar tiempos y conversión en el piloto.

Los límites operativos y la secuencia de activación se detallan en [reversión](PAYMENT_ROLLBACK_PLAN.md). Antes de una prueba conectada hay que resolver la divergencia descrita en el [SOT](PL-SOT-CHECKOUT-002.md), comprobar la entrega automática de MP con firma válida y validar compatibilidad de CSP y 3DS. La ejecución local no modifica el sandbox remoto ni representa aprobación de producción.

## Entrega

La [lista de los 61 archivos de implementación](qa/checkout-002/archivos-implementacion.txt) corresponde al commit local `5883a818d3649dab2f7e1e89eab5d10659e5f30f`. La entrega complementaria incluye documentación, evidencia y el ensayo adicional de Aqua. Las [tres migraciones](../supabase/migrations/) se probaron en local. El [registro de resultados](qa/checkout-002/resultados.txt) conserva nombres de prueba y resultados, sin variables privadas ni trazas de sesión.
