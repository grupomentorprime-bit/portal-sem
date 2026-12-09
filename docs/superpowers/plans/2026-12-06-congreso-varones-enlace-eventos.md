# Enlace del Congreso de Varones con la agenda de eventos

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** El 3.° Congreso Nacional de Varones aparece como evento del Departamento Nacional de Varones de la IPN Chile, y toda su operación sigue en las colecciones y pantallas que ya tiene.

**Architecture:** Se enlaza. No se migran fichas, pagos, alojamiento, iglesias, importaciones ni auditoría. La clave del enlace es el id que el congreso ya usa: `ipn-congreso-varones-2026`. ECCLESIA guarda la identidad del encuentro (ámbito, nombre, inicio, término, lugar) con ese mismo id. portal-sem sigue siendo la operación de ese id. Un culto de una congregación no pasa por este enlace.

**Tech Stack:** ECCLESIA (agenda, `ecclesia_eventos`) y portal-sem (módulo `src/core/congress` y `src/lib/congress`, Mongo del tenant `ipn-chile`).

## Global Constraints

- El id operativo sigue siendo `ipn-congreso-varones-2026` (`CONGRESS_EVENT_ID` en `src/core/congress/constants.ts`).
- El tenant sigue siendo `ipn-chile`. La unidad sigue siendo `departamento-nacional-de-varones` (`IPN_CHILE_VARONES` en `src/core/units/ipn-chile.ts`).
- Ningún documento de `congress_registrations`, `congress_payments`, `congress_lodging_homes`, `congress_lodging_assignments`, `congress_lodging_church_requests`, `congress_churches`, `congress_import_batches`, `congress_audit`, `congress_claim_requests` ni `congress_sequences` cambia de colección ni de `eventId`.
- El aporte sigue en `17000` CLP y cubre los dos días. Las noches de alojamiento siguen siendo `2026-11-20` y `2026-11-21`. Los días de llegada siguen siendo sábado y domingo.
- El formulario público sigue siendo `ipn-asistencia-congreso-varones-2026`. El panel sigue en `/admin/portal/congreso-varones`.
- El inicio público sigue siendo el sábado 21 de noviembre de 2026 a las 08:00 y el término el domingo 22 de noviembre de 2026 a las 18:00, hora de Chile (`CONGRESS_VARONES_EVENT` en `src/lib/experience/forms/congress-varones-calendar.ts`). El lugar sigue siendo Iglesia Pentecostal Nazareth, Carampangue 1232, Quilicura.
- Este plan no reemplaza `CONGRESS_EVENT_ID` en los lectores ni en los escritores del congreso. Crear el próximo congreso desde «Nuevo evento» es otro plan.

---

## Cadena

IPN Chile (denominación) → Departamento Nacional de Varones → sus congresos.

El 3.° Congreso Nacional de Varones es uno de esos congresos. Dorcas y JUMIX son otros departamentos de la IPN Chile. Este plan no les abre el panel del congreso.

## Qué se conserva

La operación que ya existe, con los mismos documentos:

| Pieza | Dónde sigue |
| --- | --- |
| Evento base (`name`, `formId`, `contributionClp`, `nights`) | `congress_events` / `_id` `ipn-congreso-varones-2026` |
| Inscripción por formulario, importación o puerta | `congress_registrations` |
| RUT único por evento, ficha provisoria o verificada | mismos campos `identity` |
| Días previstos, distintos de la llegada | `expectedDays` |
| Llegada de sábado y de domingo, primera hora inmutable, historial | `attendance`, `attendanceMeta`, `attendanceHistory` |
| Cargo, exención, rebaja y restauración | `chargeAmountClp`, `chargeHistory` |
| Pagos, imputación, folio `CV-2026-#####`, anulación | `congress_payments`, `congress_sequences` |
| Casas, cupos por noche, camas, pedidos de iglesia | colecciones `congress_lodging_*` |
| Zonas 01–11, iglesias, líder de iglesia, jefe zonal | `congress_churches` y flags de la ficha |
| Lotes de importación y auditoría | `congress_import_batches`, `congress_audit` |
| Comprobante, recepción, caja, resumen | pantallas actuales del panel |

La inscripción simple de la agenda de ECCLESIA (`InscripcionEvento`: una persona y un `asistio`) no recibe estas fichas. Copiarlas ahí perdería zona, iglesia, cargo, noches y llegada por día.

## El enlace

Un documento nuevo en `ecclesia_eventos`, con el id del congreso:

```ts
{
  id: "ipn-congreso-varones-2026",
  nombre: "3.° Congreso Nacional de Varones",
  inicio: "2026-11-21T08:00",
  termino: "2026-11-22T18:00",
  lugar: "Iglesia Pentecostal Nazareth – IPN Quilicura, Carampangue 1232, Quilicura",
  ambitoKind: "departamento",
  ambitoId: "departamento-nacional-de-varones",
  operacion: { tipo: "congreso", eventId: "ipn-congreso-varones-2026" }
}
```

`operacion.eventId` es el `_id` de `congress_events` y el `eventId` de las fichas. Abrir la operación del evento abre `/admin/portal/congreso-varones`. La agenda muestra nombre, inicio, término, lugar y departamento. El programa de un culto y la inscripción de la agenda no se usan para este evento.

Un culto sigue siendo un `EventoInstitucional` de un día, con ámbito organización, unidad territorial o congregación, y sin `operacion`.

## Hueco actual

- `AMBITOS_EVENTO` en `ECCLESIA/src/ecclesia/evento.ts` es `organizacion`, `unidad-territorial` o `congregacion`. Un departamento no puede ser ámbito de un evento.
- `DepartamentoInstitucional.ambitoKind` en `ECCLESIA/src/ecclesia/departamento.ts` es zona, congregación o célula. Un departamento nacional de la denominación no cabe.
- `EventoInstitucional.fecha` es un día, sin hora. Este congreso tiene inicio y término.
- Los escritores del congreso fijan `CONGRESS_EVENT_ID` aunque `eventFilter` ya acepte otro id (`src/lib/congress/repository.ts`). Por eso este plan no crea un segundo congreso.

---

### Task 1: Departamento nacional de la denominación

**Files:**

- Modify: `ECCLESIA/src/ecclesia/departamento.ts`
- Modify: `ECCLESIA/src/ecclesia/servicios/departamento.ts`
- Test: `ECCLESIA/tests/departamento.test.ts` (crear si no existe el caso; si el archivo de pruebas del departamento tiene otro nombre, añadir el caso ahí)

**Interfaces:**

- Consumes: la denominación ya guardada de la IPN Chile.
- Produces: `DepartamentoInstitucional.ambitoKind` incluye `"organizacion"`. Un departamento con `ambitoKind: "organizacion"` y `ambitoId` igual al id de la denominación es el Departamento Nacional de Varones. Su `id` de enlace es `departamento-nacional-de-varones`.

- [ ] **Step 1: Write the failing test**

El caso guarda un departamento de clase `departamento`, nombre `Departamento Nacional de Varones`, ámbito `organizacion` y el id de la denominación. El mismo nombre en una congregación sigue siendo otro departamento. Un ámbito que no existe se rechaza, como hoy.

- [ ] **Step 2: Run the test and confirm it fails**

El tipo `ambitoKind` todavía no acepta `organizacion`.

- [ ] **Step 3: Accept `organizacion` as the department's scope**

Ampliar el tipo y la validación que ya exige que el ámbito exista. No cambiar la regla de las zonas, congregaciones y células.

- [ ] **Step 4: Run the test and confirm it passes**

- [ ] **Step 5: Commit** only this task, in the repositorio ECCLESIA, cuando haya autorización de commit.

### Task 2: El evento puede ser de ese departamento y puede durar más de un día

**Files:**

- Modify: `ECCLESIA/src/ecclesia/evento.ts`
- Modify: `ECCLESIA/src/ecclesia/servicios/evento.ts`
- Modify: `ECCLESIA/src/app/nuevo-evento.tsx`
- Modify: `ECCLESIA/src/app/panel.tsx` (ficha y agenda)
- Test: `ECCLESIA/tests/evento.test.ts`

**Interfaces:**

- Consumes: el departamento de la Task 1.
- Produces: `AmbitoEvento` incluye `"departamento"`. El evento de un culto conserva `fecha` de un día. El evento con operación guarda `inicio` y `termino` como fecha y hora local `YYYY-MM-DDTHH:mm`. `operacion` es `{ tipo: "congreso"; eventId: string } | null`.

- [ ] **Step 1: Write the failing test**

Un evento con ámbito `departamento:departamento-nacional-de-varones`, inicio `2026-11-21T08:00`, término `2026-11-22T18:00` y `operacion.eventId` `ipn-congreso-varones-2026` se guarda. Un término anterior al inicio se rechaza. Un culto de una congregación, con una sola fecha y sin `operacion`, se guarda como hoy (`tests/evento.test.ts` y `tests/inicio.test.ts` siguen verdes).

- [ ] **Step 2: Run the test and confirm it fails**

- [ ] **Step 3: Extend the event only where the congress needs it**

El diálogo de nuevo evento, cuando el ámbito elegido es un departamento, pide inicio y término. Cuando el ámbito es congregación, zona o denominación, pide la fecha de un día, como ahora. La lista de la agenda muestra el rango cuando hay inicio y término.

- [ ] **Step 4: Run `tests/evento.test.ts` and `tests/inicio.test.ts`**

- [ ] **Step 5: Commit** only this task, in ECCLESIA, cuando haya autorización de commit.

### Task 3: Enlazar el congreso que ya existe, sin reescribirlo

**Files:**

- Create: `portal-sem/src/core/congress/event-link.ts`
- Test: `portal-sem/tests` junto a las pruebas del congreso que ya cubren `CONGRESS_EVENT_ID`
- Read only: `portal-sem/src/core/migrations/032-congress-varones-ops.ts`
- Read only: `portal-sem/src/lib/experience/forms/congress-varones-calendar.ts`

**Interfaces:**

- Consumes: `CONGRESS_EVENT_ID`, `CONGRESS_VARONES_EVENT`, `IPN_CHILE_VARONES.unitId`.
- Produces: `enlaceDelCongresoVarones2026()` con el objeto de la sección «El enlace». No escribe en Mongo.

- [ ] **Step 1: Write the failing test**

La función devuelve `id` y `operacion.eventId` iguales a `ipn-congreso-varones-2026`, `ambitoId` igual a `departamento-nacional-de-varones`, inicio `2026-11-21T08:00` y término `2026-11-22T18:00`. El lugar contiene `Carampangue 1232`.

- [ ] **Step 2: Run the test and confirm it fails**

- [ ] **Step 3: Implement the function as a pure projection**

Los valores salen de las constantes que ya existen. No abre una migración nueva y no hace `update` de `congress_events` ni de las fichas.

- [ ] **Step 4: Run the congress test suite that already covers reception, payments, lodging and import**

Esperado: los mismos resultados que antes de este plan. Si alguna prueba cambia de conteo, de folio o de `eventId`, el enlace está mal y se revierte.

- [ ] **Step 5: Commit** only this task, in portal-sem, cuando haya autorización de commit.

### Task 4: La agenda muestra el congreso y abre el panel actual

**Files:**

- Modify: `ECCLESIA/src/ecclesia/servicios/evento.ts` (`EventoVisible`)
- Modify: `ECCLESIA/src/app/panel.tsx` (fila de la agenda y ficha)
- Test: `ECCLESIA/tests/inicio.test.ts` o `ECCLESIA/tests/evento.test.ts`

**Interfaces:**

- Consumes: `enlaceDelCongresoVarones2026()` y `operacion` de la Task 2.
- Produces: en la ficha de un evento con `operacion.tipo === "congreso"`, un enlace a `/admin/portal/congreso-varones`. Esa ficha no muestra el formulario de inscripción de la agenda ni el alta de momentos del programa.

- [ ] **Step 1: Write the failing test**

La ficha del id `ipn-congreso-varones-2026` incluye el href del panel y no incluye `evento-inscribir` ni `programa-agregar`. La ficha de un culto de ensayo sí incluye el programa, como en `tests/inicio.test.ts`.

- [ ] **Step 2: Run the test and confirm it fails**

- [ ] **Step 3: Branch the ficha on `operacion`**

El culto mantiene programa, inscripción y asistencia. El congreso muestra identidad y el enlace al panel. El panel no se reimplementa.

- [ ] **Step 4: Run the event and home tests**

- [ ] **Step 5: Commit** only this task, in ECCLESIA, cuando haya autorización de commit.

## Fuera de este plan

Crear desde «Nuevo evento» el próximo congreso del mismo departamento. Eso obliga a dejar de fijar `CONGRESS_EVENT_ID` en cada escritor (`src/lib/congress/repository.ts`, `lodging.ts`, `churches.ts`, `sync-form.ts`, `import-commit-write.ts`, `claim-registration.ts` y las rutas que importan la constante). Se hace en un plan aparte, con el congreso 2026 todavía resuelto por la constante, para no mezclar sus fichas con las del congreso nuevo.

## Self-review

- Conservar fichas, pagos, alojamiento, zonas, formulario, panel, aporte, noches y calendario: Task 3 no escribe esas colecciones; Task 4 abre el panel actual.
- El ámbito es el Departamento Nacional de Varones de la IPN Chile: Task 1 y Task 2.
- El culto de un día sigue creándose como ahora: prueba de la Task 2 y de la Task 4.
- No queda un segundo `eventId` para el congreso 2026: el enlace repite `ipn-congreso-varones-2026`.
