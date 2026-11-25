import { NextResponse } from "next/server";
import { isKeycloakOnlyAuth } from "@/core/identity/auth/config";
import { logServerError } from "@/core/security/redact";
import {
  keycloakUserNeedsPassword,
  setKeycloakPasswordForInvite,
} from "@/lib/identity/keycloak-admin";
import { acceptInvitation, findInvitationByToken } from "@/lib/identity/invitations";
import { grantInvitationAccess } from "@/lib/identity/invitation-grant";
import { openCentralSession } from "@/lib/identity/central-login";
import { findMembership, grantMembershipUnitAccess } from "@/lib/identity/memberships";
import { getRequestMeta } from "@/lib/identity/sessions";
import type { IdentityInvitation } from "@/types/identity";

interface RouteParams {
  params: Promise<{ token: string }>;
}

async function finishInvitation(
  invitation: IdentityInvitation,
  password: string | undefined,
  options: { openSession: boolean }
) {
  const granted = await grantInvitationAccess({ invitation, password });
  if (!granted.ok) {
    return NextResponse.json({ ok: false, error: granted.error }, { status: granted.status });
  }

  await acceptInvitation(invitation._id, granted.userId, invitation.tenantId);
  if (invitation.unitAccess) {
    const local = await findMembership(granted.userId, invitation.tenantId);
    if (local) await grantMembershipUnitAccess(local._id, invitation.unitAccess);
  }

  if (!options.openSession) {
    return NextResponse.json({
      ok: true,
      userId: granted.userId,
      existing: false,
      redirectLogin: true,
    });
  }

  const meta = await getRequestMeta();
  const opened = await openCentralSession({
    email: invitation.email,
    preferredTenantId: invitation.tenantId,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  if (!opened.ok) {
    return NextResponse.json(
      { ok: false, error: "Esta cuenta no tiene acceso. Vuelve a entrar cuando esté autorizada." },
      { status: 403 }
    );
  }
  return NextResponse.json({ ok: true, userId: opened.userId, existing: true });
}

export async function POST(request: Request, { params }: RouteParams) {
  const { token } = await params;
  const invitation = await findInvitationByToken(token);

  if (!invitation) {
    return NextResponse.json(
      { ok: false, error: "Invitación inválida o expirada." },
      { status: 404 }
    );
  }

  const body = (await request.json()) as {
    password?: string;
    displayName?: string;
  };

  if (isKeycloakOnlyAuth()) {
    return handleKeycloakAccept(invitation, body);
  }

  return finishInvitation(invitation, body.password, { openSession: true });
}

/**
 * Tras provisionar password en Keycloak, NO usa ROPC (DAG OFF en growth-os-web).
 * Autoriza en NELZURI y pide Authorization Code + PKCE vía /login.
 */
async function handleKeycloakAccept(
  invitation: IdentityInvitation,
  body: { password?: string }
) {
  const needsPassword = await keycloakUserNeedsPassword(invitation.email);

  if (!needsPassword) {
    if (body.password && body.password.length < 8) {
      return NextResponse.json(
        { ok: false, error: "La contraseña debe tener al menos 8 caracteres." },
        { status: 400 }
      );
    }
    if (body.password) {
      const passwordResult = await setKeycloakPasswordForInvite({
        email: invitation.email,
        displayName: invitation.displayName,
        password: body.password,
      });
      if (!passwordResult.ok) {
        return NextResponse.json(
          { ok: false, error: "No se pudo completar el acceso. Intenta de nuevo." },
          { status: passwordResult.code === "not_configured" ? 503 : 502 }
        );
      }
    }
    return finishInvitation(invitation, body.password, { openSession: false });
  }

  if (!body.password || body.password.length < 8) {
    return NextResponse.json(
      { ok: false, error: "La contraseña debe tener al menos 8 caracteres." },
      { status: 400 }
    );
  }

  try {
    const passwordResult = await setKeycloakPasswordForInvite({
      email: invitation.email,
      displayName: invitation.displayName,
      password: body.password,
    });
    if (!passwordResult.ok) {
      return NextResponse.json(
        { ok: false, error: "No se pudo completar el acceso. Intenta de nuevo." },
        { status: passwordResult.code === "not_configured" ? 503 : 502 }
      );
    }
    return finishInvitation(invitation, body.password, { openSession: false });
  } catch (error) {
    logServerError("invite-keycloak", error);
    return NextResponse.json(
      { ok: false, error: "No se pudo completar el acceso. Intenta de nuevo." },
      { status: 500 }
    );
  }
}
