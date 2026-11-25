import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  decideNelzuriPermission,
  decideNelzuriSpaceSwitch,
  materializeNelzuriSession,
  parseNelzuriAuthority,
  planGrowthOsSession,
  readsLocalIdentity,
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
        permissionIds: ["growth.home"],
        contractedApps: ["growth-os"],
        joinedAt: "2026-11-01T00:00:00.000Z",
      },
    ],
    ...overrides,
  };
}

describe("canje de Growth OS contra NELZURI", () => {
  it("abre la sesión con la persona que NELZURI devuelve, sin ficha local", () => {
    const plan = planGrowthOsSession({
      exchangeOk: true,
      appId: "growth-os",
      userId: "user-nelzuri",
      tenantId: "syn-a",
      authority: authority(),
    });

    assert.deepEqual(plan, {
      ok: true,
      userId: "user-nelzuri",
      tenantId: "syn-a",
      authority: "nelzuri",
    });
  });

  it("no abre sesión si NELZURI no reconoce a la persona", () => {
    const plan = planGrowthOsSession({
      exchangeOk: true,
      appId: "growth-os",
      userId: "user-nelzuri",
      tenantId: "syn-a",
      authority: null,
    });

    assert.deepEqual(plan, { ok: false, reason: "unknown_user" });
  });

  it("no abre sesión si la persona está suspendida o el canje no es de Growth OS", () => {
    const suspended = planGrowthOsSession({
      exchangeOk: true,
      appId: "growth-os",
      userId: "user-nelzuri",
      tenantId: "syn-a",
      authority: authority({
        user: { ...authority().user, status: "suspended" },
      }),
    });
    const otherApp = planGrowthOsSession({
      exchangeOk: true,
      appId: "cumple",
      userId: "user-nelzuri",
      tenantId: "syn-a",
      authority: authority(),
    });

    assert.deepEqual(suspended, { ok: false, reason: "inactive" });
    assert.deepEqual(otherApp, { ok: false, reason: "exchange" });
  });

  it("no abre sesión en un Espacio sin membresía", () => {
    const plan = planGrowthOsSession({
      exchangeOk: true,
      appId: "growth-os",
      userId: "user-nelzuri",
      tenantId: "syn-b",
      authority: authority(),
    });

    assert.deepEqual(plan, { ok: false, reason: "no_membership" });
  });
});

describe("aislamiento y revocación", () => {
  it("reasigna al Espacio con membresía y niega el cambio al otro", () => {
    const view = materializeNelzuriSession({
      userId: "user-nelzuri",
      sessionTenantId: "syn-b",
      authority: authority(),
    });
    const denied = decideNelzuriSpaceSwitch({
      requestedTenantId: "syn-b",
      memberships: authority().memberships,
    });
    const allowed = decideNelzuriSpaceSwitch({
      requestedTenantId: "syn-a",
      memberships: authority().memberships,
    });

    assert.equal(view.ok, true);
    if (!view.ok) return;
    assert.equal(view.tenantId, "syn-a");
    assert.equal(view.recovered, true);
    assert.equal(view.membership?.tenantId, "syn-a");
    assert.deepEqual(denied, { ok: false, reason: "no_membership" });
    assert.deepEqual(allowed, { ok: true, tenantId: "syn-a" });
  });

  it("deja la sesión sin Espacio cuando NELZURI ya no tiene membresías", () => {
    const view = materializeNelzuriSession({
      userId: "user-nelzuri",
      sessionTenantId: "syn-a",
      authority: authority({ memberships: [] }),
    });

    assert.equal(view.ok, true);
    if (!view.ok) return;
    assert.equal(view.tenantId, "");
    assert.equal(view.membership, null);
    assert.equal(view.recovered, true);
    assert.deepEqual(view.permissions, []);
  });

  it("niega un permiso que NELZURI ya no entrega y la llave que no está en el plan", () => {
    const granted = decideNelzuriPermission({
      permission: "growth.home",
      membership: authority().memberships[0] ?? null,
    });
    const revoked = decideNelzuriPermission({
      permission: "growth.home",
      membership: {
        ...authority().memberships[0]!,
        permissionIds: [],
      },
    });
    const noKey = decideNelzuriPermission({
      permission: "growth.home",
      membership: {
        ...authority().memberships[0]!,
        contractedApps: ["cumple"],
        authorizedApps: ["cumple"],
      },
    });

    assert.deepEqual(granted, { ok: true });
    assert.deepEqual(revoked, { ok: false, reason: "revoked" });
    assert.deepEqual(noKey, { ok: false, reason: "no_key" });
  });
});

describe("transición de sesiones ya emitidas", () => {
  it("una sesión sin marca sigue leyendo la identidad local", () => {
    assert.equal(readsLocalIdentity({}), true);
    assert.equal(readsLocalIdentity({ authority: undefined }), true);
    assert.equal(readsLocalIdentity({ authority: "nelzuri" }), false);
  });

  it("rechaza un cuerpo de NELZURI que no trae la persona", () => {
    assert.equal(parseNelzuriAuthority({ ok: true, memberships: [] }), null);
    assert.equal(parseNelzuriAuthority({ ok: false, reason: "unknown_user" }), null);
  });

  it("acepta el cuerpo de autoridad y conserva la llave ausente como legado", () => {
    const parsed = parseNelzuriAuthority({
      ok: true,
      user: authority().user,
      memberships: [{ ...authority().memberships[0], authorizedApps: null }],
    });

    assert.equal(parsed?.user.id, "user-nelzuri");
    assert.equal(parsed?.memberships[0]?.authorizedApps, null);
    assert.equal(parsed?.memberships[0]?.permissionIds.includes("growth.home"), true);
  });

  it("una sesión antigua sin marca no pasa al modelo central por esta lectura", () => {
    assert.equal(readsLocalIdentity({ authority: null }), true);
    assert.equal(readsLocalIdentity({ authority: "" }), true);
    assert.equal(readsLocalIdentity({ authority: "nelzuri" }), false);
  });
});

describe("autoridad que NELZURI ya cerró", () => {
  it("no toma un rechazo ni permisos escritos al lado de la membresía", () => {
    assert.equal(parseNelzuriAuthority({ ok: false, reason: "inactive" }), null);
    assert.equal(parseNelzuriAuthority({ ok: false, reason: "bad_secret" }), null);

    const parsed = parseNelzuriAuthority({
      ok: true,
      user: { ...authority().user, clientGrant: true },
      permissionIds: ["growth.root"],
      memberships: authority().memberships,
    });

    assert.equal(parsed?.user.platformRoles, undefined);
    assert.equal("clientGrant" in (parsed?.user ?? {}), false);
    assert.deepEqual(parsed?.memberships[0]?.permissionIds, ["growth.home"]);
    assert.equal(JSON.stringify(parsed).includes("growth.root"), false);
  });

  it("anula el cuerpo si una membresía llega revocada o suspendida", () => {
    for (const status of ["archived", "suspended", "revoked", "invited"]) {
      assert.equal(
        parseNelzuriAuthority({
          ok: true,
          user: authority().user,
          memberships: [{ ...authority().memberships[0], status }],
        }),
        null
      );
    }
  });

  it("niega la llave vacía y el plan que no incluye Growth OS", () => {
    const emptyKey = decideNelzuriPermission({
      permission: "growth.home",
      membership: { ...authority().memberships[0]!, authorizedApps: [] },
    });
    const otherApp = decideNelzuriPermission({
      permission: "growth.home",
      membership: {
        ...authority().memberships[0]!,
        contractedApps: ["growth-os", "cumple"],
        authorizedApps: ["cumple"],
      },
    });
    const noPlan = decideNelzuriPermission({
      permission: "growth.home",
      membership: {
        ...authority().memberships[0]!,
        contractedApps: [],
        authorizedApps: ["growth-os"],
      },
    });

    assert.deepEqual(emptyKey, { ok: false, reason: "no_key" });
    assert.deepEqual(otherApp, { ok: false, reason: "no_key" });
    assert.deepEqual(noPlan, { ok: false, reason: "no_key" });
  });

  it("el circuito sintético solo ve el Espacio de la membresía", () => {
    const parsed = parseNelzuriAuthority({
      ok: true,
      user: authority().user,
      memberships: authority().memberships,
    });
    const plan = planGrowthOsSession({
      exchangeOk: true,
      appId: "growth-os",
      userId: "user-nelzuri",
      tenantId: "syn-a",
      authority: parsed,
    });
    const view = materializeNelzuriSession({
      userId: "user-nelzuri",
      sessionTenantId: "syn-otro",
      authority: parsed,
    });
    const allowed = decideNelzuriPermission({
      permission: "growth.home",
      membership: parsed?.memberships[0] ?? null,
    });
    const otherSpace = decideNelzuriSpaceSwitch({
      requestedTenantId: "syn-otro",
      memberships: parsed?.memberships ?? [],
    });

    assert.deepEqual(plan, {
      ok: true,
      userId: "user-nelzuri",
      tenantId: "syn-a",
      authority: "nelzuri",
    });
    assert.equal(view.ok, true);
    if (!view.ok) return;
    assert.deepEqual(view.spaces, [{ tenantId: "syn-a", name: "Espacio A" }]);
    assert.equal(view.tenantId, "syn-a");
    assert.equal(JSON.stringify(view).includes("syn-otro"), false);
    assert.deepEqual(allowed, { ok: true });
    assert.deepEqual(otherSpace, { ok: false, reason: "no_membership" });
  });
});
