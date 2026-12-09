import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CONGRESS_EVENT_ID } from "../../src/core/congress/constants";
import { enlaceDelCongresoVarones2026 } from "../../src/core/congress/event-link";
import { IPN_CHILE_VARONES } from "../../src/core/units/ipn-chile";
import { QUILICURA_NAZARETH_VENUE } from "../../src/lib/experience/forms/quilicura-nazareth-venue";

describe("enlace del congreso de varones", () => {
  it("repite el id que ya usan las fichas y no describe otra operación", () => {
    const enlace = enlaceDelCongresoVarones2026();
    assert.equal(enlace.id, "ipn-congreso-varones-2026");
    assert.equal(enlace.id, CONGRESS_EVENT_ID);
    assert.equal(enlace.operacion.eventId, CONGRESS_EVENT_ID);
    assert.equal(enlace.operacion.tipo, "congreso");
    assert.equal(enlace.ambitoKind, "departamento");
    assert.equal(enlace.ambitoId, "departamento-nacional-de-varones");
    assert.equal(enlace.ambitoId, IPN_CHILE_VARONES.unitId);
    assert.equal(enlace.nombre, "3.° Congreso Nacional de Varones");
    assert.equal(enlace.inicio, "2026-11-21T08:00");
    assert.equal(enlace.termino, "2026-11-22T18:00");
    assert.equal(enlace.lugar, `${QUILICURA_NAZARETH_VENUE.name}, ${QUILICURA_NAZARETH_VENUE.address}`);
    assert.match(enlace.lugar, /Carampangue 1232/);
  });
});
