import "server-only";

import { TENANTS_COLLECTION } from "@/core/tenant/constants";
import { findTenantById } from "@/core/tenant/repositories";
import type { TenantDocument } from "@/core/tenant/types";
import type { GrowthOsConnectIdentity } from "@/lib/connect/policy";
import { ensureActiveMembership, findMembership } from "@/lib/identity/memberships";
import { ensureTenantRoles, getSuperAdminRole } from "@/lib/identity/roles";
import { findUserById } from "@/lib/identity/users";
import { getDatabase } from "@/lib/mongodb";
import type { IdentityUser } from "@/types/identity";

/** Copia en Growth OS la persona y el Espacio que NELZURI acaba de canjear. */
export async function ensureGrowthOsConnectIdentity(
  snapshot: GrowthOsConnectIdentity
): Promise<boolean> {
  const db = await getDatabase();
  const now = new Date().toISOString();
  const existing = await findUserById(snapshot.userId);
  if (existing && existing.status !== "active") return false;

  if (!existing) {
    const user: IdentityUser = {
      _id: snapshot.userId,
      email: snapshot.email,
      emailVerified: true,
      displayName: snapshot.displayName,
      status: "active",
      createdAt: now,
      updatedAt: now,
    };
    await db.collection<IdentityUser>("identity_users").insertOne(user);
  }

  const tenant = await findTenantById(db, snapshot.tenantId);
  if (!tenant) {
    const created: TenantDocument = {
      _id: snapshot.tenantId,
      tenantId: snapshot.tenantId,
      code: snapshot.tenantId,
      name: snapshot.tenantName,
      slug: snapshot.tenantId,
      status: "active",
      type: "other",
      defaultSiteId: snapshot.tenantId,
      contractedApps: ["growth-os"],
      createdAt: now,
      updatedAt: now,
    };
    await db.collection<TenantDocument>(TENANTS_COLLECTION).insertOne(created);
  } else if (!tenant.contractedApps?.includes("growth-os")) {
    await db.collection<TenantDocument>(TENANTS_COLLECTION).updateOne(
      { $or: [{ _id: snapshot.tenantId }, { tenantId: snapshot.tenantId }] },
      { $addToSet: { contractedApps: "growth-os" }, $set: { updatedAt: now } }
    );
  }

  await ensureTenantRoles(snapshot.tenantId);
  const membership = await findMembership(snapshot.userId, snapshot.tenantId);
  if (membership) {
    if (membership.authorizedApps && !membership.authorizedApps.includes("growth-os")) {
      await db.collection("identity_memberships").updateOne(
        { _id: membership._id },
        { $addToSet: { authorizedApps: "growth-os" }, $set: { updatedAt: now } }
      );
    }
    return true;
  }

  const superAdmin = await getSuperAdminRole(snapshot.tenantId);
  await ensureActiveMembership({
    tenantId: snapshot.tenantId,
    userId: snapshot.userId,
    roleIds: superAdmin ? [superAdmin._id] : [],
    authorizedApps: ["growth-os"],
  });
  return true;
}
