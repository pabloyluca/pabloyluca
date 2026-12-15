# Arquitectura de pagos web · PL-SOT-CHECKOUT-002

## Del carrito al horno

```text
Carrito → POST /api/checkout → pedido pendiente y reserva durante 15 minutos
                                      ↓
                                /pago/[token]
                              ↙               ↘
          Stripe Express Checkout             Payment Brick de Mercado Pago
          ConfirmationToken                   token de tarjeta
          POST /api/pagos/express             POST /api/pagos/tarjeta
          PaymentIntent                       POST /v1/payments
                              ↘               ↙
             Lectura autenticada del recurso del proveedor
             Respuesta, webhook firmado o conciliación programada
                                      ↓
                    applyPayment en una transacción
                  ↙                                 ↘
       Revisión si hay conflicto         Venta, consumos y unidades de cocina
                                         Etiquetas originales y avisos
```

El [carrito](../components/store/Cart.tsx) usa una clave UUID por operación. El servidor compara la huella de la solicitud al repetirla. La cotización y la reserva de insumos y masa se serializan con el resto del comercio. Sólo la base determina producto, precio, modalidad, cobertura, horario, promoción, capacidad y total en centavos. La moneda es MXN. La reserva vence 15 minutos después de su creación. Antes de enviar el cobro se vuelve a cotizar y se renuevan los recursos sin ampliar el plazo. Al vencer, el siguiente ciclo de expiración libera los recursos que sigan retenidos.

El envío directo depende de la configuración existente de venta y del horario de MP. El interruptor nuevo de Brick sólo afecta al selector y a los envíos de tarjeta. Mantener las credenciales y el horario base de MP válidos aunque se pruebe una wallet. El flujo Pro heredado se mantiene aparte de la elegibilidad Express.

### Selección y exclusión de intentos

- La página [de pago](../app/pago/%5Btoken%5D/page.tsx) carga el resumen de la orden y consulta el estado real. Un intento en curso conduce a seguimiento. [PaymentOptions](../components/store/PaymentOptions.tsx) carga el SDK de Stripe bajo demanda. El servidor coteja el origen, las capacidades de la cuenta, el dominio y los interruptores. La disponibilidad comercial se almacena en memoria hasta 60 segundos. El SDK decide la disponibilidad local. El Brick sigue accesible mientras se consultan las wallets.
- **Stripe.** El cliente produce un ConfirmationToken y envía token opaco de pedido y método. El servidor recupera y verifica la vista previa y registra `creating` antes de llamar a Stripe. Sólo quien creó la fila puede crear el PaymentIntent, con clave `pl.express.<uuid del intento>`, importe de la orden y metadatos de vinculación. Un desafío de emisor puede reanudarse desde seguimiento. La URL de retorno y el resultado del cliente nunca liquidan la venta.
- **Mercado Pago.** Se conservan métodos de crédito y débito a una exhibición, validación de vendedor y ambiente, reserva del intento y clave de idempotencia basada en el UUID del pedido. El titular de un intento repetido consulta la referencia ya existente. Los rechazos definitivos del Brick conservan la selección del cliente para volver a intentar desde el carrito.
- **Carrera entre proveedores.** El bloqueo de comercio, el bloqueo de la orden, los disparadores de la migración y un índice único para el intento de Stripe no cancelado evitan iniciar ambos cobros para un mismo pedido. Cerrar una hoja antes del envío desbloquea la interfaz. Un rechazo recuperable de Stripe requiere confirmar la cancelación del Intent antes de cambiar de proveedor. Una solicitud inválida definitiva sin Intent permite liberar el intento. Una respuesta incierta conserva el bloqueo. Una búsqueda vacía nunca justifica repetir el cargo.
- La idempotencia se aplica a un mismo pedido e intento. No permite concluir que dos compras independientes creadas con claves distintas correspondan a un único deseo del cliente. Ante duda operativa hay que conciliar el folio existente antes de generar otro.

### Confirmación y recuperación

Los receptores son [Stripe](../app/api/webhooks/stripe/route.ts) y [Mercado Pago](../app/api/webhooks/mercadopago/route.ts). El de Stripe verifica bytes originales, firma, antigüedad y entorno. Registra el ID del evento, permite reintentar fallos y recupera PaymentIntent, cargo, movimiento de saldo y disputa cuando corresponda. El de MP coteja la firma y consulta el recurso con las credenciales del vendedor. La capa de [comercio](../lib/domain/commerce.ts) deduplica la actualización verificada y protege contra estados antiguos y reversiones ya registradas.

Al liquidar se comprueban proveedor, pedido, ID, estado, importe, moneda, cocina, hora efectiva y disponibilidad de la reserva. El mismo commit registra la venta, consume inventario, confirma la orden, genera originales de etiqueta por caja y encola avisos. El KDS lee las mismas unidades del pedido. Un pago tardío, una discrepancia o un cierre durante la espera pasan a revisión y aviso al operador. El POS manual y las plataformas conservan su propia liquidación. Ningún evento de wallet puede saldar un folio manual.

El [trabajador de conciliación](../lib/integrations/payment-jobs.ts) se ejecuta con `GET /api/jobs/payments` y cabecera Bearer protegida por `CRON_SECRET`. El proceso de trabajos general también invoca la función en entornos compatibles. En `catalog-cms` usar la ruta específica. Configurar el disparo externo cada cinco minutos antes del piloto y comprobar su duración. No se activó ningún cron. Procesa hasta 20 candidatos MP y 10 Stripe por ejecución. Para un Intent sin respuesta busca el UUID en metadata y exige una única coincidencia. Conserva los pendientes de conciliación y los muestra al operador. El cron no sustituye los webhooks de corrección de saldos y reversiones.

### Contabilidad y analítica

`payment_gateway` distingue entornos y canales heredados. `payments.provider` identifica al proveedor, `payments.method` distingue la wallet o el instrumento y `orders.settled_payment_id` identifica la liquidación elegida. Los importes se guardan en centavos. El bruto cobrado, las comisiones, el neto original y las devoluciones se presentan por separado. Cuando falta una comisión o un neto verificado, su agregado queda pendiente. Un saldo disponible en el proveedor aún puede estar pendiente de abono bancario.

Los reembolsos de Stripe se inician en el panel del proveedor con autorización del negocio. Se concilian por los recursos verificados. Las disputas abiertas y pérdidas parciales requieren revisión. El flujo de MP conserva sus controles y rechaza referencias de Stripe. Una reversión no repone ingredientes ya consumidos ni genera otra venta. Revisar en el proveedor comisiones de disputa, ajustes bancarios y movimientos posteriores por separado.

El panel de configuración usa [la API administrativa](../app/api/admin/checkout/route.ts) para OWNER y ADMIN. `checkout_events` recoge inicios, disponibilidad, selección, inicio de pago, cancelación y error. El servidor agrega el vínculo de orden. Los hitos `payment_succeeded` y `checkout_completed` se derivan del pago confirmado en `paid_at`. Los campos de éxito enviados por el navegador se rechazan. Una sesión se cuenta una vez por evento y método. Los errores de interacción son indicativos. Los errores de proveedor proceden además de los intentos y las auditorías. El periodo de 30 días es de consulta. Acordar la política de purga de telemetría antes de la salida.

## Configuración

Los nombres y valores vacíos figuran en [el ejemplo de entorno](../.env.example). No guardar secretos de servidor en variables públicas, repositorio, capturas, panel o informes.

| Uso | Variables y condición |
|---|---|
| Simulación local | `COMMERCE_MODE=sandbox`, `APP_URL` local, `PABLO_DATA_DIR`, `PABLO_UPLOAD_DIR`, `SANDBOX_OWNER_EMAIL`, `SANDBOX_OWNER_PASSWORD`, `SANDBOX_KITCHEN_EMAIL`, `SANDBOX_KITCHEN_PASSWORD`, `SANDBOX_SESSION_SECRET`. Usar `npm run sandbox:setup` en copia limpia y omitir `MP_ENVIRONMENT` en el simulador. |
| Conexión remota | `COMMERCE_MODE=online-sandbox` sólo en QA remoto. `DATABASE_URL` del servidor, `DATABASE_CA_CERT` si corresponde, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`. Conservar rol y permisos por entorno. |
| Mercado Pago | `MP_CHECKOUT_FLOW=bricks`, `MP_ENVIRONMENT=test` para pruebas del proveedor. Para cada prefijo `MP_TEST_` o `MP_PROD_` configurar `PUBLIC_KEY`, `ACCESS_TOKEN`, `WEBHOOK_SECRET` y `COLLECTOR_ID` del mismo vendedor. |
| Stripe | Para cada prefijo `STRIPE_TEST_` o `STRIPE_LIVE_` configurar `ACCOUNT_ID`, `PUBLIC_KEY`, `SECRET_KEY` y `WEBHOOK_SECRET` del mismo ambiente. `APP_URL` debe tener HTTPS y origen registrado. En catálogo comercial se fija el host www. |
| Autorización comercial | `ENABLE_REAL_PAYMENTS=false` y `ENABLE_STRIPE_LIVE=false` en pruebas. El flujo comercial exige entorno y dominio autorizados. Stripe requiere además `VERCEL_ENV=production`, los dos permisos del servidor y los interruptores específicos del panel. |
| Operación | `CRON_SECRET` para conciliación. `RESEND_API_KEY`, `RESEND_FROM` y `ENABLE_TRANSACTIONAL_MAIL` para el servicio existente. Mantener apagados los envíos externos en QA. |

### Extensión posterior para WhatsApp

Un ADMIN podrá originar una única orden de importe autorizado con el mismo cálculo y reserva. Un registro independiente almacenará huella de un token aleatorio, pedido, importe inmutable, moneda, vencimiento, creador y uso. El enlace se resolverá en servidor. El canje transaccional deberá impedir dos usos concurrentes y permitir retomar un pago pendiente vinculado al mismo folio. Antes de enviar o reenviar se revisarán vigencia, revocación y estado del pedido. El enlace dirigirá a la misma selección y al mismo proceso de liquidación. La emisión desde POS, el acceso por enlace y el envío a WhatsApp quedan para esa fase.
