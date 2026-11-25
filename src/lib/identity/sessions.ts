import "server-only";

import { cache } from "react";
import { cookies, headers } from "next/headers";
import { getDatabase } from "@/lib/mongodb";
import type {
  IdentityMembership,
  IdentitySession,
  IdentityUser,
} from "@/types/identity";
import { SESSION_COOKIE, isSecureCookieFromHeaders } from "@/core/identity/auth/config";
import { generateId } from "@/core/identity/auth/crypto";
import { allowedCumpleBase } from "@/lib/connect/desk";
import { growthSessionAllowed, isCumpleRequestHost } from "@/lib/connect/policy";
import { readNelzuriAuthority } from "@/lib/identity/nelzuri-authority-client";
import {
  materializeNelzuriSession,
  readsLocalIdentity,
  type NelzuriAuthorityMembership,
} from "@/lib/identity/nelzuri-authority";

export type LoadedSession = {
  session: IdentitySession;
  user: IdentityUser;
  membership: IdentityMembership | null;
  source: "local" | "nelzuri";
  permissions: string[];
  roleCodes: string[];
  roleNames: string[];
  spaces: Array<{ tenantId: string; name: string }>;
  contractedApps: string[];
};

export async function createSession(input: {
  userId: string;
  tenantId: string;
  ip?: string;
  userAgent?: string;
  audience?: IdentitySession["audience"];
  authority?: IdentitySession["authority"];
}): Promise<IdentitySession> {
  const db = await getDatabase();
  const now = new Date().toISOString();
  const expires = new Date();
  expires.setDate(expires.getDate() + 30);

  const session: IdentitySession = {
    _id: generateId("sess"),
    userId: input.userId,
    tenantId: input.tenantId,
    ip: input.ip,
    userAgent: input.userAgent,
    createdAt: now,
    expiresAt: expires.toISOString(),
    lastActivity: now,
    ...(input.audience ? { audience: input.audience } : {}),
    ...(input.authority === "nelzuri" ? { authority: "nelzuri" as const } : {}),
  };

  await db.collection<IdentitySession>("identity_sessions").insertOne(session);
  return session;
}

export async function getSessionById(id: string): Promise<IdentitySession | null> {
  const db = await getDatabase();
  const session = await db.collection<IdentitySession>("identity_sessions").findOne({
    _id: id,
    expiresAt: { $gt: new Date().toISOString() },
  });
  return session;
}

export async function touchSession(id: string): Promise<void> {
  const db = await getDatabase();
  await db.collection<IdentitySession>("identity_sessions").updateOne(
    { _id: id },
    { $set: { lastActivity: new Date().toISOString() } }
  );
}

export async function deleteSession(id: string): Promise<void> {
  const db = await getDatabase();
  await db.collection<IdentitySession>("identity_sessions").deleteOne({ _id: id });
}

export async function deleteUserSessions(userId: string): Promise<void> {
  const db = await getDatabase();
  await db.collection<IdentitySession>("identity_sessions").deleteMany({ userId });
}

/**
 * Tras quitar acceso de un Espacio: reconcilia solo sesiones cuyo activeTenantId
 * era ese Espacio. No expulsa sesiones de otros tenants (D2 / S5).
 */
export async function reconcileSessionsAfterSpaceAccessRemoved(
  userId: string,
  removedTenantId: string
): Promise<void> {
  const db = await getDatabase();
  const sessions = await db
    .collection<IdentitySession>("identity_sessions")
    .find({ userId, tenantId: removedTenantId })
    .toArray();
  if (sessions.length === 0) return;

  const { reconcileSessionActiveTenant } = await import("@/lib/identity/active-space");
  for (const session of sessions) {
    await reconcileSessionActiveTenant(session);
  }
}

export async function setSessionCookie(sessionId: string): Promise<void> {
  const jar = await cookies();
  const h = await headers();
  jar.set(SESSION_COOKIE, sessionId, {
    httpOnly: true,
    secure: isSecureCookieFromHeaders(h),
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}

export async function getSessionIdFromCookie(): Promise<string | null> {
  const jar = await cookies();
  return jar.get(SESSION_COOKIE)?.value ?? null;
}

export async function getRequestMeta(): Promise<{ ip?: string; userAgent?: string }> {
  const h = await headers();
  return {
    ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? undefined,
    userAgent: h.get("user-agent") ?? undefined,
  };
}

const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

async function touchSessionIfStale(session: IdentitySession): Promise<void> {
  const lastActivity = new Date(session.lastActivity).getTime();
  if (Date.now() - lastActivity < SESSION_TOUCH_INTERVAL_MS) return;
  await touchSession(session._id);
}

function userFromAuthority(
  person: { id: string; email: string; displayName: string; status: IdentityUser["status"]; platformRoles?: IdentityUser["platformRoles"] },
  session: IdentitySession
): IdentityUser {
  return {
    _id: person.id,
    email: person.email,
    emailVerified: false,
    displayName: person.displayName,
    status: person.status,
    ...(person.platformRoles ? { platformRoles: person.platformRoles } : {}),
    createdAt: session.createdAt,
    updatedAt: session.lastActivity,
  };
}

function membershipFromAuthority(
  membership: NelzuriAuthorityMembership,
  userId: string
): IdentityMembership {
  return {
    _id: membership.id,
    tenantId: membership.tenantId,
    userId,
    roleIds: [...membership.roleIds],
    status: "active",
    ...(membership.authorizedApps != null ? { authorizedApps: membership.authorizedApps } : {}),
    joinedAt: membership.joinedAt,
    createdAt: membership.joinedAt,
    updatedAt: membership.joinedAt,
  };
}

export const loadSessionContext = cache(async (): Promise<LoadedSession | null> => {
  const sessionId = await getSessionIdFromCookie();
  if (!sessionId) return null;

  const session = await getSessionById(sessionId);
  if (!session) return null;

  const headerBag = await headers();
  const host = headerBag.get("x-forwarded-host") ?? headerBag.get("host");
  const base = allowedCumpleBase();
  const hostIsCumple = isCumpleRequestHost(host, base) || isCumpleRequestHost(host, null);
  if (!growthSessionAllowed({ audience: session.audience, hostIsCumple })) return null;

  if (!readsLocalIdentity(session)) {
    const authority = await readNelzuriAuthority(session.userId);
    const view = materializeNelzuriSession({
      userId: session.userId,
      sessionTenantId: session.tenantId,
      authority,
    });
    if (!view.ok) return null;

    let current = session;
    if (view.recovered) {
      const { updateSessionActiveTenant } = await import("@/lib/identity/active-space");
      const updated = await updateSessionActiveTenant(session._id, view.tenantId);
      current = updated ?? { ...session, tenantId: view.tenantId };
    }
    await touchSessionIfStale(current);
    return {
      session: current,
      user: userFromAuthority(view.user, current),
      membership: view.membership
        ? membershipFromAuthority(view.membership, current.userId)
        : null,
      source: "nelzuri",
      permissions: view.permissions,
      roleCodes: view.roleCodes,
      roleNames: view.roleNames,
      spaces: view.spaces,
      contractedApps: view.contractedApps,
    };
  }

  const db = await getDatabase();
  const user = await db.collection<IdentityUser>("identity_users").findOne({
    _id: session.userId,
    status: "active",
  });
  if (!user) return null;

  // SAAS-005: activeTenantId = session.tenantId; recupera si la membresía caducó.
  const { reconcileSessionActiveTenant } = await import("@/lib/identity/active-space");
  const reconciled = await reconcileSessionActiveTenant(session);

  await touchSessionIfStale(reconciled.session);
  return {
    session: reconciled.session,
    user,
    membership: reconciled.membership,
    source: "local",
    permissions: [],
    roleCodes: [],
    roleNames: [],
    spaces: [],
    contractedApps: [],
  };
});
