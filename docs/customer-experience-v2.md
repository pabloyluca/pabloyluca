# Pablo & Luca · Experiencia de compra V2

Implementación local sobre c1051f0 de main. Pendiente de aprobación para publicar.

## Identidad y privacidad

- El carrito conserva la clave local y el checkout existentes. Quien compra como invitado puede optar, tras el pago aprobado, por recordar ese dispositivo durante 180 días. La página de seguimiento necesita la clave aleatoria del checkout en esa pestaña. Abrir un enlace de seguimiento no basta. La preferencia puede quitarse desde el pie del menú. Se respeta Global Privacy Control.
- El marcador HttpOnly contiene un identificador opaco del pedido y una huella SHA-256 de la clave aleatoria. Es seudónimo y se limita a la última compra recordada. La invitación aparece al agregar una pizza y se descarta por pestaña incluso tras recargar.
- Supabase Auth gestiona Google mediante PKCE. Las cookies de cliente tienen nombre independiente, SameSite Lax, HttpOnly y Secure en HTTPS. Las rutas validan la identidad con getUser y el cliente SSR renueva la sesión al usarla. Se excluyen las identidades con rol de personal. Los secretos del proveedor permanecen en Supabase.
- La compra recordada requiere además que el correo del pedido coincida con el correo verificado de la identidad Google. Una compra sin correo, sin comprobante o con otro correo queda como invitada. No se vinculan otros registros por teléfono o correo. Los pedidos nuevos con perfil se vinculan dentro de la transacción de creación. El historial muestra los pagados.
- El CRM conserva orders y order_items. La migración añade customer_orders y customer_preferences con RLS y revoca acceso directo del navegador. La primera dirección del arreglo es la preferida. El correo procede de Auth. Cambiar los datos de un checkout no sobrescribe el perfil. El servidor vuelve a cotizar las pizzas y verifica existencias agregadas antes de reconstruir el carrito, sin reservar ni generar pedidos.
- Para incorporar Apple o un teléfono verificado, ampliar el verificador de identidad de cliente y exigir una prueba específica de propiedad. Mantener el mismo identificador de Auth y el vínculo único por pedido. No tratar el teléfono escrito en el checkout como identidad.

## Pablo & Luca Club

Las buenas pizzas merecen repetirse.

En el futuro, usar el identificador de Auth y los pedidos pagados vinculados como base de recurrencia y favoritos. Registrar por separado la autorización para campañas, cumpleaños y cupones. No hay beneficios, puntos ni reglas de fidelización activas.

## Activación pendiente

1. Aplicar 20261207152021_customer_experience.sql primero en el entorno de pruebas existente. Confirmar permisos del rol web y del pool de la tienda. No se modificaron bases remotas.
2. En el cliente web de Google configurar como redirección la URL de callback que muestra Supabase Auth para el proyecto existente, habitualmente https://<proyecto>.supabase.co/auth/v1/callback. Configurar el ID y secreto directamente en Supabase, habilitar Google y permitir altas de clientes sin asignación de roles de personal.
3. Autorizar en Supabase la URL exacta de retorno de cada entorno. Para la tienda con www es https://www.pabloyluca.com/api/customer/callback. APP_URL debe coincidir con el origen usado para iniciar la sesión. Verificar NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY. Activar CUSTOMER_GOOGLE_ENABLED=true sólo en el entorno validado.
4. Probar con dos identidades Google de prueba, expiración y renovación real de sesión, cierre de sesión y aislamiento. Confirmar con el propietario el plazo de 180 días y el aviso de privacidad. Producción requiere aprobación expresa.

## QA local del 7 de diciembre de 2026

- TypeScript, PostgreSQL local mediante PGlite y Playwright. Pruebas de dominio en tests/customer.test.ts y tests/domain-rls.test.ts.
- Escritorio Chromium, Android emulado y WebKit con perfil iPhone. Se verificaron el final del catálogo, la persistencia, el cambio de dos Pepperoni por $298 a una por $149 y el vaciado.
- Compra de invitado en el simulador local, consentimiento tras aprobación, invitación, rechazo y nueva pestaña. El proveedor de Auth local simuló Google y validó el desafío PKCE. Se comprobó la sesión tras recargar, el historial, la precarga editable, direcciones, referencias, selección de zona, regreso a invitado, cierre de sesión y respuesta 401 del área administrativa.
- PostgreSQL rechazó la vinculación con prueba incorrecta y la recompra ajena. Se comprobaron el cambio de precio, la falta de stock agregado y el producto desactivado con datos efímeros. Sin cobros reales ni comandas de producción.
- Pendientes la configuración de Google, el acceso real, la renovación con el proveedor y la aplicación remota de la migración. Las vistas móviles son emulaciones.
