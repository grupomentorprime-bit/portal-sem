import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";
import {
  decideNelzuriPermission,
  decideNelzuriSpaceSwitch,
  decideUnmarkedSession,
  planCentralSession,
  type NelzuriAuthority,
} from "../../src/lib/identity/nelzuri-authority";

function authority(overrides: Partial<NelzuriAuthority> = {}): NelzuriAuthority {
  return {
    user: {
      id: "user-nelzuri",
      email: "syn@example.com",
      displayName: "Syn Member",
      status: "active",
    },
    memberships: [
      {
        id: "mem-a",
        tenantId: "syn-a",
        tenantName: "Espacio A",
        status: "active",
        roleIds: ["role-admin"],
        roleCodes: ["institution_admin"],
        roleNames: ["Admin del Espacio"],
        authorizedApps: ["growth-os"],
        permissionIds: ["growth.home", "congress.view"],
        contractedApps: ["growth-os"],
        joinedAt: "2026-11-01T00:00:00.000Z",
      },
    ],
    ...overrides,
  };
}

function read(path: string): string {
  return readFileSync(resolve(path), "utf8");
}

describe("corte C — sesión sin authority", () => {
  it("si NELZURI no responde, hay que volver a entrar y no quedan los permisos locales", () => {
    const decision = decideUnmarkedSession({
      userId: "user-nelzuri",
      sessionTenantId: "syn-a",
      authority: null,
    });
    assert.equal(decision.action, "reauthenticate");
    if (decision.action === "reauthenticate") assert.equal(decision.reason, "unverified");
  });

  it("una cuenta suspendida no conserva la sesión", () => {
    const decision = decideUnmarkedSession({
      userId: "user-nelzuri",
      sessionTenantId: "syn-a",
      authority: authority({
        user: { ...authority().user, status: "suspended" },
      }),
    });
    assert.equal(decision.action, "reauthenticate");
    if (decision.action === "reauthenticate") assert.equal(decision.reason, "inactive");
  });

  it("una membresía revocada no deja el permiso del Espacio anterior", () => {
    const decision = decideUnmarkedSession({
      userId: "user-nelzuri",
      sessionTenantId: "syn-a",
      authority: authority({ memberships: [] }),
    });
    assert.equal(decision.action, "authorize");
    if (decision.action !== "authorize") return;
    assert.equal(decision.view.membership, null);
    assert.deepEqual(decision.view.permissions, []);
    const gate = decideNelzuriPermission({
      permission: "growth.home",
      membership: null,
    });
    assert.equal(gate.ok, false);
  });

  it("una aplicación fuera del plan no abre Growth OS", () => {
    const gate = decideNelzuriPermission({
      permission: "growth.home",
      membership: {
        permissionIds: ["growth.home"],
        authorizedApps: ["growth-os"],
        contractedApps: [],
      },
    });
    assert.deepEqual(gate, { ok: false, reason: "no_key" });
  });

  it("el Espacio B no hereda el permiso del Espacio A", () => {
    const decision = decideUnmarkedSession({
      userId: "user-nelzuri",
      sessionTenantId: "syn-b",
      authority: authority(),
    });
    assert.equal(decision.action, "authorize");
    if (decision.action !== "authorize") return;
    assert.equal(decision.view.tenantId, "syn-a");
    assert.equal(decision.view.recovered, true);
    assert.deepEqual(
      decideNelzuriSpaceSwitch({
        requestedTenantId: "syn-b",
        memberships: authority().memberships,
      }),
      { ok: false, reason: "no_membership" }
    );
  });

  it("quien sigue autorizado entra con los permisos actuales, no con la copia", () => {
    const decision = decideUnmarkedSession({
      userId: "user-nelzuri",
      sessionTenantId: "syn-a",
      authority: authority(),
    });
    assert.equal(decision.action, "authorize");
    if (decision.action !== "authorize") return;
    assert.deepEqual(decision.view.permissions, ["growth.home", "congress.view"]);
    const plan = planCentralSession({
      authority: authority(),
      preferredTenantId: "syn-a",
    });
    assert.deepEqual(plan, {
      ok: true,
      userId: "user-nelzuri",
      tenantId: "syn-a",
      authority: "nelzuri",
    });
  });

  it("login, invitación y congreso ya no escriben la autoridad local", () => {
    const keycloak = read("src/app/api/identity/auth/keycloak/session/route.ts");
    const callback = read("src/app/api/identity/auth/keycloak/callback/route.ts");
    const accept = read("src/app/api/identity/invitations/[token]/accept/route.ts");
    const congress = read("src/app/admin/portal/congreso-varones/page.tsx");
    const sessions = read("src/lib/identity/sessions.ts");
    for (const src of [keycloak, callback]) {
      assert.match(src, /openCentralSession/);
      assert.doesNotMatch(src, /finishKeycloakLogin|createUser|ensureTenantRoles/);
    }
    assert.match(accept, /grantInvitationAccess/);
    assert.doesNotMatch(accept, /createUser|registerWithEmail|ensureTenantRoles/);
    assert.match(congress, /session\.permissions/);
    assert.doesNotMatch(congress, /ensureTenantRoles|resolvePermissionsForMembership/);
    assert.match(sessions, /decideUnmarkedSession/);
    assert.doesNotMatch(sessions, /identity_users/);
    assert.match(sessions, /unitAccess/);
    assert.doesNotMatch(sessions, /findMembership|identity_memberships/);
    assert.doesNotMatch(sessions, /permissionOverrides/);
  });
});
