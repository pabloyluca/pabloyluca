# Estado de proveedores y configuración de Apple Pay

**Pablo & Luca · 15 de diciembre de 2026 · Dominios propios · MXN**

## Ruta elegida

| Proveedor | Capacidad documentada | Evidencia de esta tienda | Decisión |
|---|---|---|---|
| Stripe | [Apple Pay para web](https://docs.stripe.com/apple-pay?platform=web) y [Express Checkout Element](https://docs.stripe.com/elements/express-checkout-element) permiten presentar métodos según el comercio, el navegador y la wallet. Stripe admite [MXN](https://docs.stripe.com/currencies) y documenta sus [liquidaciones](https://docs.stripe.com/payouts). | El Dashboard confirmó la cuenta mexicana propia y el sandbox de Pablo & Luca. En TEST, Cards, Apple Pay y Link están habilitados. Google Pay está deshabilitado. Pendiente la activación LIVE. | Continuar con la integración existente. Apple Pay será el único método del piloto. Google Pay y Link siguen apagados. |
| Mercado Pago | [Apple Pay México](https://www.mercadopago.com.mx/developers/es/docs/apple-pay/overview) contempla Visa y Mastercard y requiere gestión comercial. El [flujo web documentado](https://www.mercadopago.com.mx/developers/es/docs/apple-pay/attached-model-integration/web-integration) incorpora Merchant ID, certificados y un flujo de pago específico. | Se identificó la aplicación mexicana **Pablo y Luca Web** de Checkout Bricks. El detalle exigió reautenticación. No se pudo confirmar Apple Pay para este vendedor ni un interruptor equivalente en el Brick actual. | Mantener la alternativa de tarjeta. No hay evidencia de que migrar al flujo de Apple Pay de Mercado Pago sea más sencillo para esta cuenta. |

## Activación del titular · PENDING USER ACTION

1. La cuenta ya existe. En [Stripe Dashboard](https://dashboard.stripe.com/) seleccionar **Pablo & Luca**. Desde su sandbox pulsar **Switch to live account**. Se comprobó que el acceso lleva a **Activate Payments**. La verificación del correo figura completa y la activación LIVE está al 10 %.
2. En **Select business type** comprobar **Mexico**. Stripe muestra inicialmente **Persona Física con Actividad Empresarial**. Este valor procede del formulario y no acredita el régimen fiscal del titular. Confirmar o cambiar el tipo según corresponda antes de continuar. Solo el titular debe completar las declaraciones y aceptar las condiciones. Consultar los [requisitos de activación](https://docs.stripe.com/get-started/account/activate) y la [información requerida en México](https://support.stripe.com/questions/required-information-to-open-your-stripe-account-in-mexico?locale=es-419).
3. En **Activar pagos** o el formulario de verificación que muestre Stripe, completar tipo de negocio, razón social o nombre legal, RFC, domicilio, representante, beneficiarios e identidad según corresponda. Informar actividad, productos, modalidad de entrega y [sitio comercial](https://www.pabloyluca.com/). Ingresar la cuenta bancaria mexicana y CLABE para abonos en MXN directamente en Stripe.
4. Revisar [datos públicos](https://dashboard.stripe.com/settings/public) y confirmar descriptor reconocible, teléfono, correo y domicilio de soporte. En la portada inspeccionada no se identificaron enlaces suficientes para verificar privacidad, términos, cancelación, reembolso y entrega. Validar y publicar con el titular los textos reales pertinentes según la [lista de comprobación de Stripe](https://docs.stripe.com/get-started/checklist/website).
5. Autorizar el acceso a la nueva cuenta desde Stripe si el conector solo muestra NeumoPractice. No enviar claves, documentos, capturas de identificación, datos fiscales ni bancarios por el chat. Revisar cualquier requisito pendiente en el Dashboard y las [tarifas aplicables](https://stripe.com/mx/pricing) antes del piloto.

La aplicación compara el identificador de comercio configurado con el devuelto por la API y exige `country=MX`, `default_currency=mxn`, `charges_enabled=true`, `payouts_enabled=true` y `card_payments=active`. Falta comprobar estos valores para la cuenta propia. El banco receptor y la tarifa comercial se confirman con el titular.

## Dominios de pago

| Origen | HTTPS observado | Estado de Stripe para Pablo & Luca |
|---|---|---|
| [pabloyluca.com](https://pabloyluca.com/) | TLS 1.3 válido, certificado Let's Encrypt YR1, SAN correcto, 27 nov 2026 a 25 feb 2027. HTTP 308 hacia www. | PASS en sandbox · Enabled y Apple Pay enabled. BLOCKED en LIVE. |
| [www.pabloyluca.com](https://www.pabloyluca.com/) | TLS 1.3 válido, certificado Let's Encrypt YR2, SAN correcto, 27 nov 2026 a 25 feb 2027. HTTP 200, HSTS. Checkout en `/pago/[token]`. | PASS en sandbox · Enabled y Apple Pay enabled. BLOCKED en LIVE. Este es el origen del checkout. |

**Prueba de persistencia en Stripe TEST.** El listado de dominios habilitados estaba vacío. Se guardó www y después el raíz. Stripe confirmó el registro y la verificación. Tras aplicar el filtro de Apple Pay y volver a cargar la vista con `enabled=true&apple_pay_active=true`, los dos hosts siguieron presentes. Esta prueba se hizo en la interfaz autenticada del proveedor, sin utilizar una clave de otro comercio. No se obtuvo una respuesta de API de la cuenta nueva.

**Pendiente en LIVE.** Los dos accesos al modo real, desde el selector y desde dominios, remitieron al alta. Tras completar el proceso, comprobar la cuenta de Pablo & Luca en [métodos de pago](https://dashboard.stripe.com/settings/payment_methods) y [dominios](https://dashboard.stripe.com/settings/payment_method_domains). Añadir los hosts ausentes sin duplicarlos y verificar `enabled`, `livemode=true` y `apple_pay.status=active`. Revisar por separado el origen HTTPS aislado de QA. El [registro en sandbox](https://docs.stripe.com/payments/payment-methods/pmd-registration) solo acredita ese entorno. El panel de la tienda consulta el host efectivo de la aplicación.

Stripe gestiona la validación del comercio para [esta integración](https://docs.stripe.com/payments/payment-methods/pmd-registration?dashboard-or-api=dashboard). Conservar el DNS y la redirección actuales. Si la interfaz solicita un archivo de asociación, usar exclusivamente el proporcionado por el proveedor. No se generaron identificadores de Apple, certificados ni archivos.

## Vercel y Supabase

Se auditó la lista de variables del proyecto. No se instalaron secretos ni se copiaron credenciales de otros comercios. Los nombres del repositorio son los siguientes.

| Ámbito | Estado | Configuración prevista |
|---|---|---|
| Development | Sin variables de proyecto en este ámbito. QA local con simuladores y datos efímeros. | `COMMERCE_MODE=sandbox`, `ENABLE_REAL_PAYMENTS=false`. Para Stripe TEST usar origen HTTPS aislado, `MP_ENVIRONMENT=test` y únicamente credenciales TEST. |
| Preview | Sin claves Stripe. El host público de Supabase observado coincide con el de producción. La base remota de KDS para pruebas carece de `checkout_flags`, `stripe_attempts` e historial de migraciones equivalente. | No cursar pedidos de ensayo sobre ese Preview. Verificar una base separada, permisos y migraciones antes de usar `online-sandbox`, `APP_URL` HTTPS estable, `MP_ENVIRONMENT=test`, `MP_CHECKOUT_FLOW=bricks` y credenciales TEST. |
| Production | Se encontraron `ENABLE_REAL_PAYMENTS` y `MP_PROD_PUBLIC_KEY`, `MP_PROD_ACCESS_TOKEN`, `MP_PROD_COLLECTOR_ID`, `MP_PROD_WEBHOOK_SECRET`. No se encontró `STRIPE_*`, `ENABLE_STRIPE_LIVE` ni `CRON_SECRET` entre las variables del proyecto. Express apagado en la respuesta efectiva. | Conservar la configuración de MP. Usar únicamente variables LIVE de la cuenta nueva en producción, primero con Stripe apagado. El modo `catalog-cms` fija el origen www. En `live` se comprueba `APP_URL`. La aplicación exige `VERCEL_ENV=production` y `ENABLE_REAL_PAYMENTS=true` para iniciar cobros LIVE. |

- TEST usa `STRIPE_TEST_ACCOUNT_ID`, `STRIPE_TEST_PUBLIC_KEY`, `STRIPE_TEST_SECRET_KEY` y `STRIPE_TEST_WEBHOOK_SECRET`.
- LIVE usa `STRIPE_LIVE_ACCOUNT_ID`, `STRIPE_LIVE_PUBLIC_KEY`, `STRIPE_LIVE_SECRET_KEY` y `STRIPE_LIVE_WEBHOOK_SECRET`.
- En [Vercel → Environment Variables](https://vercel.com/pabloyluca/pabloyluca/settings/environment-variables) guardar cada secreto de servidor como sensible donde se admita. Asignar la clave de firma del destino exacto a su entorno. Usar una clave restringida con los permisos necesarios para leer la cuenta, dominios, tokens de confirmación, cargos, saldo y disputas, y consultar, crear, confirmar y cancelar PaymentIntents. Validar permisos en TEST. El cliente solo recibe la clave publicable. Evitar duplicar las variables con nombres genéricos o prefijo `NEXT_PUBLIC_`.
- En producción, `ENABLE_STRIPE_LIVE=false` mantiene cerradas las nuevas autorizaciones de Stripe. En sandbox las pruebas siguen el modo local, las credenciales TEST y los interruptores. En el candidato el valor `pilot:<UUID de perfil>:<AAAA-MM-DDTHH:mm:ssZ>` restringe el acceso a un ADMIN u OWNER y vence a la hora indicada en UTC. `true` habilitaría el alcance público y queda excluido del piloto. El código anterior no admite el formato del piloto.

## Webhook y conciliación

**Configuración pendiente en ambos entornos.** El sandbox y el sitio de producción permanecen separados. El conector y la CLI están asociados a otra cuenta y el Preview actual no ofrece una base aislada. Para un ensayo local se puede usar [Stripe CLI con el sandbox propio](https://docs.stripe.com/webhooks#local-listener). No se apuntó un webhook TEST al comercio publicado ni se abrió un túnel de red.

En [Workbench → Webhooks](https://dashboard.stripe.com/webhooks), seleccionar la cuenta independiente y crear o verificar por entorno un destino para eventos de **esta cuenta**, con objeto completo. El endpoint LIVE previsto es `https://www.pabloyluca.com/api/webhooks/stripe`. Para TEST usar el host de QA verificado. No enviar datos TEST al sitio productivo. Seguir la [guía de firmas y reintentos](https://docs.stripe.com/webhooks).

| Objetivo | Eventos propuestos |
|---|---|
| Estado del intento | `payment_intent.succeeded`, `payment_intent.processing`, `payment_intent.payment_failed`, `payment_intent.canceled` |
| Cargo, comisión y devolución | `charge.updated`, `charge.refunded`, `refund.updated` |
| Disputa | `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed` |

El manejador comprueba el cuerpo original y la firma con tolerancia de 300 segundos, modo, identificador de evento y ausencia de cuenta Connect. Ignora entregas ya procesadas, vuelve a leer el recurso en Stripe y permite reintentos ante 503. Un evento de ejemplo sin metadatos de la tienda puede recibir 200 y quedar ignorado. La evidencia válida requiere un intento propio y el resultado procesado. El destino real, la clave de firma y las entregas automáticas siguen sin verificarse.

**Conciliación pendiente.** El equipo de Vercel figura en Hobby. El cron actual llama una vez al día a `/api/jobs`, ruta bloqueada en modo catálogo CMS. El endpoint dedicado `GET /api/jobs/payments` requiere autenticación Bearer con `CRON_SECRET`. El plan de operación pide verificarlo cada cinco minutos, incluida la recuperación si falla un webhook. Hobby limita el cron a una vez al día y su uso a proyectos personales no comerciales según los [límites de cron](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing) y las [condiciones de uso de Vercel](https://vercel.com/docs/limits/fair-use-guidelines). Revisar con el titular el plan comercial y la programación antes de operar. No se contrató un plan, ni se cambió el cron, ni se ejecutó el conciliador remoto.
