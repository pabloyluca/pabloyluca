# Auditoría de seguridad de pagos

**PL-SOT-CHECKOUT-002 · 15 de diciembre de 2026 · revisión de código y QA local**

El control de cobros se concentra en el servidor. La salida comercial sigue pendiente de validar las credenciales, la elegibilidad de la cuenta y los métodos en dispositivos físicos. Las pruebas usan datos ficticios y transportes controlados. Ninguna requirió cobrar, modificar una base comercial o desplegar.

## Alcance y hallazgos previos

La base revisada fue la copia local `493ec47` asociada al repositorio canónico. El árbol de trabajo histórico `666a600` y sus archivos locales de QA difieren en permisos, modo de venta, acceso web y catálogo. Se preservaron el rol transaccional `pl_web_checkout`, la URL de notificación de producción del Brick, el formato de impresión y las garantías de idempotencia del flujo vigente.

- **Mercado Pago.** La rama histórica de QA documentó cambios de diagnóstico de cabeceras y firma en `9d78e82` y `7037169`, el uso de la URL del panel en `c66a6d4` y la cancelación de pruebas en `0a879e1`. El informe local del 2 de diciembre recoge dos reenvíos firmados del simulador aceptados y entregas automáticas de prueba rechazadas con HTTP 401, caso WCS-60895. El antecedente corresponde al sandbox de entonces. Repetir la entrega automática y el duplicado en el entorno previsto antes de activar cambios.
- **Duplicación entre pasarelas.** La clave existente de `mp_attempts` impedía duplicar un envío a Mercado Pago. Se añadió un bloqueo común a ambas pasarelas y un control de exclusión en PostgreSQL para proteger también una reversión de código.
- **Aprobación tardía.** La base enviaba a revisión reservas vencidas o lotes inválidos. Ahora se comprueban además la apertura de cocina, la existencia y el estado de las reservas, la cantidad de masa y las existencias de las partidas reservadas. Un cobro incompatible queda identificado en el ERP para intervención.
- **Permisos.** Las tablas nuevas utilizan RLS con privilegios revocados a los clientes directos `anon` y `authenticated`. El cliente pasa por rutas de servidor. Las políticas web limitan los intentos a venta directa del entorno previsto. En el pool de catálogo se usa un rol local a la transacción y la identidad del equipo verificada por el servidor. [Controles de acceso de Supabase](https://supabase.com/docs/guides/database/postgres/row-level-security)

## Invariantes verificables

| Riesgo | Control | Resultado esperado |
| --- | --- | --- |
| Total, descuento o zona manipulados | `checkout`, `quote` y `renewPaymentReservation` calculan en centavos de MXN con precios, modificadores, envío, horario, cocina y stock del servidor | Una diferencia detiene el cobro antes de enviarlo |
| Dos pulsaciones o dos pestañas | Clave del pedido vinculada a la huella de los datos normalizados. Bloqueo de la fila de tienda y reserva durante 15 minutos | La misma clave recupera el mismo pedido. Un contenido distinto con esa clave falla |
| Intentos de dos proveedores | Fila persistida antes del POST, índice de un intento Stripe vigente por pedido, validación de flags bajo bloqueo y disparadores en ambas tablas de intentos | Mercado Pago no envía un POST mientras exista un Intent sin cancelar. Stripe tampoco inicia si existe un intento o preferencia MP |
| Incertidumbre de red | Clave de idempotencia del proveedor y conciliación por referencia o metadatos del intento | La ausencia temporal de resultados mantiene bloqueado el segundo cobro. Un rechazo reutilizable requiere cancelación comprobada |
| Retorno de navegador manipulado | El retorno sólo abre el seguimiento. Se consulta el recurso con credenciales de servidor y se contrasta el pedido, entorno, intento, método e importe aplicables | Una URL de éxito o un evento del navegador no genera venta |
| Repetición y desorden | Huella de la revisión en `payment_events`, validación de estados previos y referencia del pago liquidado | Una revisión repetida conserva la venta y los consumos. Un evento anterior no devuelve un aprobado a pendiente ni reactiva un reembolso completo |
| Autorización tardía o stock perdido | Revisión de reserva y cocina en la misma transacción de `applyPayment`. Estado `review`, aviso interno y liberación de reservas retenidas | No se crean comanda, consumo ni etiqueta por un pago incompatible. Se requiere resolver o devolver el pago |
| Cobro correcto | Una fila por pedido en `finance_sales`, movimientos únicos por reserva y original por caja en la cola existente | Una orden de dos pizzas produce dos unidades KDS y dos etiquetas distintas, sin duplicar su lote |
| Reembolso o disputa | Conciliación del recurso verificado y del importe acumulado. Reembolso total cancela trabajos pendientes y retira el pedido activo | Las salidas de alimentos consumidos permanecen en el historial. Se registran importes confirmados por el proveedor |
| POS y plataformas | Separación de pagos manuales y liquidación externa. El intento express exige canal tienda y reserva pendiente | El flujo web no liquida un pedido de mostrador o plataforma |

La garantía de exclusión se aplica al mismo pedido. Dos compras distintas con claves distintas se consideran pedidos independientes. La reserva se libera al vencer durante mantenimiento o la siguiente transacción. La expiración local no demuestra que el proveedor haya anulado un cobro.

## Autenticidad y conciliación

**Mercado Pago.** Se exige un único recurso numérico, la identificación de entrega y el HMAC del manifiesto con comparación en tiempo constante. El estado procede de la API autenticada, con validación de vendedor, entorno y referencia. El control de repetición existente deduplica por revisión del recurso. La firma contiene una marca temporal, pero este receptor conserva la aceptación de reintentos firmados sin imponer una ventana adicional. Una repetición válida puede provocar otra consulta al proveedor. Se conserva el HTTP 401 ante firma ausente o incorrecta. [Webhooks de Checkout Bricks](https://www.mercadopago.com.mx/developers/es/docs/checkout-bricks/additional-content/your-integrations/notifications/webhooks)

**Stripe.** El servidor comprueba la capacidad de la cuenta mexicana y del dominio, la vista previa del ConfirmationToken, el método autorizado y los interruptores. El cuerpo original se verifica con el SDK y una tolerancia de 300 segundos. El receptor comprueba modo, identificador y procedencia, registra la entrega y consulta de nuevo el PaymentIntent. Un cargo aprobado necesita captura, importe recibido, moneda y método compatibles. El balance sólo aporta comisión y neto al estar disponible en la moneda y por el importe esperado. La confirmación puede recuperarse sin el navegador. [Firma y protección contra repetición](https://docs.stripe.com/webhooks#verify-events) · [Finalización en servidor](https://docs.stripe.com/payments/finalize-payments-on-the-server?platform=web&type=payment)

**Operación.** Preservar los receptores, las credenciales de lectura y el trabajo autenticado de conciliación al desactivar nuevas ventas. Revisar las incidencias de ambos proveedores en el control administrativo. Para una autorización sin disponibilidad, cotejar pedido, transacción y saldo con el proveedor antes de efectuar una devolución autorizada. La conciliación de una devolución Stripe efectuada en el proveedor usa el mismo flujo verificado. Las disputas parciales exigen revisión del operador.

## Datos y acceso

- El token de seguimiento es una credencial privada de portador. No compartir su URL ni registrar parámetros sensibles en analítica, capturas públicas o logs. La vista incluye datos de entrega del pedido.
- La recuperación voluntaria usa una cookie opaca HttpOnly y SameSite estricto, segura fuera del entorno local y limitada a la ruta de checkout. En servidor se guarda la huella del token vinculada al pedido, durante 30 días. La lectura requiere un pago aprobado. No hay búsqueda por teléfono.
- La telemetría acepta un catálogo acotado de eventos y categorías de dispositivo. El resultado financiero procede de la venta liquidada. Un evento de cliente puede afectar métricas de interacción, nunca el libro de ventas.
- El servidor restringe los cambios administrativos por sesión y rol, comprueba origen y registra las modificaciones. Las credenciales de servidor y las firmas permanecen fuera del panel. La tabla de intentos no almacena PAN, CVV, ConfirmationToken ni client secret.
- Los interruptores nunca sustituyen la verificación comercial o de dispositivo. Mantener disponible el Brick durante el piloto. Una wallet autorizada por la cuenta puede faltar en el aparato del cliente.

## Evidencia local y límites

| Comprobación | Resultado |
| --- | --- |
| `node --import tsx --test --test-concurrency=1 tests/express-domain.test.ts tests/express-rls.test.ts tests/domain-rls.test.ts` | 8 casos aprobados sobre PostgreSQL embebido en la primera pasada. En la ampliación de Aqua también se comprobó una aprobación en vuelo con Express apagado. Incluye permisos, carreras, revisión, reintentos, envíos tardíos, comisiones diferidas y POS |
| `npm run test:mp` | 3 casos aprobados con transporte local. Cero POST de tarjeta con Stripe activo, un POST después de cancelación ante dos envíos, conciliación por referencia tras timeout y liberación tras error definitivo |
| `node --import tsx scripts/qa-express-postgres.mjs /ruta/postgres/bin` | PostgreSQL nativo 18.7 en socket Unix privado, sin TCP. Migraciones y roles aprobados. Dos compradores para una masa, dos intentos simultáneos y dos entregas de aprobación produjeron una venta, un consumo de masa y un original en cola. Clúster temporal cerrado y retirado |

La prueba de permisos crea perfiles, roles, pedidos y privilegios previos de catálogo ficticios. El ensayo nativo usa filas con la marca de entorno que exige RLS exclusivamente en el clúster temporal, sin credenciales ni llamadas a proveedores. La cola de etiquetas acredita la escritura transaccional. La impresión física, la aceptación del emisor, los webhooks del comercio y la configuración efectiva de permisos en el proyecto remoto requieren comprobación independiente.
