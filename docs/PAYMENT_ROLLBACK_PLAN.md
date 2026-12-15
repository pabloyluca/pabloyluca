# Activación gradual y reversión · PL-SOT-CHECKOUT-002

**Estado inicial antes de la publicación** · La validación se realizó en local. Se conserva el Brick. Express, Apple Pay, Google Pay y Link arrancan apagados. Stripe queda pendiente por decisión del propietario. No se modificó ningún servicio remoto.

## Retirar Express sin volver a desplegar

1. Con una sesión ADMIN u OWNER abrir la configuración del administrador y el control de pagos. Pulsar **Volver solo a Mercado Pago**. Esperar confirmación y recargar la sección.
2. Verificar los cinco valores efectivos. `brick` debe estar activo. `express`, `apple_pay`, `google_pay` y `link` deben estar apagados. Comprobar también vendedor, entorno, autorización de tarjetas, horario y estado de la cocina. El botón no reabre una cocina cerrada ni cambia las credenciales.
3. Comprobar en un carrito nuevo que aparece el Brick y no se solicita Stripe.js. Una pestaña antigua puede retener un botón. El servidor vuelve a evaluar los permisos antes de adquirir un intento nuevo. Confirmar que un intento previo conserva su seguimiento.
4. Conservar claves de consulta y firma, endpoints de webhook y cron de conciliación de ambos proveedores. Un pago ya enviado puede aprobarse después de apagar la interfaz. No volver a cobrar el mismo folio ni borrar el intento.
5. Registrar hora de Cancún, operador, causa y recuentos pendientes. Revisar `audit_logs` con acción `checkout.flags`, la cola de pagos por revisar, resultados de notificaciones, stock, KDS y trabajos de impresión. Repetir hasta resolver todos los folios y documentar la decisión.

Si MP también falla, cerrar temporalmente la venta directa con los controles operativos vigentes y mantener abierto el seguimiento. Ante indicios de cargo doble, discrepancia de comercio, inventario negativo, impresión duplicada, caída de firmas o cola sin progreso, detener nuevas autorizaciones y escalar al responsable de operación. No forzar un cambio a pagado desde SQL.

## Casos que requieren intervención

| Caso | Actuación autorizada |
|---|---|
| Resultado incierto o navegador cerrado | Consultar la referencia externa del pedido en MP o el UUID del intento en Stripe. Comparar con el recurso autenticado, su importe, moneda y vendedor. Mantener la exclusión hasta recibir una respuesta definitiva. |
| Pago confirmado sin reserva o con cocina cerrada | Mantener en revisión. Acordar resolución con el responsable. Una devolución requiere autorización. Cotejar el saldo y la referencia antes de cerrarla. |
| Reembolso o disputa | Mantener el canal de eventos. Conciliar el bruto, devolución y comisiones reales. Resolver manualmente pérdidas parciales y gastos posteriores. No devolver ingredientes usados al stock. |
| Agente sin acuse | Consultar el ID de trabajo en el agente y CUPS, y confirmar físicamente la caja antes de ordenar una reimpresión autorizada. Un reintento de webhook debe conservar el original. |
| SDK no disponible o cartera no apta | Comprobar el acceso por tarjeta. Revisar el origen y la política de seguridad en QA, sin quitar las comprobaciones de dominio o firma. |

## Recuperación del código

El archivo de la base, el parche binario y la instantánea de la entrega se guardan fuera del checkout histórico. Verificar sus huellas en el manifiesto. Para inspeccionar la entrega basta extraer la instantánea en una ubicación aislada. Para reconstruir desde la base, extraer el archivo anterior en un directorio vacío y comprobar el parche con `git apply --check` antes de usar `git apply`. Usar `npm ci` y `npm run sandbox:setup` exclusivamente sobre la copia local nueva.

Si el panel resuelve el incidente, mantener el código actual. La versión anterior desconoce los intentos y notificaciones de Stripe. Antes de considerar una reversión binaria, mantener un receptor y un trabajador compatibles para eventos tardíos, drenar operaciones pendientes y ensayar la versión candidata sobre una copia con datos históricos. Conservar las tablas nuevas, sus protecciones y todos los registros financieros. No usar un reset de base, restauración global, eliminación de tablas o borrado de pedidos como mecanismo de rollback.

## Condiciones para un piloto futuro

- **Base de datos.** Confirmar destino y privilegios del entorno. Tomar un respaldo restaurable y comprobar la restauración aislada. Ejecutar [preflight](../scripts/checkout-preflight.sql). Comparar también índices, funciones, políticas, privilegios y versiones de migraciones. La consulta enumera columnas clave y presencia del historial. Una lista sin faltantes no acredita por sí sola que los permisos sean correctos.
- **Divergencia del sandbox.** Revisar en una copia los cambios previos desde `20261201173155_direct_web_checkout.sql` hasta `20261204233000_admin_dough_corrections.sql`. Identificar objetos ya existentes antes de ejecutar scripts. No marcar versiones como aplicadas sin evidencia, resembrar el proyecto existente ni lanzar un envío masivo de migraciones. Considerar una instancia de QA nueva si resulta más seguro. La solicitud de redespliegue no requiere alterar el historial del sandbox.
- **Migraciones del candidato.** Una vez resueltos los requisitos y con autorización del entorno, aplicar en orden `20261215180608_pl_express_attempts.sql`, `20261215180617_pl_checkout_control.sql` y `20261215180627_pl_checkout_profile.sql`, antes del código que las consulta. Validar RLS y acceso de roles de ese entorno, los cinco valores iniciales y los conteos e importes históricos.
- **Cuenta y origen.** Validar con el propietario tarifas, liquidación, abonos, horarios, cobertura, versiones de receta y disponibilidad. Preparar exclusivamente el sandbox de Pablo & Luca cuando decida activar Stripe. Registrar el origen HTTPS de pruebas. Verificar por separado www y el dominio raíz si ambos presentan wallets. Revisar banco, MXN, KYC, permisos de claves y estado de Apple Pay, Google Pay y Link. No reutilizar otra cuenta ni copiar credenciales al informe.
- **Eventos.** Configurar `/api/webhooks/mercadopago` para pagos y validar entregas automáticas firmadas del vendedor de pruebas, incluida la incidencia histórica de firma. Configurar `/api/webhooks/stripe` para cambios de PaymentIntent, cargo, devolución y disputa, incluidos `payment_intent.succeeded`, `payment_intent.processing`, `payment_intent.payment_failed`, `payment_intent.canceled`, `charge.updated`, `charge.refunded`, `refund.updated` y `charge.dispute.*`. Verificar el secreto del endpoint de ese entorno. Probar reenvío, demora, expiración, desafío de emisor y recuperación con pestaña cerrada.
- **Conciliación.** Programar y comprobar en entorno autorizado `GET /api/jobs/payments` cada cinco minutos con Bearer secreto. Verificar expiración y vaciado de la cola durante una caída de webhooks. La programación general heredada no garantiza este requisito para catálogo.
- **Aceptación.** Completar la [matriz de QA](PAYMENT_QA_REPORT.md), medir con dispositivos reales y red móvil, validar impresión en Beeprt BY-480BT, verificar la operación sin Stripe y ensayar el botón de reversión. Tomar línea base con MP, luego probar un método por vez. Mantener disponible la tarjeta en el piloto.
- **Producción.** Comparar el candidato con el despliegue activo y sus correcciones posteriores. Obtener autorización expresa antes de desplegar o activar dinero real. No introducir despliegues automáticos.
