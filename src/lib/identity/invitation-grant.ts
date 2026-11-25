import "server-only";

import { resolveRoleCode, type RoleCode } from "@/core/identity/roles/codes";
import { writeNelzuriIdentity } from "@/lib/identity/nelzuri-identity-client";
import {
  readNelzuriAuthority,
  readNelzuriAuthorityByEmail,
} from "@/lib/identity/nelzuri-authority-client";
import { findRolesByIds, getRoleCode } from "@/lib/identity/roles";
import type { IdentityInvitation } from "@/types/identity";

async function roleCodeForInvitation(invitation: IdentityInvitation): Promise<RoleCode | null> {
  const stored = invitation.roleCode ? resolveRoleCode(invitation.roleCode) : null;
  if (stored) return stored;
  if (!invitation.roleIds.length) return null;
  const roles = await findRolesByIds(invitation.tenantId, invitation.roleIds);
  return roles.length ? getRoleCode(roles[0]!) : null;
}

async function membershipIdFor(userId: string, tenantId: string): Promise<string | null> {
  const authority = await readNelzuriAuthority(userId);
  return authority?.memberships.find((item) => item.tenantId === tenantId)?.id ?? null;
}

/**
 * La invitación pide el alta a NELZURI. No crea persona ni membresía en el portal.
 */
export async function grantInvitationAccess(input: {
  invitation: IdentityInvitation;
  password?: string;
}): Promise<{ ok: true; userId: string } | { ok: false; status: number; error: string }> {
  const invitation = input.invitation;
  const roleCode = await roleCodeForInvitation(invitation);
  if (!roleCode) {
    return { ok: false, status: 400, error: "El rol de la invitación ya no está disponible." };
  }

  const known = await readNelzuriAuthorityByEmail(invitation.email);
  const password = input.password ?? "";
  let userId = "";
  let membershipId: string | null = null;

  if (known?.user.status === "active") {
    const granted = await writeNelzuriIdentity({
      op: "membership.grant",
      actorUserId: invitation.invitedBy,
      tenantId: invitation.tenantId,
      userId: known.user.id,
      roleCode,
    });
    if (!granted.ok || !granted.membershipId) {
      return { ok: false, status: granted.status || 403, error: "No se pudo autorizar el acceso." };
    }
    userId = known.user.id;
    membershipId = granted.membershipId;
  } else {
    if (password.length < 8) {
      return { ok: false, status: 400, error: "La contraseña debe tener al menos 8 caracteres." };
    }
    const created = await writeNelzuriIdentity({
      op: "user.create",
      actorUserId: invitation.invitedBy,
      email: invitation.email,
      displayName: invitation.displayName,
      password,
      profile: roleCode,
      tenantId: invitation.tenantId,
    });
    if (!created.ok || !created.userId) {
      const suspended = created.reason === "exists";
      return {
        ok: false,
        status: suspended ? 403 : created.status || 403,
        error: suspended ? "Esta cuenta no tiene acceso." : "No se pudo crear la cuenta.",
      };
    }
    userId = created.userId;
    membershipId = await membershipIdFor(userId, invitation.tenantId);
  }

  if (invitation.authorizedApps) {
    if (!membershipId) {
      return { ok: false, status: 403, error: "No se pudo autorizar el acceso." };
    }
    const apps = await writeNelzuriIdentity({
      op: "membership.apps",
      actorUserId: invitation.invitedBy,
      membershipId,
      tenantId: invitation.tenantId,
      authorizedApps: invitation.authorizedApps,
    });
    if (!apps.ok) {
      return { ok: false, status: apps.status || 403, error: "No se pudo autorizar el acceso." };
    }
  }

  return { ok: true, userId };
}
