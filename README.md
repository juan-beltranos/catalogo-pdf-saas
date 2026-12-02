# Catálogo Instantáneo

Aplicación Next.js para administrar productos y generar catálogos PDF. Supabase proporciona autenticación y PostgreSQL con Row Level Security. Cloudflare R2 almacena las imágenes mediante cargas directas con URLs firmadas.

## Arquitectura

- Next.js App Router sirve la interfaz y la API privada.
- Supabase Auth administra registro, inicio/cierre de sesión y recuperación de contraseña.
- Supabase PostgreSQL almacena negocios y productos con aislamiento por propietario.
- `POST /api/assets` valida el token de Supabase y firma cargas o eliminaciones en R2.
- El navegador sube directamente a R2; los bytes no pasan por el servidor Next.js.
- Los PDF se generan localmente y solo se descargan, evitando almacenamiento innecesario.

## Configuración local

1. Instala dependencias con `npm install`.
2. Copia `.env.example` como `.env.local` y completa sus valores. Los nombres antiguos `VITE_PUBLIC_SUPABASE_URL` y `VITE_PUBLIC_SUPABASE_ANON_KEY` siguen siendo compatibles.
3. Aplica las migraciones de `supabase/migrations/` en orden desde Supabase SQL Editor o CLI.
4. Conecta un dominio personalizado público al bucket R2.
5. Define `APP_ORIGIN` con el dominio de producción y ejecuta `npm run configure:r2-cors`. Esto habilita las cargas directas desde producción y localhost.
6. Configura en Supabase Auth las URLs permitidas para desarrollo y producción. En **Authentication > URL Configuration**, usa tu dominio real como **Site URL** y agrega en **Redirect URLs** `https://tu-dominio.com/*` y `http://localhost:3000/*`.
7. Crea los enlaces comerciales en `public.registration_tokens` desde el Table Editor de Supabase. Comparte enlaces con el formato `https://tu-dominio.com/?token=TOKEN_DEL_PLAN`.
8. Ejecuta `npm run dev` y abre `http://localhost:3000`.

## Planes y registro

El registro solo se habilita al abrir un enlace con un token válido. El servidor consulta `public.registration_tokens` y asigna la versión permanente comprada en `app_metadata`. El token no controla la suscripción. El navegador no puede elegir ni modificar el plan. Básico admite 20 productos y una categoría, Pro admite 200 productos y 10 categorías, y Premium no tiene límites. Business incluye Premium y agrega públicos con precios personalizados; Suscripción incluye todas las funciones y catálogos ilimitados e independientes. Las migraciones refuerzan estos límites directamente en PostgreSQL.

Ejemplo de token administrable desde la base de datos:

```sql
insert into public.registration_tokens
  (token_value, label, plan)
values
  ('TOKEN-SEGURO-DE-VENTA-001', 'Licencia Pro', 'pro');
```

Puedes cambiar `enabled`, `expires_at` o `max_uses` de los tokens de registro desde el Table Editor. Para asignar Basic, Pro, Premium, Business o Suscripción a una cuenta existente, utiliza Super Admin. `businesses.plan` y `lifetime_plan` permanecen sincronizados; los usuarios normales no pueden modificarlos.

Consulta [el modelo de catálogos independientes](docs/subscription-catalogs.md) para la migración, permisos y verificación. La tabla `subscriptions` conserva el historial anterior y ya no habilita funciones.

## Producción

Ejecuta `npm run build` y despliega el proyecto en un proveedor compatible con Next.js, como Vercel. Registra allí todas las variables de `.env.example`. Las variables R2 y `SUPABASE_SERVICE_ROLE_KEY` nunca deben usar el prefijo `NEXT_PUBLIC_`.

Para la recuperación de contraseña, define `NEXT_PUBLIC_APP_ORIGIN` con el dominio de producción, por ejemplo `https://tu-dominio.com`, antes de hacer el build/deploy. Si queda vacío, el navegador usa `window.location.origin`, lo que puede provocar enlaces a `localhost` si el build o la vista activa no están usando el dominio público.

La ruta de archivos acepta imágenes de hasta 5 MB y PDF de hasta 25 MB, crea claves aisladas por usuario y genera URLs firmadas válidas durante cinco minutos. Configura caché de larga duración en el dominio personalizado R2 porque cada imagen utiliza una clave única.

Si el bucket todavía no tiene CORS aplicado, la aplicación utiliza temporalmente una carga autenticada a través de Next.js para evitar bloquear al usuario. Al configurar CORS, las cargas vuelven automáticamente al flujo directo de menor costo.

## Migración desde la versión local

Si una cuenta aún no tiene productos, la primera sesión importa los datos existentes de `localStorage` e IndexedDB, sube las imágenes a R2 y guarda los registros en Supabase. La copia local se conserva como respaldo.
