# Experiencia de checkout · Pablo & Luca

## Qué cambia en la compra

El comprador sigue eligiendo sus pizzas, modificadores y promociones en la misma tienda. El formulario de entrega aparece dentro del carrito. El sitio reserva el pedido en PostgreSQL y abre su URL privada de pago. El total y las opciones se calculan con el pedido reservado. El seguimiento consulta la confirmación del servidor.

| Dato | Recolección | Entrega |
|---|---|---|
| Nombre y teléfono | Obligatorios y editables | Obligatorios y editables |
| Correo para comprobante | Opcional | Opcional |
| Zona y código postal | Se omiten | Se validan con cobertura y tarifa del servidor |
| Calle y número exterior | Se omiten | Obligatorios |
| Torre o departamento y referencias | Se omiten | Opcionales |
| Nota del pedido | Opcional, desplegable | Opcional, desplegable |

Consultar la cobertura y abrir el carrito conserva el código postal en memoria. El acceso «Dentro de Aqua» sólo se ofrece para una zona activa de Aqua con un único código postal. Selecciona esa zona y su código, sin asumir envío gratis. La tarifa se lee de la configuración vigente. Las opciones de recolección y entrega comparten los datos de contacto durante la edición.

## Compradores recurrentes

El formulario admite autocompletar campos desde el dispositivo. «Recordar mis datos» requiere consentimiento explícito y aparece desmarcado. Si se autoriza, la ruta de checkout emite una cookie aleatoria de 256 bits, HttpOnly y SameSite Strict, limitada a /api/checkout. Se exige Secure fuera del entorno local HTTP. Su vigencia es de 30 días. La tabla protegida por RLS guarda sólo una huella SHA-256, la referencia al pedido y el vencimiento. La lectura exige el dispositivo autorizado y un pedido web con pago aprobado. La vinculación se invalida al reemplazarla, elegir «Olvidar mis datos» o vencer. Si se eligió actualizar los datos y el pedido nuevo no se aprueba, el dispositivo deja de recuperar la compra anterior.

El dispositivo autorizado permite revisar y editar los datos antes de confirmar. No se recuperan notas, referencias de entrega, códigos de acceso ni instrumentos de pago. Un teléfono o un enlace de seguimiento no autorizan la recuperación. La compra sigue disponible si falla la recuperación. El cliente omite la función cuando detecta Global Privacy Control y el servidor respeta Sec-GPC. Conviene usar esta opción sólo en dispositivos personales. El carrito existente sigue usando almacenamiento local para conservar las pizzas y su personalización. No se añaden allí nombre, teléfono, correo ni domicilio.

## Disponibilidad y confirmación

El pago muestra las fotos originales y los importes de las partidas, el descuento sólo si existe, la modalidad y el total en MXN. En móvil el total permanece visible al desplazarse por el formulario de pago. Con tres o más partidas, una indicación de desplazamiento acompaña el listado de pizzas. El listado se desplaza de manera independiente y admite foco de teclado. Una o dos partidas se muestran completas. Los campos de contacto usan tipografía de 16 px y el pie respeta el área segura inferior.

El menú no carga SDK de pago. La página de pago consulta la disponibilidad de Stripe sólo cuando el administrador activó Express y algún método. El [Express Checkout Element oficial](https://docs.stripe.com/elements/express-checkout-element/accept-a-payment) decide qué botones presentar, según cuenta, dominio, dispositivo y navegador. Las opciones desactivadas reciben «never». La experiencia no fuerza botones en equipos sin tarjetas elegibles. El código sólo escucha eventos del SDK, sin recrear marcas de pago.

Las wallets pueden entregar nombre, teléfono, correo y datos de facturación o envío dependiendo de la configuración y autorización. La dirección de facturación no acredita el punto de entrega. La cocina necesita el contacto y la cobertura antes de reservar. Por eso se confirman primero los datos logísticos y no se piden de nuevo a la wallet. El proveedor puede solicitar su propia autenticación. Mercado Pago recibe el correo de comprobante para precargarlo si existe.

Cancelar la hoja antes de confirmar desbloquea el selector. Al autorizar, Stripe.js genera un ConfirmationToken y el servidor revisa el pedido y el método antes de crear el pago. La falta de respuesta abre el seguimiento del pedido. Si queda pendiente un desafío se puede completar desde el seguimiento. La URL de retorno se limpia y nunca confirma la venta por sí misma. Sin disponibilidad de wallet, el Brick habilitado se abre automáticamente. También se puede elegir tarjeta mientras se detectan las wallets. Con el Brick deshabilitado y sin wallet compatible, el checkout informa que no hay método disponible en el dispositivo.

## Evidencia visual en sandbox

Comparación de la misma orden de Pepperoni y Mare e Monte con entrega de prueba en Aqua. Las capturas muestran la interfaz renderizada en Chromium de escritorio con ventanas de distinto ancho. El simulador local está identificado como tal. Una prueba de eventos sin autorización de fondos no demuestra disponibilidad de Apple Pay, Google Pay ni Link.

| Vista | Antes | Después |
|---|---|---|
| Móvil, 390 × 844 px | [Pago anterior](qa/checkout-002/final-antes/pago-390.png) | [Pago actual](qa/checkout-002/final-despues/pago-390.png) |
| Escritorio, 1366 × 900 px | [Pago anterior](qa/checkout-002/final-antes/pago-1366.png) | [Pago actual](qa/checkout-002/final-despues/pago-1366.png) |

Las capturas de [recolección](qa/checkout-002/final-despues/recoleccion-390.png) y [Aqua](qa/checkout-002/final-despues/aqua-390.png) usan los datos ficticios del recorrido local.

La meta de 15 segundos requiere un teléfono físico configurado, un pedido recurrente y una autorización real de sandbox con el proveedor. El tiempo de carga de una página aislada no mide esa experiencia.

## Pruebas del flujo

Tres pruebas pasaron en el sandbox con PostgreSQL en memoria y Playwright. El comando es `./node_modules/.bin/playwright test --config tests/checkout-ui/playwright.config.ts` tras compilar. La primera cubre recolección, entrega en Aqua, total y botón visibles a 320 px, consentimiento y revocación, aislamiento entre contextos, Global Privacy Control, recepción de analítica, retorno manipulado y limpieza de parámetros. La segunda usa un transporte local para emitir eventos de Stripe sin reproducir botones de wallets. Verifica cancelación, dos confirmaciones simultáneas con un solo envío, rechazo, cambio de disponibilidad y ausencia de Stripe.js sin credenciales. La tercera comprueba que el [resumen de cuatro pizzas a 320 px](qa/checkout-002/final-despues/pedido-largo-320.png) deja visible el total y permite llegar a cada partida. Estas pruebas no ejecutan un pago de wallet ni comprueban una operación física de Face ID.

## Primera medición durante el desarrollo

El script `scripts/checkout-benchmark.mjs` levanta cada compilación local de Next en el puerto 3288, con PostgreSQL en memoria y pagos simulados. Cada tamaño tuvo una pasada de calentamiento y tres muestras en Chrome 159. Cada pasada abrió un contexto nuevo, visitó el menú y luego el pago con la caché de esa visita. El script comprueba que no haya solicitudes externas. Se muestran las medianas de [la base](qa/checkout-002/antes/mediciones.json) y [la revisión](qa/checkout-002/despues/mediciones.json).

| Pantalla | LCP antes → después | Transferencia antes → después | JS antes → después |
|---|---|---|---|
| Menú, 390 px | 1 236 → 2 292 ms | 2 098 744 → 2 096 378 B | 153 733 → 151 371 B |
| Pago, 390 px | 380 → 700 ms | 6 274 → 17 644 B | 0 → 8 174 B |
| Menú, 1366 px | 2 996 → 532 ms | 1 780 644 → 1 778 278 B | 153 733 → 151 371 B |
| Pago, 1366 px | 496 → 980 ms | 6 274 → 17 644 B | 0 → 8 174 B |

Las 24 muestras registraron CLS 0 y ningún desbordamiento horizontal. La carga inicial del menú ahorró 2 362 bytes de JavaScript al diferir el carrito. El resumen y el selector de pago añadieron 11 370 bytes de transferencia al pago con caché. Las medianas de LCP de pago y del menú móvil empeoraron. Las muestras incluyeron picos de hasta 11 256 ms en la base y 6 756 ms en la revisión. El host local tuvo carga variable. Hace falta volver a medir en condiciones controladas con red móvil, SDK reales y wallets elegibles para juzgar el efecto en Core Web Vitals. No se acredita una mejora de velocidad ni de conversión con estas mediciones.

## Medición de la entrega

La [segunda serie anterior](qa/checkout-002/repeticion-antes/mediciones.json) y la [segunda serie con el nuevo diseño](qa/checkout-002/repeticion-despues/mediciones.json) dieron un LCP mediano de pago móvil de 204 y 900 ms respectivamente. Se redujeron de tres a una las consultas de base que preparan la página privada, reuniendo pedido, producto, zona, interruptores e intentos en una sola lectura. El logotipo declara dimensiones y prioridad de carga. El menú conserva las imágenes previas.

Para la última comparación se invirtió el orden de ejecución y se recogieron cinco muestras por cada pantalla y versión, además del calentamiento. Chrome 159.0.8154.59, localhost, sin emulación de red, misma máquina y mismo recorrido de la medición inicial. Medianas de [la base](qa/checkout-002/final-antes/mediciones.json) y [la entrega](qa/checkout-002/final-despues/mediciones.json). Para repetir, ejecutar el mismo script en el directorio de cada compilación con el directorio de resultados y el número 5 como argumentos.

| Pantalla | LCP base → entrega | Transferencia base → entrega | JS base → entrega | Solicitudes |
|---|---|---|---|---|
| Menú, 390 px | 240 → 336 ms | 2 098 745 → 2 096 376 B | 153 733 → 151 373 B | 34 → 34 |
| Pago, 390 px | 80 → 184 ms | 6 265 → 17 950 B | 0 → 8 176 B | 11 → 16 |
| Menú, 1366 px | 360 → 388 ms | 1 780 645 → 1 778 276 B | 153 733 → 151 373 B | 29 → 29 |
| Pago, 1366 px | 108 → 288 ms | 6 265 → 17 953 B | 0 → 8 176 B | 11 → 16 |

**Resultado mixto.** El menú descarga 2 360 bytes menos de JavaScript. La nueva página de pago requiere cinco solicitudes adicionales y añade unos 11,7 kB tras visitar el menú. La mediana de LCP de pago aumentó 104 ms en móvil y 180 ms en escritorio. La variabilidad entre series impide aislar el efecto de los cambios de servidor. Las 40 observaciones finales dieron CLS 0, sin desbordamiento horizontal ni solicitudes externas. Los SDK externos, el teclado físico o virtual, la latencia celular y el desafío bancario quedan fuera de esta medición. La ausencia de regresión en rendimiento es un criterio pendiente para el piloto.
