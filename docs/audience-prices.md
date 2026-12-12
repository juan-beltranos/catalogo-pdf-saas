# Precios por público

Aplica `supabase/migrations/20261201121908_audience_prices.sql` y luego `supabase/migrations/20261201123810_catalog_public_slugs.sql` antes de desplegar el cliente. Las migraciones son aditivas: mantienen los precios generales y los datos mayoristas anteriores. El formulario utiliza precios por público y ya no muestra el campo independiente de precio mayorista. No se han aplicado automáticamente al servidor remoto.

En el formulario de creación o edición de un producto, abre **Precios por público → Públicos y precios personalizados** para crear, renombrar o eliminar públicos. Esta gestión está disponible exclusivamente dentro del formulario, junto con las categorías y los demás datos del producto. No hay un límite de públicos. Cada público tiene un identificador estable; renombrarlo conserva sus precios y enlaces. Eliminarlo elimina sus precios de todos los productos del catálogo seleccionado en una transacción.

El formulario muestra un campo por público. Un valor vacío usa el precio general; cero es un precio personalizado válido. Vaciar un campo y guardar elimina ese precio. Los precios pertenecen al producto del catálogo seleccionado. En Suscripción, cada catálogo tiene productos y públicos independientes; editar o eliminar un público no altera los catálogos hermanos.

## Descuentos por público

Aplica también `supabase/migrations/20261212120000_audience_discounts.sql` antes de desplegar esta versión. Agrega `audience_original_prices` sin modificar valores existentes; no se ha aplicado al servidor remoto.

Business y Suscripción permiten definir un precio de venta y un precio anterior por público. El precio anterior debe superar el precio de venta para mostrar una rebaja. Con precio de venta personalizado y sin precio anterior no se muestra descuento. Sin personalizaciones se mantienen el precio y el descuento generales. Se puede personalizar únicamente el precio anterior y conservar el precio de venta general.

El selector de público también actualiza las tarjetas y la búsqueda por precio del editor. Al editar se conservan los campos generales y aparecen los precios y descuentos de cada público con sus etiquetas. Nombre, SKU, descripción, fotos, categorías, cantidad y visibilidad siguen compartidos.

PDF y catálogo digital reciben los mismos valores resueltos. El servidor público no entrega los mapas privados de precios y descuentos de otros públicos. Duplicar un catálogo conserva sus descuentos independientes; eliminar un público borra también sus precios anteriores. Los otros planes conservan su comportamiento y no pueden guardar descuentos por público.

Los descuentos por público se editan en el formulario del producto; las columnas Excel existentes siguen importando y exportando precios de venta.

## PDF y catálogo digital

El selector **Público del PDF y enlace digital** controla la vista previa, el PDF y los botones para abrir o copiar el catálogo digital. El PDF incluye el público en el nombre del archivo y permite filtrar también por categoría.

La URL usa `/catalogo/nombre-de-la-tienda?publico={audienceId}`. Los catálogos adicionales incluyen también el nombre de la edición. Los nombres se normalizan sin tildes y se agrega un sufijo numérico si el enlace ya existe. Al cambiar el nombre de la tienda se regeneran los enlaces de los catálogos que la cuenta puede editar. Los enlaces anteriores `/catalogo/{catalogId}` continúan funcionando y redirigen al enlace actual conservando el público.

El identificador del público se obtiene del selector y no depende de su nombre. Un público inexistente, eliminado o de otro negocio devuelve 404. Sin parámetro se conserva el precio del catálogo. Si el producto no tiene precio para ese público se conserva ese mismo precio. Los precios seleccionados se aplican también al carrito y al pedido por WhatsApp. El servidor entrega al componente público únicamente el precio resuelto de cada producto.

La página genera metadatos Open Graph en el servidor con el nombre de la empresa, su logo guardado y la URL correspondiente al público. Configura `NEXT_PUBLIC_APP_ORIGIN` o `APP_ORIGIN` con el dominio público de producción; si no existe, se usa el host de la petición. El catálogo y la imagen del logo deben ser accesibles públicamente para que WhatsApp pueda obtener la vista previa. `localhost` sirve para pruebas locales del catálogo, pero no para comprobar una vista previa en WhatsApp.

Los enlaces son públicos y no requieren contraseña: elegir un público define una lista de precios, no una autorización de acceso.

## Excel

En **Herramientas de productos → Exportar Excel** se descarga la base existente o una plantilla vacía. Cada público agrega una columna `publico_{nombre}`, normalizada en minúsculas, sin tildes y con guiones bajos; por ejemplo, Revendedores genera `publico_revendedores`.

- Importar permite crear productos y actualizar los existentes por ID o SKU. Para productos nuevos se requiere nombre.
- Para actualizar solo precios, incluye ID o SKU y las columnas de público necesarias. Los datos no suministrados se conservan.
- Las celdas vacías o columnas ausentes conservan precios existentes. El precio cero se importa.
- Los importes negativos, no numéricos o con formato inválido se rechazan antes de confirmar la importación.
- Los públicos deben existir antes de importar sus columnas. Las cabeceras desconocidas muestran un error.
- Al renombrar públicos, descarga un Excel actualizado. Los nombres que generan la misma cabecera no se permiten.
- Para eliminar un precio individual, vacía su campo en el panel y guarda el producto.

Se mantienen las condiciones de acceso a Excel del plan existente.

## Validación

`npm run test:audiences` comprueba selección de precio, cero, precio general, importes locales, identificadores estables y un archivo XLSX real. `npm run test:audiences:db` ejecuta la migración en PostgreSQL mediante PGlite, incluido como dependencia de desarrollo, y verifica creación, renombrado, eliminación, validación, RLS y acceso anónimo denegado. Las pruebas usan una base aislada en memoria, sin modificar Supabase remoto.

La demo `/demo` permite probar gestión de públicos, precios, Excel y PDF con datos temporales de la pestaña.

`npm run test:public-catalog` verifica las URLs y los metadatos para compartir, además de ejecutar la migración de enlaces en PostgreSQL aislado. Cubre nombres con tildes, catálogos existentes, colisiones con catálogos de otras cuentas que no son visibles bajo RLS, ediciones y cambios del nombre de la tienda.

El acceso al módulo requiere Business o Suscripción. Aplicar todas las migraciones posteriores en orden; consulta [el modelo vigente](subscription-catalogs.md), que incluye las restricciones de lectura directa y el uso de la clave privada del servidor para los enlaces digitales.
