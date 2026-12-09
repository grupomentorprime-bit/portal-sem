/**
 * El alcance de unidad y los permisos institucionales salen de NELZURI.
 * La membresía duplicada no autoriza.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { isCongressVaronesPlace } from "../../src/core/congress/place";
import { deliveredCatalogCovers } from "../../src/core/units/delivered-catalog";
import { IPN_CHILE_VARONES } from "../../src/core/units/ipn-chile";
import {
  materializeNelzuriSession,
  parseNelzuriAuthority,
  planInstitutionalSession,
  type NelzuriAuthority,
} from "../../src/lib/identity/nelzuri-authority";

const VARONES = IPN_CHILE_VARONES.unitId;

function authority(): NelzuriAuthority {
  return {
    user: {
      id: "user-nelzuri",
      email: "syn@example.com",
      displayName: "Syn Member",
      status: "active",
    },
    memberships: [],
    institutionalMemberships: [
      {
        id: "mem-sem",
        tenantId: "seminario-ipn",
        tenantName: "Seminario",
        status: "active",
        roleIds: ["role-affairs"],
        roleCodes: ["student_affairs"],
        roleNames: ["Asuntos Estudiantiles"],
        authorizedApps: null,
        permissionIds: ["student-affairs.read", "cms.pages.read"],
        contractedApps: [],
        joinedAt: "2026-11-01T00:00:00.000Z",
        studentAffairsScope: { formIds: ["form-a"], generationCodes: ["2026"] },
      },
      {
        id: "mem-varones",
        tenantId: "ipn-chile",
        tenantName: "IPN Chile",
        status: "active",
        roleIds: ["role-congress"],
        roleCodes: ["congress_operator"],
        roleNames: ["Congreso"],
        authorizedApps: null,
        permissionIds: ["congress.view"],
        contractedApps: [],
        joinedAt: "2026-11-01T00:00:00.000Z",
        unitAccess: { mode: "units", unitIds: [VARONES] },
      },
    ],
    units: [
      {
        id: "ipn-chile:departamento-nacional-de-varones",
        tenantId: "ipn-chile",
        unitId: VARONES,
        name: "Departamento Nacional de Varones",
        kind: "department",
        status: "active",
        enabledAppIds: ["sitio-web"],
      },
      {
        id: "ipn-chile:jumix",
        tenantId: "ipn-chile",
        unitId: "jumix",
        name: "JUMIX",
        kind: "department",
        status: "active",
        enabledAppIds: ["institucion"],
      },
      {
        id: "seminario-ipn:otra",
        tenantId: "adl",
        unitId: "otra",
        name: "Otra",
        kind: "unit",
        status: "active",
        enabledAppIds: [],
      },
    ],
  };
}

describe("alcance recibido desde NELZURI", () => {
  it("conserva unidad, asuntos estudiantiles y el catálogo del Espacio autorizado", () => {
    const parsed = parseNelzuriAuthority({ ok: true, ...authority() });
    const sem = materializeNelzuriSession({
      userId: "user-nelzuri",
      sessionTenantId: "seminario-ipn",
      authority: parsed,
    });
    const ipn = materializeNelzuriSession({
      userId: "user-nelzuri",
      sessionTenantId: "ipn-chile",
      authority: parsed,
    });

    assert.equal(sem.ok, true);
    assert.equal(ipn.ok, true);
    if (!sem.ok || !ipn.ok) return;
    assert.deepEqual(sem.membership?.studentAffairsScope, {
      formIds: ["form-a"],
      generationCodes: ["2026"],
    });
    assert.deepEqual(sem.permissions, ["student-affairs.read", "cms.pages.read"]);
    assert.deepEqual(ipn.membership?.unitAccess, { mode: "units", unitIds: [VARONES] });
    assert.deepEqual(
      ipn.units.map((unit) => unit.unitId),
      [VARONES, "jumix"]
    );
    assert.equal(ipn.units.some((unit) => unit.tenantId === "adl"), false);
    assert.equal(
      isCongressVaronesPlace({
        tenantId: ipn.tenantId,
        unitIds: ipn.membership?.unitAccess?.mode === "units" ? ipn.membership.unitAccess.unitIds : null,
      }),
      true
    );
  });

  it("una unidad distinta no abre Congreso y un alcance inválido anula la respuesta", () => {
    const limited = authority();
    limited.institutionalMemberships![1] = {
      ...limited.institutionalMemberships![1]!,
      unitAccess: { mode: "units", unitIds: ["jumix"] },
    };
    const view = materializeNelzuriSession({
      userId: "user-nelzuri",
      sessionTenantId: "ipn-chile",
      authority: limited,
    });
    assert.equal(view.ok, true);
    if (!view.ok) return;
    assert.equal(
      isCongressVaronesPlace({
        tenantId: "ipn-chile",
        unitIds: view.membership?.unitAccess?.mode === "units" ? view.membership.unitAccess.unitIds : null,
      }),
      false
    );

    const admission = planInstitutionalSession({
      exchangeOk: true,
      appId: "admision",
      userId: "user-nelzuri",
      tenantId: "seminario-ipn",
      authority: limited,
    });
    const congress = planInstitutionalSession({
      exchangeOk: true,
      appId: "congreso",
      userId: "user-nelzuri",
      tenantId: "ipn-chile",
      authority: limited,
    });
    assert.equal(admission.ok, true);
    assert.equal(congress.ok, true);

    assert.equal(
      parseNelzuriAuthority({
        ok: true,
        ...authority(),
        institutionalMemberships: [
          {
            ...authority().institutionalMemberships![1],
            unitAccess: { mode: "units" },
          },
        ],
      }),
      null
    );
  });

  it("el catálogo entregado evita la lectura local y la sesión no consulta membresías", () => {
    const delivered = [
      {
        tenantId: "ipn-chile",
        unitId: VARONES,
        status: "active" as const,
        enabledAppIds: ["sitio-web"],
      },
    ];
    assert.equal(deliveredCatalogCovers(delivered, "ipn-chile", [VARONES]), true);
    assert.equal(deliveredCatalogCovers(delivered, "ipn-chile", ["jumix"]), false);
    assert.equal(deliveredCatalogCovers(delivered, "seminario-ipn", [VARONES]), false);

    const sessions = readFileSync("src/lib/identity/sessions.ts", "utf8");
    assert.doesNotMatch(sessions, /findMembership|identity_memberships/);
  });
});
