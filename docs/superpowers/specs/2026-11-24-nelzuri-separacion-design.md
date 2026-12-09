# Separar NELZURI de portal-sem

## Goal

El escritorio empresarial deja de vivir dentro de portal-sem. Queda en una app hermana, `c:\Users\semip\Proyectos\NELZURI`, con su propio Next, dependencias y `.env`, leyendo la base `nelzuri_core`. Growth OS, el congreso y el CMS siguen en portal-sem y en la base que el portal ya usa. Este corte no toca el VPS, Dokploy ni Keycloak.

## Decisiones

- La carpeta nueva está al lado de portal-sem. No es un paquete dentro de este repositorio.
- El código del escritorio se mueve. El código de identidad, Espacios, login y Mongo se copia: Growth OS sigue entrando con esa misma identidad.
- Los datos se copian. No se borra nada en la base del portal.
- El script usa la URI que ya está en el `.env` local de portal-sem y escribe en `nelzuri_core` en ese mismo Mongo. Si ese usuario no puede escribir ahí, el script se detiene. No se crean claves ni se cambia el servidor.
- NELZURI tiene su propio `SESSION_SECRET`. Los documentos de `identity_sessions` se copian, y en la app nueva hay que volver a iniciar sesión.
- `/escritorio` deja de existir en portal-sem. Los enlaces que hoy apuntan ahí usan `NELZURI_APP_URL`.
- Keycloak no se modifica. El `.env` de NELZURI puede repetir las variables de realm que el portal ya tiene. Registrar un redirect nuevo en el realm queda fuera de este corte.

## App NELZURI

Proyecto Next propio.

- `package.json` y dependencias propias. No importa código desde portal-sem en tiempo de ejecución.
- `.env` local, fuera de git, con `MONGODB_DB=nelzuri_core`. `.env.example` sí se versiona, sin secretos.
- Entra lo que el escritorio necesita para arrancar: `src/app/escritorio`, `src/components/desktop`, `src/lib/desktop`, los estilos y los logos de NELZURI, la página de login, y los archivos de identidad, Espacios y Mongo que esas pantallas importan, incluidos los que esos archivos necesitan para compilar. No se copia el admin de identidad ni Growth OS.
- No entran Growth OS, el congreso ni el CMS.
- La carpeta queda en disco como proyecto propio. Este corte no le crea un remoto.

## Copia de datos

Origen: la base nombrada en el `.env` local de portal-sem. Destino: `nelzuri_core`, mismo host, otro nombre de base.

Colecciones:

- `identity_users`
- `identity_sessions`
- `identity_memberships`
- `identity_roles`
- `tenants`
- `space_app_requests`
- `attention_cases`
- `attention_config`
- `attention_threads`
- `attention_locations`
- `attention_presence`

No se copian colecciones de Growth, congreso ni CMS. El script tiene un modo de conteo que no escribe, y un modo que copia. El conteo va primero. La copia es por `_id`: si el documento ya está en `nelzuri_core`, se reemplaza. El origen no se borra.

## Portal-sem después del corte

- Salen la ruta `/escritorio`, `src/components/desktop` y `src/lib/desktop`.
- Permanecen la identidad, los Espacios, Growth OS, el congreso y el CMS.
- Donde el portal ofrecía volver al escritorio o entrar a `/escritorio`, el enlace apunta a `NELZURI_APP_URL`. Sin esa variable, el enlace no se inventa: la pantalla que lo necesitaba deja de mostrarlo.
- Las pruebas de portal-sem que exigían la ruta local `/escritorio` pasan a exigir ese enlace externo, o se retiran si solo cubrían la app que ya no está aquí.

## Prueba de este corte

- NELZURI abre `/login`.
- Sin sesión, `/escritorio` redirige a `/login`.
- El script en modo conteo lista cuántos documentos hay en cada colección del origen.
- No se abre el VPS ni se escribe en la base del portal.
- Un login completo contra Keycloak en un origen nuevo no forma parte de esta prueba.

## Fuera de alcance

- Borrar o vaciar colecciones en la base del portal.
- Crear usuarios de Mongo, cambiar Dokploy, el firewall o el realm de Keycloak.
- Mover `nelzuri_core` de servidor, o copiar Growth, congreso y CMS.
- Unir las dos apps en un monorepo.
