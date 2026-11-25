import "server-only";

import { readConnectSecret } from "@/lib/connect/secret";

function nelzuriOrigin(): string | null {
  const base = process.env.NELZURI_APP_URL?.trim().replace(/\/$/, "") ?? "";
  if (!/^https?:\/\//.test(base)) return null;
  return base;
}

export type NelzuriIdentityResult = {
  ok: boolean;
  status: number;
  reason?: string;
  userId?: string;
  tenantId?: string;
  membershipId?: string;
  roleIds?: string[];
  roleCode?: string;
  statusValue?: string;
  authorizedApps?: string[];
  contractedApps?: string[];
  added?: string[];
  entryChanged?: boolean;
  appsChanged?: boolean;
  callback?: string;
  code?: string;
  expiresAt?: string;
  permissionMap?: Record<string, boolean>;
  permissionIds?: string[];
  created?: boolean;
  name?: string;
  type?: string;
  email?: string;
  profile?: string;
};

/**
 * Pide a NELZURI una escritura de identidad o de contratación.
 * Si NELZURI no autoriza, no hay copia local de respaldo.
 */
export async function writeNelzuriIdentity(
  command: Record<string, unknown>
): Promise<NelzuriIdentityResult> {
  const origin = nelzuriOrigin();
  const secret = readConnectSecret();
  if (!origin || !secret) return { ok: false, status: 503, reason: "unconfigured" };

  const response = await fetch(`${origin}/api/connect/identity`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${secret}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(command),
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null);
  if (!response) return { ok: false, status: 503, reason: "unconfigured" };

  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  const reason = typeof body?.reason === "string" ? body.reason : undefined;
  if (!response.ok || body?.ok !== true) {
    return { ok: false, status: response.status, reason: reason ?? "denied" };
  }
  return {
    ok: true,
    status: response.status,
    userId: typeof body.userId === "string" ? body.userId : undefined,
    tenantId: typeof body.tenantId === "string" ? body.tenantId : undefined,
    membershipId: typeof body.membershipId === "string" ? body.membershipId : undefined,
    roleIds: Array.isArray(body.roleIds) ? body.roleIds.filter((item) => typeof item === "string") : undefined,
    roleCode: typeof body.roleCode === "string" ? body.roleCode : undefined,
    authorizedApps: Array.isArray(body.authorizedApps)
      ? body.authorizedApps.filter((item) => typeof item === "string")
      : undefined,
    contractedApps: Array.isArray(body.contractedApps)
      ? body.contractedApps.filter((item) => typeof item === "string")
      : undefined,
    added: Array.isArray(body.added) ? body.added.filter((item) => typeof item === "string") : undefined,
    entryChanged: body.entryChanged === true,
    appsChanged: body.appsChanged === true,
    callback: typeof body.callback === "string" ? body.callback : undefined,
    code: typeof body.code === "string" ? body.code : undefined,
    expiresAt: typeof body.expiresAt === "string" ? body.expiresAt : undefined,
    permissionIds: Array.isArray(body.permissionIds)
      ? body.permissionIds.filter((item) => typeof item === "string")
      : undefined,
    permissionMap:
      body.permissionMap && typeof body.permissionMap === "object" && !Array.isArray(body.permissionMap)
        ? (body.permissionMap as Record<string, boolean>)
        : undefined,
    created: body.created === true,
    name: typeof body.name === "string" ? body.name : undefined,
    type: typeof body.type === "string" ? body.type : undefined,
    email: typeof body.email === "string" ? body.email : undefined,
    profile: typeof body.profile === "string" ? body.profile : undefined,
  };
}
