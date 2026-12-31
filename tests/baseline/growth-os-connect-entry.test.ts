import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import {
  growthOsConnectLanding,
  isGrowthOsReceiverOrigin,
  nelzuriConnectIssuer,
  parseGrowthOsConnectExchange,
} from "../../src/lib/connect/policy";
import { resolvePostAuthDestination } from "../../src/core/identity/platform/landing";
import { PLATFORM_DISPLAY_NAME } from "../../src/core/branding/display";

describe("Growth OS recibe Connect desde NELZURI", () => {
  it("acepta el escritorio local y rechaza el propio origen de Growth OS", () => {
    assert.equal(isGrowthOsReceiverOrigin("http://localhost:3000"), true);
    assert.equal(isGrowthOsReceiverOrigin("http://127.0.0.1:3000"), true);
    assert.equal(isGrowthOsReceiverOrigin("http://cumple.localhost:3000"), false);
    assert.equal(
      nelzuriConnectIssuer({
        originHeader: "http://localhost:3001",
        destinationOrigin: "http://localhost:3000",
        configuredDesk: null,
        nodeEnv: "development",
      }),
      "http://localhost:3001"
    );
    assert.equal(
      nelzuriConnectIssuer({
        originHeader: "http://localhost:3000",
        destinationOrigin: "http://localhost:3000",
        configuredDesk: null,
        nodeEnv: "development",
      }),
      null
    );
  });

  it("abre el panel del módulo o /admin, nunca el login", () => {
    assert.equal(growthOsConnectLanding("growth-os"), "/admin");
    assert.equal(growthOsConnectLanding("admision"), "/admin/portal/admission");
    assert.equal(growthOsConnectLanding("asuntos-estudiantiles"), "/admin/portal/asuntos-estudiantiles");
    assert.equal(growthOsConnectLanding("congreso"), "/admin/portal/congreso-varones");
    assert.equal(growthOsConnectLanding("cumple"), null);
  });

  it("el callback canjea en NELZURI y no deja una ruta relativa", () => {
    const callback = readFileSync(resolve("src/app/api/connect/callback/route.ts"), "utf8");
    assert.match(callback, /\/api\/connect\/exchange/);
    assert.match(callback, /growthOsConnectLanding/);
    assert.match(callback, /nelzuriConnectIssuer/);
    assert.doesNotMatch(callback, /NextResponse\.redirect\(\s*escritorioReturnHref/);
    assert.match(callback, /ensureGrowthOsConnectIdentity/);
  });

  it("acepta localhost y 127.0.0.1 como el mismo escritorio local", () => {
    assert.equal(
      nelzuriConnectIssuer({
        originHeader: "http://127.0.0.1:3001",
        destinationOrigin: "http://localhost:3000",
        configuredDesk: "http://localhost:3001",
        nodeEnv: "development",
      }),
      "http://127.0.0.1:3001"
    );
  });

  it("lee usuario, empresa y correo del canje", () => {
    assert.deepEqual(
      parseGrowthOsConnectExchange({
        ok: true,
        appId: "growth-os",
        userId: "user-1",
        tenantId: "seminario-ipn",
        email: "ana@example.cl",
        displayName: "Ana",
        tenantName: "Seminario",
      }),
      {
        appId: "growth-os",
        userId: "user-1",
        tenantId: "seminario-ipn",
        email: "ana@example.cl",
        displayName: "Ana",
        tenantName: "Seminario",
      }
    );
    assert.equal(parseGrowthOsConnectExchange({ ok: true, userId: "user-1" }), null);
  });

  it("el login de Growth OS entra a /admin y /escritorio sale a NELZURI", () => {
    assert.equal(
      resolvePostAuthDestination({
        hasSpace: true,
        isPlatformOperator: false,
        next: null,
      }),
      "/admin"
    );
    const desk = readFileSync(resolve("src/app/escritorio/page.tsx"), "utf8");
    assert.match(desk, /nelzuriEscritorioHref/);
    assert.doesNotMatch(desk, /MentorDesktop/);
    assert.equal(PLATFORM_DISPLAY_NAME, "Growth OS");
  });
});
