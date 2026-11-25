import { NextResponse } from "next/server";
import { isKeycloakOnlyAuth } from "@/core/identity/auth/config";
import {
  fetchKeycloakUserInfo,
  isKeycloakEnabled,
  KeycloakAuthError,
  loginWithKeycloakPassword,
} from "@/core/identity/auth/keycloak";
import { KeycloakAccessError } from "@/lib/identity/keycloak-access";
import { openCentralSession } from "@/lib/identity/central-login";
import { getRequestMeta } from "@/lib/identity/sessions";
import { resolveActiveTenantIdFromRequest } from "@/core/tenant/context";
import { writeAudit } from "@/lib/identity/audit";
import { hasPlatformOperatorCapability } from "@/core/identity/platform/capability";
import { resolvePostAuthDestination } from "@/core/identity/platform/landing";
import { DESK_ENTERED_COOKIE } from "@/lib/desktop/catalog";
import { readCrossingThresholdLine } from "@/lib/identity/threshold-read";
import { publicInternalError } from "@/core/security/public-error";

/**
 * Login embebido de Growth OS: el navegador nunca va a Keycloak.
 * El servidor valida correo/contraseña contra el IdP (ROPC) y emite sesión opaca.
 */
export async function POST(request: Request) {
  if (!isKeycloakOnlyAuth() || !isKeycloakEnabled()) {
    return NextResponse.json(
      { ok: false, error: "El inicio de sesión no está disponible en este momento." },
      { status: 503 }
    );
  }

  try {
    const body = (await request.json()) as {
      email?: string;
      password?: string;
      next?: string;
    };
    const email = body.email?.trim() ?? "";
    const password = body.password ?? "";

    if (!email || !password) {
      return NextResponse.json(
        { ok: false, error: "Email y contraseña son obligatorios." },
        { status: 400 }
      );
    }

    const preferredTenantId = await resolveActiveTenantIdFromRequest();
    const tokens = await loginWithKeycloakPassword({ username: email, password });
    const profile = await fetchKeycloakUserInfo(tokens.accessToken);
    const meta = await getRequestMeta();
    const opened = await openCentralSession({
      email: profile.email ?? email,
      preferredTenantId,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    if (!opened.ok) {
      return NextResponse.json(
        { ok: false, error: "Esta cuenta no tiene acceso. Vuelve a entrar cuando esté autorizada." },
        { status: 403 }
      );
    }

    await writeAudit({
      tenantId: opened.activeTenantId || preferredTenantId || "none",
      userId: opened.userId,
      action: "auth.login.keycloak",
      entity: "session",
      entityId: opened.sessionId,
    });

    const user = {
      _id: opened.userId,
      email: opened.email,
      displayName: opened.displayName,
      status: "active" as const,
      ...(opened.platformRoles ? { platformRoles: opened.platformRoles } : {}),
    };
    const activeTenantId = opened.activeTenantId;
    const isPlatformOperator = hasPlatformOperatorCapability(user);
    const redirectTo = resolvePostAuthDestination({
      hasSpace: Boolean(activeTenantId),
      isPlatformOperator,
      next: body.next,
    });

    let threshold: { line: string; announceArrival: boolean } | null = null;
    try {
      threshold = await readCrossingThresholdLine({
        userId: user._id,
        tenantId: activeTenantId,
        redirectTo,
      });
    } catch (error) {
      console.error("threshold.crossing", error);
      threshold = null;
    }

    const response = NextResponse.json({
      ok: true,
      user: {
        id: user._id,
        email: user.email,
        displayName: user.displayName,
      },
      activeTenantId,
      hasSpace: Boolean(activeTenantId),
      isPlatformOperator,
      redirectTo,
      ...(threshold
        ? {
            thresholdLine: threshold.line,
            thresholdArrival: threshold.announceArrival,
          }
        : {}),
    });
    response.cookies.set(DESK_ENTERED_COOKIE, "", { path: "/", maxAge: 0, sameSite: "lax" });
    return response;
  } catch (error) {
    if (error instanceof KeycloakAuthError) {
      const status =
        error.code === "invalid_credentials"
          ? 401
          : error.code === "misconfigured"
            ? 503
            : 502;
      return NextResponse.json({ ok: false, error: error.message }, { status });
    }

    if (error instanceof KeycloakAccessError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 403 });
    }

    return publicInternalError("keycloak-embedded-login", error);
  }
}
