# Suscripción y catálogos independientes

La versión de la cuenta se asigna mediante el enlace de compra o desde Super Admin: Basic, Pro,
Premium, Business o Suscripción. Basic conserva 20 productos y una categoría, Pro 200
productos y 10 categorías, y Premium sus funciones y límites actuales. Business incluye todos los beneficios de Premium y permite administrar públicos y precios
por público en su catálogo principal. Suscripción conserva todas las funciones y permite
crear y duplicar catálogos ilimitados e independientes. La restricción se comprueba en la interfaz y en PostgreSQL.

`businesses` conserva una fila por propietario y sus campos comerciales
protegidos. Cada producto pertenece a un `catalog_id` inmutable y al negocio de
su propietario. No es posible enlazarlo a otro catálogo. Las categorías y los
precios viven en esos productos. `catalogs.store_data` almacena los datos de
tienda, identidad, banners, configuración y públicos del catálogo.

El catálogo principal conserva la compatibilidad con los campos históricos de
`businesses`; un trigger mantiene su copia en `store_data`. Los demás catálogos
empiezan vacíos y no heredan datos de otra tienda. Duplicar genera nuevos
identificadores de productos y copias independientes de la configuración. Las
imágenes pueden reutilizar el mismo objeto inmutable de R2: la API conserva los
archivos que todavía estén referenciados por algún catálogo.

## Migración

Aplicar todas las migraciones en orden, incluida
`20261201223445_independent_subscription_catalogs.sql`, antes de servir el nuevo
editor. La migración es transaccional y requiere los privilegios habituales de
migraciones de Supabase. Mantiene los identificadores y enlaces públicos de los
catálogos y los productos del principal. Copia los productos de cada catálogo
secundario y materializa sus ajustes de precio, descripción, orden y visibilidad.
Los precios y públicos históricos se conservan aunque la versión no permita
editarlos. Las cuentas con acceso activo al modelo anterior pasan a Suscripción
para conservar su acceso. Los registros de `subscriptions` se conservan como
historial; ya no conceden permisos ni vencen la nueva versión.

`POST /api/subscriptions` devuelve 410. Se retira `SUBSCRIPTION_ADMIN_TOKEN` de la
configuración de ejemplo. La vía vigente para cambiar versión es el endpoint
autenticado de Super Admin, que verifica la identidad del administrador.

Al cambiar a Basic, Pro, Premium o Business, los catálogos secundarios quedan en lectura;
sus datos se conservan y vuelven a ser editables al asignar Suscripción. El
catálogo principal continúa funcionando. La versión y los permisos visibles se
actualizan al recargar el editor; la base de datos aplica el cambio de inmediato.

## Verificación y despliegue

`npm run test:catalogs` ejecuta toda la cadena de migraciones en PostgreSQL
aislado con PGlite. Comprueba conservación de datos y enlaces, cinco versiones,
límites de Basic y Pro, creación, duplicación, edición, eliminación, públicos,
aislamiento, bloqueo de ascenso de plan y cambio/restauración de versión.
`npm run test:entitlements` comprueba los permisos de las cinco versiones.

Antes de producción: respaldar la base de datos, aplicar la migración en una
copia de staging y comprobar en navegador las cinco versiones, alternancia de
catálogos, cargas de imágenes, Excel, PDF y enlaces públicos con datos
representativos. Coordinar la migración y el despliegue para evitar escrituras
con el editor anterior durante el cambio. Volver solo al código anterior no
revierte la estructura de datos; usar el respaldo si fuera necesario revertir
el despliegue completo. No se ejecuta esta migración contra producción desde
las pruebas locales.

## Business

Aplicar también `20261202133808_business_plan.sql` después de la migración de catálogos independientes. Agrega Business a los planes asignables y a los tokens de registro; no cambia las versiones de cuentas existentes. Business habilita públicos y precios en el catálogo principal, PDF, Excel y enlaces digitales, conservando las funciones de Premium. La creación, duplicación y edición de catálogos adicionales siguen requiriendo Suscripción.

El botón WhatsApp de Super Admin prepara un mensaje personalizado que promociona Suscripción y sus beneficios. El texto se mantiene en `lib/subscription-promotion.ts`; abrir el enlace no envía el mensaje automáticamente.

## Revisión de permisos y registro (2 de diciembre de 2026)

Aplicar también, en orden, `20261202134904_protect_catalog_price_data.sql` y `20261202135255_atomic_registration_token_usage.sql` antes de desplegar esta revisión. La primera elimina las políticas públicas de lectura directa de tablas: el catálogo digital se entrega desde Next.js con `SUPABASE_SERVICE_ROLE_KEY`, exclusivamente en el servidor, con productos visibles y el precio ya resuelto. Las cuentas autenticadas mantienen acceso a sus propios datos. La segunda reserva de forma atómica los usos de tokens de registro y devuelve el uso reservado cuando Auth rechaza la creación de la cuenta. Estas RPC solo están disponibles para `service_role`.

Las pruebas aisladas incluyen alta de Business desde metadatos protegidos, bloqueo de autoascenso, más de 200 productos y 10 categorías en Business, conservación al bajar/restaurar versión, ausencia de acceso directo anónimo o entre propietarios, y tokens agotados, deshabilitados y vencidos. Las pruebas del payload público comprueban exclusión de productos ocultos, precio cero, precio general y eliminación de precios de otros públicos antes de enviar datos al cliente.

## Pedidos de Suscripción

El módulo **Pedidos** inicia con el catálogo activo. Permite seleccionar todos
los catálogos, uno independiente o los eliminados, y filtrar por PDF/digital,
estado, cliente, referencia, teléfono y fechas. Usa paginación en servidor de
20 registros y conserva por separado las monedas de cada tienda. El detalle
incluye contacto por WhatsApp, entrega, notas, público y productos. Los estados
son pendiente, confirmado, en preparación, completado y cancelado.

Antes de desplegar este módulo, aplicar
`20261204223030_catalog_orders.sql` después de las migraciones anteriores.
Requiere `SUPABASE_SERVICE_ROLE_KEY` únicamente en el servidor. La interfaz
no puede insertar pedidos ni modificar importes o datos históricos: solo el
estado de los pedidos propios de cuentas con plan Suscripción. El endpoint
público `POST /api/orders` valida el pedido y usa una RPC exclusiva del servidor
que calcula precios, público y moneda desde el catálogo, valida visibilidad,
pertenencia y existencias, y guarda el pedido de forma atómica. No descuenta
inventario ni procesa pagos: el comerciante confirma disponibilidad y entrega.

Los pedidos se guardan antes de abrir WhatsApp. Registrarlos no prueba que el
cliente haya enviado el mensaje. Se solicita nombre y celular; el servidor agrega
el indicativo del país configurado en la tienda de ese catálogo. La dirección y
las notas son opcionales. Los reintentos con el mismo identificador
y contenido devuelven el pedido existente. La base de datos limita a 10 pedidos
por catálogo y teléfono cada 10 minutos; esto no reemplaza una protección global
contra abuso en la infraestructura del despliegue.

Los PDF nuevos de cuentas Suscripción apuntan al catálogo digital con
`origen=pdf`, el identificador del producto y el público seleccionado. Abren
el carrito con ese producto y mantienen la atribución al guardar. Los enlaces
por identificador conservan esos parámetros al redirigir al slug. Los PDF
anteriores deben regenerarse; no se importan conversaciones históricas de
WhatsApp. Los demás planes conservan su envío directo habitual.

Cada pedido conserva nombres, SKU, cantidades, precios, moneda y nombre del
catálogo del momento de registro. Editar o eliminar productos no cambia ese
historial. Eliminar un catálogo conserva sus pedidos bajo «Catálogos eliminados».
Cambiar a otra versión oculta y bloquea el módulo sin borrar sus datos; volver
a Suscripción recupera el acceso.

`npm run test:orders` verifica la cadena completa de migraciones en PGlite,
permisos entre cuentas, restricción por plan, PDF/digital, catálogos separados,
precios reales y precio cero por público, stock, reintentos, límite de frecuencia,
cambios de estado e historial tras eliminar un catálogo.
