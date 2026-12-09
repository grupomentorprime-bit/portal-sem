/**
 * El portal solo acepta el canje del módulo si la persona, el Espacio y la puerta coinciden.
 * No abre Growth OS ni cruza Seminario con Congreso.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  institutionalModulePath,
  materializeNelzuriSession,
  planGrowthOsSession,
  planInstitutionalSession,
  type NelzuriAuthority,
} from "../../src/lib/identity/nelzuri-authority";

function authority(input: {
  tenantId: string;
  permissions: string[];
  status?: "active" | "suspended";
}): NelzuriAuthority {
  return {
    user: {
      id: "user-nelzuri",
      email: "syn@example.com",
      displayName: "Syn Member",
      status: input.status ?? "active",
    },
    memberships: [
      {
        id: "mem-a",
        tenantId: input.tenantId,
        tenantName: "Espacio",
        status: "active",
        roleIds: ["role-a"],
        roleCodes: ["institution_admin"],
        roleNames: ["Admin"],
        authorizedApps: null,
        permissionIds: input.permissions,
        contractedApps: [],
        joinedAt: "2026-11-01T00:00:00.000Z",
      },
    ],
  };
}

describe("entrada de módulos institucionales", () => {
  it("deja cada módulo en su ruta y en su Espacio", () => {
    assert.equal(institutionalModulePath("admision"), "/admin/portal/admission");
    assert.equal(
      institutionalModulePath("asuntos-estudiantiles"),
      "/admin/portal/asuntos-estudiantiles"
    );
    assert.equal(institutionalModulePath("congreso"), "/admin/portal/congreso-varones");
    assert.equal(institutionalModulePath("growth-os"), null);

    const admission = planInstitutionalSession({
      exchangeOk: true,
      appId: "admision",
      userId: "user-nelzuri",
      tenantId: "seminario-ipn",
      authority: authority({ tenantId: "seminario-ipn", permissions: ["cms.pages.read"] }),
    });
    const affairs = planInstitutionalSession({
      exchangeOk: true,
      appId: "asuntos-estudiantiles",
      userId: "user-nelzuri",
      tenantId: "seminario-ipn",
      authority: authority({
        tenantId: "seminario-ipn",
        permissions: ["student-affairs.read"],
      }),
    });
    const congress = planInstitutionalSession({
      exchangeOk: true,
      appId: "congreso",
      userId: "user-nelzuri",
      tenantId: "ipn-chile",
      authority: authority({ tenantId: "ipn-chile", permissions: ["congress.view"] }),
    });

    assert.equal(admission.ok, true);
    assert.equal(affairs.ok, true);
    assert.equal(congress.ok, true);
  });

  it("confirma el Espacio institucional sin abrirlo como Growth OS", () => {
    const source = authority({ tenantId: "seminario-ipn", permissions: ["cms.pages.read"] });
    const separated: NelzuriAuthority = {
      ...source,
      memberships: [],
      institutionalMemberships: source.memberships,
    };
    const plan = planInstitutionalSession({
      exchangeOk: true,
      appId: "admision",
      userId: "user-nelzuri",
      tenantId: "seminario-ipn",
      authority: separated,
    });
    const here = materializeNelzuriSession({
      userId: "user-nelzuri",
      sessionTenantId: "seminario-ipn",
      authority: separated,
    });
    const elsewhere = materializeNelzuriSession({
      userId: "user-nelzuri",
      sessionTenantId: "mentor-prime-capacitacion",
      authority: separated,
    });
    const growth = planGrowthOsSession({
      exchangeOk: true,
      appId: "growth-os",
      userId: "user-nelzuri",
      tenantId: "seminario-ipn",
      authority: separated,
    });

    assert.equal(plan.ok, true);
    assert.equal(here.ok && here.permissions.includes("cms.pages.read"), true);
    assert.deepEqual(elsewhere.ok ? elsewhere.spaces : [], []);
    assert.deepEqual(growth, { ok: false, reason: "no_membership" });
  });

  it("niega el Espacio cruzado, la puerta ausente y un canje que no es del módulo", () => {
    const crossed = planInstitutionalSession({
      exchangeOk: true,
      appId: "congreso",
      userId: "user-nelzuri",
      tenantId: "seminario-ipn",
      authority: authority({ tenantId: "seminario-ipn", permissions: ["congress.view"] }),
    });
    const otherWay = planInstitutionalSession({
      exchangeOk: true,
      appId: "admision",
      userId: "user-nelzuri",
      tenantId: "ipn-chile",
      authority: authority({ tenantId: "ipn-chile", permissions: ["cms.pages.read"] }),
    });
    const closed = planInstitutionalSession({
      exchangeOk: true,
      appId: "admision",
      userId: "user-nelzuri",
      tenantId: "seminario-ipn",
      authority: authority({ tenantId: "seminario-ipn", permissions: ["growth.home"] }),
    });
    const growth = planGrowthOsSession({
      exchangeOk: true,
      appId: "admision",
      userId: "user-nelzuri",
      tenantId: "seminario-ipn",
      authority: authority({ tenantId: "seminario-ipn", permissions: ["cms.pages.read"] }),
    });

    assert.deepEqual(crossed, { ok: false, reason: "exchange" });
    assert.deepEqual(otherWay, { ok: false, reason: "exchange" });
    assert.deepEqual(closed, { ok: false, reason: "exchange" });
    assert.deepEqual(growth, { ok: false, reason: "exchange" });
  });

  it("niega a quien NELZURI no confirma", () => {
    const suspended = planInstitutionalSession({
      exchangeOk: true,
      appId: "admision",
      userId: "user-nelzuri",
      tenantId: "seminario-ipn",
      authority: authority({
        tenantId: "seminario-ipn",
        permissions: ["cms.pages.read"],
        status: "suspended",
      }),
    });
    const unknown = planInstitutionalSession({
      exchangeOk: true,
      appId: "admision",
      userId: "user-nelzuri",
      tenantId: "seminario-ipn",
      authority: null,
    });
    const outsider = planInstitutionalSession({
      exchangeOk: true,
      appId: "admision",
      userId: "user-nelzuri",
      tenantId: "seminario-ipn",
      authority: authority({ tenantId: "otro-espacio", permissions: ["cms.pages.read"] }),
    });

    assert.deepEqual(suspended, { ok: false, reason: "inactive" });
    assert.deepEqual(unknown, { ok: false, reason: "unknown_user" });
    assert.deepEqual(outsider, { ok: false, reason: "no_membership" });
  });
});
