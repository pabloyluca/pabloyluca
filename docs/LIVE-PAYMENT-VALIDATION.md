# Beto Test · Una Margherita con Apple Pay

**Estado al 15 de diciembre de 2026 · BLOCKED. No iniciar aún la compra.**

El propietario autoriza una sola operación desde su iPhone cuando se confirme que el piloto está listo. La prueba local carece de valor financiero. El tiempo objetivo para el cliente recurrente es menor de 15 segundos y permanece sin medir.

## Verificado en la cuenta nueva

- [x] El Dashboard muestra Pablo & Luca y su sandbox bajo el mismo acceso del titular. País México y correo verificado.
- [x] Se registraron www y raíz en Stripe TEST y se comprobó por segunda vez su presencia con el filtro **Apple Pay enabled**.
- [x] La lectura posterior mantuvo el precio de $139 MXN y la disponibilidad de Mercado Pago. El sitio no ofrecía Stripe.

## Antes de convocar la prueba

- [ ] El titular completa **Activate Payments** en la cuenta existente. Al segundo corte, el flujo LIVE seguía en **Select business type** al 10 %.

- [ ] Verificar en la cuenta propia de Pablo & Luca el país, la moneda, las tarjetas, Apple Pay, los cobros y las liquidaciones. Confirmar con el titular banco, descriptor, políticas, tarifas y soporte.
- [ ] Confirmar [dominios, credenciales y eventos](PAYMENT-PROVIDERS-STATUS.md) en sus entornos correctos. Probar el elemento con Stripe TEST en HTTPS y una wallet compatible, también su cancelación, un rechazo, la entrega firmada automática, el reenvío y la recuperación sin navegador. Comprobar el fallback de Mercado Pago con su vendedor de pruebas.
- [ ] Resolver el aislamiento de QA, el plan comercial y la conciliación programada. Verificar permisos, última ejecución y recuperación de pendientes sin nuevos cargos. Confirmar que los webhooks no dependen del navegador ni de un inicio de sesión.
- [ ] Revisar diferencias respecto del despliegue actual, la configuración del proveedor y la receta con el titular. Obtener autorización expresa para desplegar el candidato. Mantener cerrado el acceso público y la publicación automática deshabilitada.
- [ ] Elegir el UUID verificado del perfil ADMIN u OWNER que usará el titular y una ventana UTC que cubra el intento. Instalar el modo temporal del piloto en el servidor. Confirmar en [Control de pagos](https://www.pabloyluca.com/admin?section=settings) que se indica piloto restringido y cuenta MX verificada. Conservar **Tarjeta con Mercado Pago Brick**, habilitar solo **Pago exprés** y **Apple Pay** y guardar. Comprobar que el método aparece únicamente para la sesión seleccionada y que sin sesión el endpoint devuelve solo Brick.
- [ ] Confirmar el estado de cocina y horario de venta con el operador. No cambiar horarios ni abrir o cerrar la cocina para la prueba. Confirmar stock, tarifa, modalidad, capacidad, conexión KDS y agente Beeprt BY-480BT con papel. Tomar un corte de ventas, masa, ingredientes, etiquetas y conversiones para comparar por folio.
- [ ] Volver a leer menú y total. La última lectura indicó **Margherita $139 MXN**, pickup habilitado, cocina cerrada y entrega apagada. Solo usar Aqua si la entrega ya está autorizada y disponible y se conoce la tarifa. Si el total difiere, detenerse antes de autorizar.

Al cumplir todos los puntos, entregar al titular el resumen de cuenta, dominio, claves configuradas sin valores, webhook, estado del elemento, interruptores y vencimiento del piloto. Esperar su acción personal.

## Acciones del titular en Safari

1. Usar un iPhone compatible con Face ID y una tarjeta elegible en Wallet. En Safari, iniciar sesión con el perfil del piloto en [Pablo & Luca](https://www.pabloyluca.com/login). Abrir [pabloyluca.com](https://pabloyluca.com/) en la misma sesión y comprobar que redirige a www.
2. Agregar una Margherita. Confirmar pickup o la entrega disponible y los datos del pedido. Preparar un cronómetro, idealmente en otro dispositivo.
3. Con todos los datos listos, iniciar el cronómetro al pulsar para continuar al pago. Comprobar comercio, moneda y total, y tocar el botón oficial Apple Pay. Si falta o el importe difiere, detenerse. Evitar una compra por otro medio.
4. Autorizar una sola vez con Face ID. Detener el cronómetro cuando la tienda muestre la confirmación del pago verificado. Anotar tiempo y folio. Si queda procesando o se pierde la conexión, conservar el seguimiento y consultar ese mismo pedido.
5. Comunicar solo el folio y el tiempo observado. No compartir el enlace privado de seguimiento, datos de tarjeta ni capturas de Wallet.

## Evidencia necesaria para declarar el resultado

| Verificación | Criterio de aceptación | Resultado LIVE |
|---|---|---|
| Safari y Face ID | Hoja oficial y autorización personal de una sola compra | NOT TESTED |
| Tiempo | Medición desde datos listos hasta confirmación. Guardar segundos, red y dispositivo sin datos personales. La media del panel usa otro inicio. | NOT TESTED |
| Stripe | Un PaymentIntent exitoso, un cargo capturado, wallet Apple Pay, divisa MXN y total exacto. Ningún intento paralelo de MP para ese pedido. | NOT TESTED |
| Webhook | Entrega auténtica procesada, sin duplicar efectos, cotejada con el intento y el pedido. | NOT TESTED |
| ERP e historial | Un folio, una venta WEB, un registro de pago, datos y modalidad correctos. | NOT TESTED |
| KDS y existencias | Una pizza en la cola, una masa descontada y movimientos de ingredientes iguales a una receta. Distinguir la reserva del consumo. | NOT TESTED |
| Beeprt | Una etiqueta física legible, pedido correcto y QR que abre el dominio oficial. Verificar el acuse del agente. | NOT TESTED |
| Finanzas | Contrastar bruto, comisión y neto con la transacción de saldo de Stripe. Anotar disponibilidad y posteriormente la liquidación bancaria en MXN. Dejar lo aún no reportado pendiente. | NOT TESTED |
| Conversión y alternativa | Una conversión vinculada a la orden. Confirmar disponibilidad de Mercado Pago en otra sesión sin hacer otra compra. | NOT TESTED |

## Cierre o incidencia

Finalizar el piloto mediante **Volver solo a Mercado Pago** en Control de pagos. Recargar y verificar los cinco interruptores. Mantener los datos necesarios para notificaciones y conciliación. No activar automáticamente el acceso público.

Ante un cobro incierto, una incongruencia, una impresión faltante o un duplicado, guardar folio y hora y revisar los registros existentes. No repetir el pago, enviar otra pizza, reimprimir, devolver dinero o forzar el estado de la orden. El titular debe autorizar cualquier devolución y el responsable de cocina decide las acciones operativas.
