# Identidad: NELZURI manda, Growth OS verifica

Corte A de tres. La sesión de Growth OS sigue viviendo en portal-sem. La persona, el Espacio, la membresía, el rol, el permiso y el plan se leen en NELZURI.

## Qué hace este corte

- El canje de `growth-os` crea `identity_sessions` con `authority: "nelzuri"`, `userId` y `tenantId` que devuelve NELZURI. No busca `identity_users` en SeminarioIPN.
- Cada request de esa sesión llama `POST /api/connect/authority` en NELZURI, con el secreto de connect. Esa ruta solo lee.
- Si el Espacio de la sesión ya no tiene membresía, la sesión pasa a otro Espacio que sí tenga, o queda sin Espacio. El cambio a un Espacio sin membresía responde 403.
- Un permiso que ya no viene en la respuesta, o una llave de Growth OS fuera del plan, responde 403.
- La cookie `ah_session` sigue siendo el `_id` del documento. No se firma y no se borran sesiones.

## Transición de las sesiones que ya existen

Una sesión sin `authority` sigue leyendo persona y membresía en SeminarioIPN. Así no se cierra a quien entró antes de este corte, ni a quien solo existe en la base del portal.

La marca se escribe solo al canjear. No hay migración de documentos viejos.

## Costura para los cortes B y C

Los tres cortes se tocan en la sesión y en la autorización. Cada uno entra por un punto distinto para no rehacer este.

| Corte | Entra por | No debe rehacer |
| --- | --- | --- |
| A, este | `authority` en el documento y `loadSessionContext` cuando vale `nelzuri` | La cookie y las rutas de alta |
| B, cerrar altas | Rutas que escriben usuarios, Espacios, membresías, roles y contratos, y `/api/connect/launch` | `loadSessionContext` y el canje. Las sesiones sin marca siguen leyendo la copia local: si B borra esa copia, esas sesiones mueren |
| C, firmar la cookie | `setSessionCookie` y `getSessionIdFromCookie`. El valor firmado se abre y `getSessionById` recibe el mismo `_id` | El campo `authority` y el documento. C no crea otra sesión para invalidar los 71 documentos: rechaza el `_id` pelado cuando la transición de C lo diga |

Orden usable: B puede ir antes o después de C. B no debe exigir que todas las sesiones ya sean `nelzuri`. C no debe cambiar el documento que A guarda. Ninguno de los dos borra `identity_sessions`.

## Fuera de este corte

ECCLESIA, SEM, Congreso y Factura no cambian de módulo. El layout de `/admin` solo cambia de dónde salen permisos, roles y plan cuando la sesión es `nelzuri`. Las condiciones de Congreso y de asuntos estudiantiles quedan igual, y las sesiones sin marca siguen el camino de antes, incluido `ensureTenantRoles`.
