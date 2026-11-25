import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";

function read(path: string): string {
  return readFileSync(resolve(path), "utf8");
}

describe("corte B — Growth OS no escribe identidad", () => {
  it("la emisión y el canje preguntan a NELZURI", () => {
    const launch = read("src/app/api/connect/launch/route.ts");
    const callback = read("src/app/api/connect/callback/route.ts");
    assert.match(launch, /writeNelzuriIdentity/);
    assert.match(launch, /transactionHash/);
    assert.match(launch, /contractedApps/);
    assert.doesNotMatch(launch, /readConnectAccess|mongoLaunchCodeStore|resolveContractedApps/);
    assert.match(callback, /\/api\/connect\/exchange/);
    assert.doesNotMatch(callback, /mongoLaunchCodeStore|readConnectAccess/);
    assert.match(callback, /audience: "cumple"/);
    assert.match(callback, /productSessionCookieOptions/);
  });

  it("Espacios, cuentas, membresías, permisos y plan salen por el contrato", () => {
    const files = [
      "src/app/api/platform/spaces/route.ts",
      "src/app/api/platform/spaces/[tenantId]/access/route.ts",
      "src/app/api/platform/spaces/[tenantId]/apps/route.ts",
      "src/app/api/platform/users/route.ts",
      "src/app/api/platform/users/status/route.ts",
      "src/app/api/platform/users/remove/route.ts",
      "src/app/api/identity/register/route.ts",
      "src/app/api/identity/members/[membershipId]/route.ts",
      "src/app/api/identity/members/[membershipId]/apps/route.ts",
      "src/app/api/identity/roles/[roleId]/permissions/route.ts",
    ];
    for (const file of files) {
      const src = read(file);
      assert.match(src, /writeNelzuriIdentity/, file);
    }
    assert.doesNotMatch(read("src/app/api/platform/spaces/route.ts"), /createPlatformSpace/);
    assert.doesNotMatch(read("src/app/api/platform/spaces/[tenantId]/apps/route.ts"), /writeSpaceContract/);
    assert.doesNotMatch(read("src/app/api/identity/register/route.ts"), /registerWithEmail|identity_users/);
  });

  it("la sesión del corte A sigue igual, con y sin authority", () => {
    const sessions = read("src/lib/identity/sessions.ts");
    assert.match(sessions, /export const loadSessionContext/);
    assert.match(sessions, /readsLocalIdentity/);
    assert.match(sessions, /readNelzuriAuthority/);
    assert.match(sessions, /authority === "nelzuri"/);
    const cookie = sessions.slice(sessions.indexOf("export async function setSessionCookie"));
    assert.match(cookie, /sealSessionId/);
    assert.match(sessions, /openSessionCookie/);
  });
});
