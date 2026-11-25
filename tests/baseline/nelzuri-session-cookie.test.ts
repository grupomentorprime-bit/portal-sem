import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";
import {
  openSessionCookie,
  sealSessionId,
  unsignedSessionCookieMode,
} from "../../src/lib/identity/session-cookie";

const SECRET = "synthetic-session-secret-corte-c";

function read(path: string): string {
  return readFileSync(resolve(path), "utf8");
}

describe("corte C — cookie ah_session", () => {
  it("la firma abre el mismo _id y no crea otra sesión", () => {
    const id = "sess-1730000000000-ab12cd34";
    const sealed = sealSessionId(id, SECRET);
    assert.notEqual(sealed, id);
    assert.equal(openSessionCookie(sealed, SECRET, "reject"), id);
    assert.equal(openSessionCookie(sealed, SECRET, "allow"), id);
  });

  it("rechaza una firma manipulada aunque la ventana siga abierta", () => {
    const sealed = sealSessionId("sess-1730000000000-ab12cd34", SECRET);
    const tampered = `${sealed.slice(0, -1)}${sealed.endsWith("a") ? "b" : "a"}`;
    assert.equal(openSessionCookie(tampered, SECRET, "allow"), null);
    assert.equal(openSessionCookie(tampered, SECRET, "reject"), null);
    assert.equal(openSessionCookie("v1.sess-1.firma-falsa", SECRET, "reject"), null);
  });

  it("al cerrar la transición rechaza el _id pelado y, mientras está abierta, lo conserva", () => {
    const id = "sess-1730000000000-ab12cd34";
    assert.equal(unsignedSessionCookieMode(undefined), "reject");
    assert.equal(unsignedSessionCookieMode("allow"), "allow");
    assert.equal(openSessionCookie(id, SECRET, "reject"), null);
    assert.equal(openSessionCookie(id, SECRET, "allow"), id);
  });

  it("la caducidad sigue en el documento, no en un id nuevo", () => {
    const sessions = read("src/lib/identity/sessions.ts");
    const lookup = sessions.slice(sessions.indexOf("export async function getSessionById"));
    assert.match(lookup, /expiresAt: \{ \$gt: new Date\(\)\.toISOString\(\) \}/);
    assert.doesNotMatch(sessions, /identity_users|drop\(|deleteMany\(\{ \}\)/);
  });
});
