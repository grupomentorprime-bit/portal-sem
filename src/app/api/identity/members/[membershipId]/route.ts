import { NextResponse } from "next/server";
import { requirePermission } from "@/core/identity";
import { writeAudit } from "@/lib/identity/audit";
import { findMembershipById } from "@/lib/identity/memberships";
import {
  findRoleByCode,
  findRoleByName,
  findRolesByIds,
  getCallerRoleCode,
  getRoleCode,
} from "@/lib/identity/roles";
import {
  assertCanAssignRole,
  assertCanManageMember,
  auditIamDenied,
  getTargetRoleCode,
  isSystemAccountUser,
} from "@/lib/identity/iam-guard";
import {
  assertCanAssignCustomProfile,
  assertCanManageCustomMember,
  classifyEnterpriseProfile,
  memberIsCustomOnly,
  unionGranted,
} from "@/lib/identity/enterprise-profiles";
import { resolvePermissionDetailsForMembership } from "@/lib/identity/permission-resolver";
import {
  assertSpaceKeepsAdministrator,
  isSpaceAdministratorRole,
  LAST_SPACE_ADMIN_ERROR,
} from "@/lib/identity/last-admin";
import { findUserById } from "@/lib/identity/users";
import { writeNelzuriIdentity } from "@/lib/identity/nelzuri-identity-client";
import {
  deleteUserSessions,
  reconcileSessionsAfterSpaceAccessRemoved,
} from "@/lib/identity/sessions";
import { ROLE_CODES, resolveRoleCode, type RoleCode } from "@/core/identity/roles/codes";

interface RouteContext {
  params: Promise<{ membershipId: string }>;
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const ctx = await requirePermission("settings.team");
    if (ctx instanceof NextResponse) return ctx;

    const { membershipId } = await context.params;
    if (ctx.session.authority === "nelzuri") {
      const requested = (await request.json()) as { roleName?: string; roleId?: string; roleCode?: string };
      const roleCode = requested.roleCode?.trim() || requested.roleId?.trim() || requested.roleName?.trim() || "";
      const written = await writeNelzuriIdentity({
        op: "membership.role",
        actorUserId: ctx.user._id,
        membershipId,
        tenantId: ctx.tenantId,
        roleCode,
      });
      if (!written.ok) {
        const status = written.reason === "last_admin" ? 409 : written.reason === "not_found" ? 404 : 403;
        return NextResponse.json({ ok: false, error: "No se pudo actualizar el rol." }, { status });
      }
      return NextResponse.json({
        ok: true,
        membership: {
          id: membershipId,
          roleIds: written.roleIds ?? [],
          roleCode: written.roleCode ?? roleCode,
        },
      });
    }
    const membership = await findMembershipById(membershipId);

    if (!membership || membership.tenantId !== ctx.tenantId) {
      return NextResponse.json({ ok: false, error: "Membresía no encontrada." }, { status: 404 });
    }

    const callerRoleCode = ctx.membership
      ? await getCallerRoleCode(ctx.tenantId, ctx.membership.roleIds)
      : null;

    const currentRoles = await findRolesByIds(ctx.tenantId, membership.roleIds);
    const targetCode = getTargetRoleCode(currentRoles);
    const targetUser = await findUserById(membership.userId);
    const isSystemAccount = targetUser ? isSystemAccountUser(targetUser) : false;

    const manageCheck = memberIsCustomOnly(currentRoles)
      ? assertCanManageCustomMember({
          callerCode: callerRoleCode,
          callerEffective: ctx.membership
            ? (await resolvePermissionDetailsForMembership(ctx.tenantId, ctx.membership)).effective
            : {},
          permissionMap: unionGranted(currentRoles.map((item) => item.permissionMap)),
          isSystemAccount,
        })
      : assertCanManageMember(callerRoleCode, targetCode, { isSystemAccount });
    if (!manageCheck.ok) {
      if (!ctx.compatMode) {
        await auditIamDenied({
          tenantId: ctx.tenantId,
          actorUserId: ctx.user._id,
          actorRoleCode: callerRoleCode,
          action: "membership.roles.update",
          targetRoleCode: targetCode,
          targetUserId: membership.userId,
          reason: manageCheck.auditReason,
        });
      }
      return NextResponse.json({ ok: false, error: manageCheck.error }, { status: 403 });
    }

    const body = (await request.json()) as { roleName?: string; roleId?: string; roleCode?: string };
    const roleKey = body.roleCode?.trim() || body.roleId?.trim() || body.roleName?.trim();

    if (!roleKey) {
      return NextResponse.json({ ok: false, error: "Rol obligatorio." }, { status: 400 });
    }

    const role = body.roleId
      ? (await findRolesByIds(ctx.tenantId, [body.roleId]))[0] ?? null
      : body.roleCode
        ? await findRoleByCode(ctx.tenantId, resolveRoleCode(body.roleCode) as RoleCode)
        : await findRoleByName(ctx.tenantId, body.roleName!);

    if (!role) {
      return NextResponse.json({ ok: false, error: "Rol no encontrado." }, { status: 400 });
    }

    const profileKind = classifyEnterpriseProfile(role);
    if (profileKind === "product") {
      return NextResponse.json(
        { ok: false, error: "Ese perfil no pertenece a la empresa." },
        { status: 403 }
      );
    }

    const newRoleCode = getRoleCode(role);
    if (profileKind === "enterprise" && newRoleCode === ROLE_CODES.SUPER_ADMIN) {
      if (!ctx.compatMode) {
        await auditIamDenied({
          tenantId: ctx.tenantId,
          actorUserId: ctx.user._id,
          actorRoleCode: callerRoleCode,
          action: "membership.roles.update",
          targetRoleCode: ROLE_CODES.SUPER_ADMIN,
          targetUserId: membership.userId,
          reason: "assign_super_admin_denied",
        });
      }
      return NextResponse.json(
        { ok: false, error: "No se puede asignar el rol Dueño del Espacio." },
        { status: 403 }
      );
    }

    const assignCheck =
      profileKind === "custom"
        ? assertCanAssignCustomProfile({
            callerCode: callerRoleCode,
            callerEffective: ctx.membership
              ? (await resolvePermissionDetailsForMembership(ctx.tenantId, ctx.membership)).effective
              : {},
            permissionMap: role.permissionMap ?? {},
          })
        : assertCanAssignRole(callerRoleCode, newRoleCode);
    if (!assignCheck.ok) {
      if (!ctx.compatMode) {
        await auditIamDenied({
          tenantId: ctx.tenantId,
          actorUserId: ctx.user._id,
          actorRoleCode: callerRoleCode,
          action: "membership.roles.update",
          targetRoleCode: newRoleCode,
          targetUserId: membership.userId,
          reason: assignCheck.auditReason,
        });
      }
      return NextResponse.json({ ok: false, error: assignCheck.error }, { status: 403 });
    }

    // D4: no degradar el último Dueño/Administrador activo.
    if (
      membership.status === "active" &&
      isSpaceAdministratorRole(targetCode) &&
      !isSpaceAdministratorRole(newRoleCode)
    ) {
      const lastAdmin = await assertSpaceKeepsAdministrator({
        tenantId: ctx.tenantId,
        membershipId,
        remainsActiveAdmin: false,
      });
      if (!lastAdmin.ok) {
        return NextResponse.json(
          { ok: false, error: lastAdmin.error ?? LAST_SPACE_ADMIN_ERROR },
          { status: 409 }
        );
      }
    }

    const written = await writeNelzuriIdentity({
      op: "membership.role",
      actorUserId: ctx.user._id,
      membershipId,
      tenantId: ctx.tenantId,
      roleCode: newRoleCode ?? "",
    });
    if (!written.ok) {
      const status = written.reason === "last_admin" ? 409 : written.status || 500;
      return NextResponse.json({ ok: false, error: "No se pudo actualizar el rol." }, { status });
    }
    const updated = {
      _id: written.membershipId ?? membershipId,
      roleIds: written.roleIds ?? [role._id],
    };

    if (!ctx.compatMode) {
      await writeAudit({
        tenantId: ctx.tenantId,
        userId: ctx.user._id,
        action: "membership.roles.update",
        entity: "membership",
        entityId: membershipId,
        metadata: { roleCode: newRoleCode, targetUserId: membership.userId },
      });
    }

    return NextResponse.json({
      ok: true,
      membership: {
        id: updated._id,
        roleIds: updated.roleIds,
        roleCode: newRoleCode,
      },
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Error desconocido" },
      { status: 500 }
    );
  }
}

/** Acciones legacy (otras superficies). Equipo V1 usa solo `remove-access`. */
const MEMBER_ACTIONS = [
  "suspend",
  "block",
  "archive",
  "restore",
  "remove",
  "remove-access",
] as const;
type MemberAction = (typeof MEMBER_ACTIONS)[number];

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const ctx = await requirePermission("settings.team");
    if (ctx instanceof NextResponse) return ctx;

    const { membershipId } = await context.params;
    const { searchParams } = new URL(request.url);
    const action = (searchParams.get("action") ?? "remove") as MemberAction;

    if (!MEMBER_ACTIONS.includes(action)) {
      return NextResponse.json({ ok: false, error: "Acción no válida." }, { status: 400 });
    }

    if (ctx.membership?._id === membershipId) {
      return NextResponse.json(
        { ok: false, error: "No puedes modificar tu propio acceso." },
        { status: 403 }
      );
    }

    if (ctx.session.authority === "nelzuri") {
      if (ctx.membership?._id === membershipId) {
        return NextResponse.json(
          { ok: false, error: "No puedes modificar tu propio acceso." },
          { status: 403 }
        );
      }
      const removing = action.startsWith("remove");
      const nextStatus =
        action === "restore" ? "active" : action === "suspend" ? "suspended" : removing ? "archived" : "suspended";
      const written = await writeNelzuriIdentity({
        op: removing ? "membership.revoke" : "membership.status",
        actorUserId: ctx.user._id,
        membershipId,
        tenantId: ctx.tenantId,
        status: nextStatus,
      });
      if (!written.ok) {
        const status = written.reason === "last_admin" ? 409 : written.reason === "not_found" ? 404 : 403;
        return NextResponse.json({ ok: false, error: "No se pudo modificar el acceso." }, { status });
      }
      if (removing && action.endsWith("access") && written.userId && written.tenantId) {
        await reconcileSessionsAfterSpaceAccessRemoved(written.userId, written.tenantId);
      }
      return NextResponse.json({
        ok: true,
        action,
        tenantScoped: true,
        userStatusUntouched: true,
      });
    }

    const membership = await findMembershipById(membershipId);
    if (!membership || membership.tenantId !== ctx.tenantId) {
      return NextResponse.json({ ok: false, error: "Membresía no encontrada." }, { status: 404 });
    }

    const callerRoleCode = ctx.membership
      ? await getCallerRoleCode(ctx.tenantId, ctx.membership.roleIds)
      : null;

    const currentRoles = await findRolesByIds(ctx.tenantId, membership.roleIds);
    const targetCode = getTargetRoleCode(currentRoles);
    const targetUser = await findUserById(membership.userId);
    const isSystemAccount = targetUser ? isSystemAccountUser(targetUser) : false;

    const manageCheck = memberIsCustomOnly(currentRoles)
      ? assertCanManageCustomMember({
          callerCode: callerRoleCode,
          callerEffective: ctx.membership
            ? (await resolvePermissionDetailsForMembership(ctx.tenantId, ctx.membership)).effective
            : {},
          permissionMap: unionGranted(currentRoles.map((item) => item.permissionMap)),
          isSystemAccount,
        })
      : assertCanManageMember(callerRoleCode, targetCode, { isSystemAccount });
    if (!manageCheck.ok) {
      if (!ctx.compatMode) {
        await auditIamDenied({
          tenantId: ctx.tenantId,
          actorUserId: ctx.user._id,
          actorRoleCode: callerRoleCode,
          action: `membership.${action}`,
          targetRoleCode: targetCode,
          targetUserId: membership.userId,
          reason: manageCheck.auditReason,
        });
      }
      return NextResponse.json({ ok: false, error: manageCheck.error }, { status: 403 });
    }

    if (action === "remove-access") {
      // D2 + D4: solo membership de este Espacio; sin block / sin user.status; guarda último admin.
      if (membership.status === "active" && isSpaceAdministratorRole(targetCode)) {
        const lastAdmin = await assertSpaceKeepsAdministrator({
          tenantId: ctx.tenantId,
          membershipId,
          remainsActiveAdmin: false,
        });
        if (!lastAdmin.ok) {
          return NextResponse.json(
            { ok: false, error: lastAdmin.error ?? LAST_SPACE_ADMIN_ERROR },
            { status: 409 }
          );
        }
      }

      const written = await writeNelzuriIdentity({
        op: "membership.revoke",
        actorUserId: ctx.user._id,
        membershipId,
        tenantId: membership.tenantId,
        status: "archived",
      });
      if (!written.ok) {
        const status = written.reason === "last_admin" ? 409 : written.status || 403;
        return NextResponse.json({ ok: false, error: "No se pudo quitar el acceso." }, { status });
      }
      await reconcileSessionsAfterSpaceAccessRemoved(membership.userId, membership.tenantId);

      if (!ctx.compatMode) {
        await writeAudit({
          tenantId: ctx.tenantId,
          userId: ctx.user._id,
          action: "membership.remove-access",
          entity: "membership",
          entityId: membershipId,
          metadata: {
            targetUserId: membership.userId,
            action: "remove-access",
            tenantScoped: true,
            userStatusUntouched: true,
          },
        });
      }

      return NextResponse.json({ ok: true, action: "remove-access" });
    }

    if (action === "suspend") {
      const written = await writeNelzuriIdentity({
        op: "membership.status",
        actorUserId: ctx.user._id,
        membershipId,
        tenantId: membership.tenantId,
        status: "suspended",
      });
      if (!written.ok) {
        return NextResponse.json({ ok: false, error: "No se pudo suspender." }, { status: written.status || 403 });
      }
      await deleteUserSessions(membership.userId);
    } else if (action === "block") {
      // Legacy: cuenta global. Equipo V1 no expone ni usa esta acción.
      const account = await writeNelzuriIdentity({
        op: "user.status",
        actorUserId: ctx.user._id,
        userId: membership.userId,
        status: "suspended",
      });
      const written = await writeNelzuriIdentity({
        op: "membership.status",
        actorUserId: ctx.user._id,
        membershipId,
        tenantId: membership.tenantId,
        status: "suspended",
      });
      if (!account.ok || !written.ok) {
        return NextResponse.json({ ok: false, error: "No se pudo bloquear." }, { status: 403 });
      }
      await deleteUserSessions(membership.userId);
    } else if (action === "archive") {
      const written = await writeNelzuriIdentity({
        op: "membership.status",
        actorUserId: ctx.user._id,
        membershipId,
        tenantId: membership.tenantId,
        status: "archived",
      });
      if (!written.ok) {
        return NextResponse.json({ ok: false, error: "No se pudo archivar." }, { status: written.status || 403 });
      }
      await deleteUserSessions(membership.userId);
    } else if (action === "restore") {
      if (membership.status !== "archived" && membership.status !== "suspended") {
        return NextResponse.json(
          { ok: false, error: "Solo se pueden reactivar membresías suspendidas o archivadas." },
          { status: 400 }
        );
      }
      const written = await writeNelzuriIdentity({
        op: "membership.status",
        actorUserId: ctx.user._id,
        membershipId,
        tenantId: membership.tenantId,
        status: "active",
      });
      if (!written.ok) {
        return NextResponse.json({ ok: false, error: "No se pudo reactivar." }, { status: written.status || 403 });
      }
    } else {
      if (membership.status !== "archived") {
        return NextResponse.json(
          {
            ok: false,
            error: "Debe archivar al usuario antes de eliminarlo del CMS.",
          },
          { status: 400 }
        );
      }
      const written = await writeNelzuriIdentity({
        op: "membership.revoke",
        actorUserId: ctx.user._id,
        membershipId,
        tenantId: membership.tenantId,
        status: "archived",
      });
      if (!written.ok) {
        return NextResponse.json({ ok: false, error: "No se pudo quitar el acceso." }, { status: written.status || 403 });
      }
      await deleteUserSessions(membership.userId);
    }

    if (!ctx.compatMode) {
      await writeAudit({
        tenantId: ctx.tenantId,
        userId: ctx.user._id,
        action: `membership.${action}`,
        entity: "membership",
        entityId: membershipId,
        metadata: { targetUserId: membership.userId, action },
      });
    }

    return NextResponse.json({ ok: true, action });
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Error desconocido" },
      { status: 500 }
    );
  }
}
