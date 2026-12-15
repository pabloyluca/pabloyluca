# Pablo & Luca · Apple Pay en el checkout web

**15 de diciembre de 2026 · México · MXN · BLOCKED para cobros con Apple Pay**

[Informe de activación](APPLE-PAY-ACTIVATION-REPORT.md) · [Proveedores y configuración](PAYMENT-PROVIDERS-STATUS.md) · [Protocolo del Beto Test](LIVE-PAYMENT-VALIDATION.md)

## Decisión y alcance

Conservar Mercado Pago Bricks para tarjeta y reutilizar Stripe Express Checkout Element para Apple Pay. Google Pay y Link quedan preparados y apagados. El titular indicó que Luzela corresponde a la sesión de NeumoPractice. El acceso puede ser común. Los cobros, eventos, secretos y conciliación de Pablo & Luca requieren una cuenta Stripe independiente según la instrucción de separar ingresos. El titular creó la cuenta independiente de Pablo & Luca y el Dashboard confirmó su sandbox y su cuenta mexicana. El conector y la CLI aún solo tienen acceso a NeumoPractice. No se usaron las claves de ese comercio.

**Avance del 15 de diciembre, segundo corte.** En el sandbox de Pablo & Luca se registraron `pabloyluca.com` y `www.pabloyluca.com`. Tras recargar la lista, los dos siguieron visibles con los filtros **Enabled** y **Apple Pay enabled**. Stripe mostró tarjetas, Apple Pay y Link habilitados en TEST. Google Pay figuró deshabilitado. La comprobación es de configuración, queda pendiente el pago con una wallet.

Stripe LIVE dirige a **Activate Payments → Select business type** al intentar acceder a los dominios. El alta está al 10 %. El titular debe confirmar su régimen y completar la verificación, incluidos los datos del negocio y del banco. No se eligió un régimen en su nombre.

El código de la rama continúa como candidato local. Los únicos cambios de servicio fueron los dos registros de dominio en Stripe TEST. Se conservaron la tienda publicada, los métodos de producción, la cocina, los canales, las recetas, el inventario, los precios, la marca y las fotografías. No hubo cargos, devoluciones ni despliegues.

## Punto de restauración

| Evidencia consultada antes de editar | Resultado |
|---|---|
| Repositorio | `pabloyluca/pabloyluca`, rama de trabajo aislada `codex/pl-apple-pay-002`. El árbol de trabajo histórico `preview/costeo-v21` y los cambios ajenos quedaron intactos. |
| Base publicada | `codex/pl-express-002` en `6b250d60c424b70d7d0efce0fda452f488bfdb9c`. Árbol `5820c0da489674cea9d6b4e901d1c7a742996080`. |
| GitHub main | `c1051f0c4872879d3284214eba8b8b8ca670cd75`. Se observaron 149 archivos diferentes respecto de la base publicada. No se sustituyó main ni se recompuso producción desde ella. |
| Vercel | `dpl_97DJUGbcU3GzW83GGyuby6Qv4J38` en estado READY, producción, SHA de la base. Ambos alias apuntaron al mismo despliegue. |
| Entrega anterior | Se revisaron la publicación, el listado de archivos y el archivo comprimido PL-SOT-CHECKOUT-002. Las cuatro verificaciones del manifiesto pasaron. SHA-256 de la entrega `3ee7cc1c6f477cf22b1a069e6c02e96eccd0cf62ca438bf3c0a58c90d66c4d03`. |
| Supabase de producción | Lectura de 29 migraciones. Presentes `20261215180608`, `20261215180617` y `20261215180627`. RLS activo en las cinco tablas revisadas y dos disparadores comprobados. Cero intentos y cero entradas de auditoría de Stripe en el corte. No se repitieron migraciones. |

## Qué funcionaba y qué cambia en la rama

**Ya publicado.** Pedido de invitado, datos opcionales con consentimiento, resumen, reserva, cobro por Mercado Pago, integración de Stripe sin activar, verificación del pago en servidor, control de pagos, métricas, conciliación y generación de etiquetas. Un dispositivo elegible por sí solo no basta para activar una cartera.

**Cambios de esta fase.** Se reutilizó `ENABLE_STRIPE_LIVE` para limitar el piloto a una cuenta de personal y una hora de vencimiento. La sesión se comprueba en servidor al mostrar el pago, ofrecer métodos, enviar la autorización y reanudarla. Una sesión anónima, un perfil distinto, un rol de cocina, un valor mal formado o el fin del plazo impiden el acceso al piloto. Los parámetros de la URL no conceden permisos. La tienda mantiene el flujo de invitado para los demás clientes.

El elemento oficial recibe Apple Pay en primer lugar y deja la alternativa de tarjeta con Mercado Pago. El proveedor decide la disponibilidad final. El panel impide retirar el Brick en producción, indica cuándo hay un piloto, muestra los últimos 15 cobros web por folio y distingue las entregas procesadas de las inválidas. El saldo disponible en el proveedor y el depósito en el banco se verifican por separado.

Se corrigió un problema de orden de llegada. Una lectura antigua de Stripe podía consumir el identificador necesario para conciliar una respuesta válida posterior. Ahora se revierte esa operación y se permite reintentar. La respuesta al cliente comprueba el estado vigente del intento y el pago que liquidó la orden, incluso si se repite una aprobación anterior a una disputa.

## Ruta de un cobro

1. La tienda crea una reserva y calcula el total en servidor. El frontend recibe el resumen y, solo si procede, la clave publicable. El componente oficial genera un ConfirmationToken.
2. `POST /api/pagos/express` comprueba origen, sesión del piloto, entorno, método y cuenta. El servidor bloquea la orden y excluye otro intento de Stripe o Mercado Pago. Cada creación de PaymentIntent usa una clave de idempotencia vinculada al intento.
3. `syncIntent` vuelve a consultar el PaymentIntent a Stripe. Contrasta entorno, metadatos de orden, método e intento, cargo capturado, importe y moneda. `applyPayment` es la misma operación de negocio que usa Mercado Pago. Un resultado dudoso se mantiene pendiente o en revisión.
4. La confirmación válida alimenta ventas, inventario, historial del pedido, KDS, cola de etiquetas y conversión. El historial probado es el de órdenes del ERP. No se identificó una integración CRM externa independiente.
5. El webhook firmado y la conciliación recuperan resultados tardíos. Si se corta la conexión, se consulta el intento original. Una búsqueda sin resultados inmediatos no permite cobrar otra vez.

## Reversión y límites

En [Control de pagos](https://www.pabloyluca.com/admin?section=settings), un ADMIN u OWNER puede seleccionar **Volver solo a Mercado Pago**. Recargar y verificar `brick=true` y los cuatro interruptores restantes en falso. Confirmar en una sesión nueva que el endpoint de métodos devuelve solo el Brick. Conservar el webhook, las claves y la conciliación hasta resolver los intentos previos. La reversión de métodos no requiere despliegue. La instalación del candidato y los cambios de entorno sí lo requieren.

Antes de publicar, comparar de nuevo el SHA desplegado, los alias y los cambios desde la base. Confirmar los servicios, horarios, tarifas, recetas y stock con el propietario. Mantener desactivada la publicación automática. No activar el modo público por el solo hecho de que el piloto haya pasado.
