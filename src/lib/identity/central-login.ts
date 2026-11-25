import "server-only";

import { planCentralSession } from "@/lib/identity/nelzuri-authority";
import { readNelzuriAuthorityByEmail } from "@/lib/identity/nelzuri-authority-client";
import { createSession, setSessionCookie } from "@/lib/identity/sessions";
import type { NelzuriPlatformRole } from "@/lib/identity/nelzuri-authority";

export type CentralLoginResult =
  | {
      ok: true;
      userId: string;
      email: string;
      displayName: string;
      activeTenantId: string | null;
      platformRoles?: NelzuriPlatformRole[];
      sessionId: string;
    }
  | { ok: false; reason: "unverified" | "inactive" | "unknown_user" };

/**
 * Abre la sesión de aplicación con el id que devuelve NELZURI.
 * No crea persona, membresía ni rol en la copia del portal.
 */
export async function openCentralSession(input: {
  email: string;
  preferredTenantId?: string | null;
  ip?: string;
  userAgent?: string;
}): Promise<CentralLoginResult> {
  const authority = await readNelzuriAuthorityByEmail(input.email);
  const plan = planCentralSession({
    authority,
    preferredTenantId: input.preferredTenantId,
  });
  if (!plan.ok || !authority) {
    return { ok: false, reason: plan.ok ? "unverified" : plan.reason };
  }

  const session = await createSession({
    userId: plan.userId,
    tenantId: plan.tenantId,
    authority: plan.authority,
    ip: input.ip,
    userAgent: input.userAgent,
  });
  await setSessionCookie(session._id);
  return {
    ok: true,
    userId: plan.userId,
    email: authority.user.email,
    displayName: authority.user.displayName,
    activeTenantId: plan.tenantId || null,
    ...(authority.user.platformRoles ? { platformRoles: authority.user.platformRoles } : {}),
    sessionId: session._id,
  };
}
