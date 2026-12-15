# PL-SOT-CHECKOUT-002 · Compra de invitado y pago express

**Seguimiento del 15 de diciembre de 2026.** La versión publicada se verificó en `6b250d6`. La [fase II de Apple Pay](PL-SOT-CHECKOUT-002-PHASE-II.md) documenta el estado actual, las pruebas aisladas, la cuenta pendiente y el piloto aún sin desplegar. Se conserva debajo el registro de la entrega original.

**15 de diciembre de 2026 · Pablo & Luca · México · MXN · Candidato local para QA.**

Mercado Pago conserva la venta directa. El propietario decidió dejar Stripe pendiente. El código puede ofrecer Apple Pay, Google Pay y Link en sesiones elegibles cuando se habiliten los requisitos del proveedor. La configuración inicial deja los tres apagados. La aceptación en teléfono, el tiempo de 15 segundos y la impresión física siguen pendientes. Esta entrega no habilita cobros reales, automatizaciones de despliegue ni cambios en los servicios remotos.

## Punto de partida

La ruta de trabajo histórica con HEAD `666a600` contiene cambios locales y corresponde a otra etapa del sitio. Se preservó completa. Para mantener el último catálogo y las correcciones de operación conocidas, la referencia de implementación fue el checkout local de `pabloyluca/pabloyluca` asociado a la entrega de Mare e Monte del 14 de diciembre, commit `493ec47886289086a8856b64fce3586184901e17`. El recibo de esa entrega registra el dominio www. La CLI autenticada de Vercel confirmó el despliegue de partida dpl_2cd5v7KrUsfdQtFsi7FCLNgCPTzX y las publicaciones automáticas deshabilitadas. Git confirmó la referencia de origen en la rama codex/mare-e-monte. La rama principal observada y esta base difieren. Antes de una salida hay que comparar nuevamente con el código efectivo del sitio.

La rama aislada es `codex/pl-express-002`. Antes del primer cambio se generó `PL-SOT-CHECKOUT-002-base-493ec47.tar.gz` con SHA-256 `aa7a367ad90e058da101ff5a7b34f76625f98c6108f9a4707e70b1c72c32154b`. El archivo conserva las fuentes versionadas. La base comercial, las variables privadas y el trabajo local ajeno quedan fuera del archivo.

Se revisaron [SOT](SOT.md), [arquitectura](ARCHITECTURE.md), [base](DATABASE.md), [integraciones](INTEGRATIONS.md), [despliegue](DEPLOYMENT.md), [QA](QA.md), las migraciones de venta directa y POS, y los antecedentes de webhooks recogidos en la [auditoría de seguridad](PAYMENT_SECURITY_AUDIT.md). Las ventas históricas y los archivos de producto, receta, fotografía y marca se conservan.

## Diagnóstico y decisión

La persona que compra ya podía hacerlo sin registro. La principal fricción era introducir la tarjeta en el Brick, además de volver a completar contacto y entrega. La página de pago necesitaba un resumen claro antes de autorizar. El Brick actual usa Payments. La opción de Apple Pay de Mercado Pago para web requiere habilitación y otro flujo. No se acreditó que la cuenta resolviera las tres opciones dentro del Brick. La [matriz mexicana de proveedores](PAYMENT_PROVIDER_AUDIT.md) documenta la alternativa con un solo proveedor y las tarifas pendientes de verificar.

Se incorpora Express Checkout Element como opción subordinada a la autorización comercial, al dominio, a los controles del negocio y al dispositivo. Se conserva la caja existente y se separan proveedor, entorno y método. Toda reserva y liquidación sigue en el servidor. El botón de retorno al Brick está en la sección de configuración del administrador.

## Lectura y criterios de salida

| Documento | Uso |
|---|---|
| [Experiencia y capturas](EXPRESS_CHECKOUT_UX.md) | Checkout móvil y escritorio, consentimiento y carga de la página |
| [Arquitectura](PAYMENT_ARCHITECTURE.md) | Intentos, conciliación, variables, datos y fase posterior |
| [Seguridad](PAYMENT_SECURITY_AUDIT.md) | Roles, firmas, reenvíos y casos límite |
| [Resultados de QA](PAYMENT_QA_REPORT.md) | Alcance comprobado y bloqueos de cada escenario |
| [Reversión y activación](PAYMENT_ROLLBACK_PLAN.md) | Orden de cambios y tratamiento de operaciones en vuelo |

### Supabase y servicios conectados

La sesión de Pablo & Luca permitió identificar `pabloyluca-kds-sandbox` (`fagogzjwfhzzysttknky`), coincidente con el vínculo local histórico. En la consola figuraban 33 tablas públicas, 28 columnas en `orders` y ninguna migración visible en la pantalla de historial. Se observaron `payment_gateway`, `settled_payment_id`, `zone_id` y `promo_code`. Faltaban al menos `checkout_flow` y `estimated_at`, correspondientes a `20261201173155_direct_web_checkout.sql`, y campos posteriores del POS. El estado de salud de la instancia no acredita compatibilidad de esquema.

Se conservó intacto ese proyecto. No se aplicaron migraciones, semillas, cambios de roles ni reparaciones de historial. Antes de conectar la aplicación se requiere una comparación de esquema y privilegios en una copia aislada. La [consulta de diagnóstico](../scripts/checkout-preflight.sql) permite detectar prerrequisitos faltantes sin acceder a pedidos. El [ensayo de PostgreSQL](../scripts/qa-express-postgres.mjs) verifica el camino de instalación completo en un clúster local desechable.

### Medición comercial

Como línea base, operar inicialmente con tarjeta y Express apagado, registrar la fecha de inicio y comparar ventanas iguales de días y horarios de cocina, por dispositivo y promociones equivalentes. Evitar mezclar ventas previas sin atribución con sesiones nuevas. El panel calcula el embudo sobre 30 días y distingue los intentos de una liquidación verificada. Registrar recuentos y denominadores al cierre de cada periodo. Un cambio de conversión entre periodos puede depender de campañas, disponibilidad y mezcla de clientes.

Para validar los 15 segundos, medir desde tocar la pizza hasta observar la confirmación verificada de la misma orden, con cliente recurrente que autorizó su perfil y wallet configurada. Separar recolección y Aqua, repetir con una red móvil representativa, registrar p50, p75, p95, cancelaciones, errores y desafíos adicionales. Distinguir tiempo del cliente y tiempo de llegada al KDS. Ninguno de esos tiempos se deduce del LCP local.
