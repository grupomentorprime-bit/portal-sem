import "server-only";

import { verifyPassword } from "@/core/identity/auth/crypto";
import { getRequestMeta } from "@/lib/identity/sessions";
import { openCentralSession } from "@/lib/identity/central-login";
import { findUserByEmail, getEmailCredential } from "@/lib/identity/users";
import { writeAudit } from "@/lib/identity/audit";
import type { IdentityUser } from "@/types/identity";

export async function loginWithEmail(input: {
  email: string;
  password: string;
  /** Preferencia de Espacio (p. ej. host); solo se usa si hay membresía activa. */
  preferredTenantId?: string | null;
}): Promise<
  | { ok: true; user: IdentityUser; activeTenantId: string | null }
  | { ok: false; error: string }
> {
  const user = await findUserByEmail(input.email);
  if (!user || user.status !== "active") {
    return { ok: false, error: "Credenciales inválidas." };
  }

  const credential = await getEmailCredential(user._id);
  if (!credential?.passwordHash) {
    return { ok: false, error: "Credenciales inválidas." };
  }

  const valid = await verifyPassword(input.password, credential.passwordHash);
  if (!valid) {
    return { ok: false, error: "Credenciales inválidas." };
  }

  const preferred = input.preferredTenantId?.trim() || null;
  const meta = await getRequestMeta();
  const opened = await openCentralSession({
    email: user.email,
    preferredTenantId: preferred,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  if (!opened.ok) {
    return { ok: false, error: "Credenciales inválidas." };
  }

  await writeAudit({
    tenantId: opened.activeTenantId || preferred || "none",
    userId: opened.userId,
    action: "auth.login",
    entity: "session",
    entityId: opened.sessionId,
  });

  if (opened.activeTenantId) {
    const { publish } = await import("@/core/events/publisher");
    await publish({
      type: "UserLoggedIn",
      tenantId: opened.activeTenantId,
      entityType: "user",
      entityId: opened.userId,
      userId: opened.userId,
      payload: { email: opened.email, sessionId: opened.sessionId },
    }).catch(console.error);
  }

  return {
    ok: true,
    user: { ...user, _id: opened.userId, displayName: opened.displayName, status: "active" },
    activeTenantId: opened.activeTenantId,
  };
}

export async function registerWithEmail(_input: {
  email: string;
  password: string;
  displayName: string;
  tenantId: string;
  roleIds?: string[];
}): Promise<{ ok: true; user: IdentityUser } | { ok: false; error: string }> {
  return {
    ok: false,
    error: "El registro local está cerrado. La cuenta se crea en NELZURI.",
  };
}

export async function logoutCurrentSession(): Promise<void> {
  const { getSessionIdFromCookie, deleteSession, clearSessionCookie } = await import(
    "@/lib/identity/sessions"
  );
  const sessionId = await getSessionIdFromCookie();
  if (sessionId) await deleteSession(sessionId);
  await clearSessionCookie();
}
