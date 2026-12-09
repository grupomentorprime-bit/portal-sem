import { pickActiveTenantId } from "@/core/identity/spaces/pick-active-tenant";
import { ensureSpecializedCapabilities } from "@/lib/desktop/register-specialized";
import { MENTOR_APPS, type MentorAppId } from "@/nelzuri/catalog/manifests";
import { isSpecializedAppId, manifestById } from "@/nelzuri/catalog/registry";
import { hasAppKey } from "@/nelzuri/contracts/authorization";

const PERSON_STATUSES = ["active", "suspended", "pending"] as const;
const CONNECT_APPS = ["growth-os", "cumple", "aprende-hoy", "rrhh"] as const;
const PLATFORM_ROLES = ["platform_owner", "platform_operator"] as const;

export type NelzuriPersonStatus = (typeof PERSON_STATUSES)[number];
export type NelzuriConnectApp = (typeof CONNECT_APPS)[number];
export type NelzuriPlatformRole = (typeof PLATFORM_ROLES)[number];

export interface NelzuriAuthorityMembership {
  id: string;
  tenantId: string;
  tenantName: string;
  status: "active";
  roleIds: string[];
  roleCodes: string[];
  roleNames: string[];
  authorizedApps: NelzuriConnectApp[] | null;
  permissionIds: string[];
  contractedApps: string[];
  joinedAt: string;
  unitAccess?: NelzuriUnitAccess;
  studentAffairsScope?: NelzuriAffairsScope;
}

export type NelzuriUnitAccess =
  | { mode: "tenant" }
  | { mode: "units"; unitIds: string[] };

export interface NelzuriAffairsScope {
  formIds: string[];
  generationCodes: string[];
}

export interface NelzuriAuthorityUnit {
  id: string;
  tenantId: string;
  unitId: string;
  name: string;
  kind: string;
  status: "active" | "inactive" | "archived";
  enabledAppIds: string[];
}

export interface NelzuriAuthority {
  user: {
    id: string;
    email: string;
    displayName: string;
    status: NelzuriPersonStatus;
    platformRoles?: NelzuriPlatformRole[];
  };
  memberships: NelzuriAuthorityMembership[];
  /** Espacios institucionales. No abren Growth OS. */
  institutionalMemberships?: NelzuriAuthorityMembership[];
  /** Catálogo de los Espacios autorizados. Ausente: NELZURI todavía no lo entregó. */
  units?: NelzuriAuthorityUnit[];
}

export type GrowthOsSessionPlan =
  | { ok: true; userId: string; tenantId: string; authority: "nelzuri" }
  | { ok: false; reason: "exchange" | "unknown_user" | "inactive" | "no_membership" };

export type NelzuriSessionView =
  | { ok: false; reason: "unknown_user" | "inactive" }
  | {
      ok: true;
      recovered: boolean;
      tenantId: string;
      user: NelzuriAuthority["user"];
      membership: NelzuriAuthorityMembership | null;
      permissions: string[];
      roleCodes: string[];
      roleNames: string[];
      spaces: Array<{ tenantId: string; name: string }>;
      contractedApps: string[];
      units: NelzuriAuthorityUnit[];
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  if (value.some((item) => typeof item !== "string")) return null;
  return value;
}

function isPersonStatus(value: string): value is NelzuriPersonStatus {
  return (PERSON_STATUSES as readonly string[]).includes(value);
}

function isConnectApp(value: string): value is NelzuriConnectApp {
  return (CONNECT_APPS as readonly string[]).includes(value);
}

function isPlatformRole(value: string): value is NelzuriPlatformRole {
  return (PLATFORM_ROLES as readonly string[]).includes(value);
}

const UNIT_STATUSES = ["active", "inactive", "archived"] as const;

function parseUnitAccess(value: unknown): NelzuriUnitAccess | undefined | null {
  if (value == null) return undefined;
  if (!isRecord(value)) return null;
  if (value.mode === "tenant") return { mode: "tenant" };
  if (value.mode !== "units") return null;
  const unitIds = stringList(value.unitIds);
  if (!unitIds || unitIds.some((id) => !id.trim())) return null;
  return { mode: "units", unitIds };
}

function parseAffairsScope(value: unknown): NelzuriAffairsScope | undefined | null {
  if (value == null) return undefined;
  if (!isRecord(value)) return null;
  const formIds = stringList(value.formIds);
  const generationCodes = stringList(value.generationCodes);
  if (!formIds || !generationCodes) return null;
  if (formIds.some((id) => !id.trim()) || generationCodes.some((code) => !code.trim())) return null;
  return { formIds, generationCodes };
}

function parseUnit(value: unknown): NelzuriAuthorityUnit | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || !value.id.trim()) return null;
  if (typeof value.tenantId !== "string" || !value.tenantId.trim()) return null;
  if (typeof value.unitId !== "string" || !value.unitId.trim()) return null;
  if (typeof value.name !== "string" || !value.name.trim()) return null;
  if (typeof value.kind !== "string") return null;
  if (typeof value.status !== "string" || !(UNIT_STATUSES as readonly string[]).includes(value.status)) {
    return null;
  }
  const enabledAppIds = stringList(value.enabledAppIds);
  if (!enabledAppIds) return null;
  return {
    id: value.id,
    tenantId: value.tenantId,
    unitId: value.unitId,
    name: value.name,
    kind: value.kind,
    status: value.status as NelzuriAuthorityUnit["status"],
    enabledAppIds,
  };
}

function parseMembership(value: unknown): NelzuriAuthorityMembership | null {
  if (!isRecord(value) || value.status !== "active") return null;
  if (typeof value.id !== "string" || !value.id.trim()) return null;
  if (typeof value.tenantId !== "string" || !value.tenantId.trim()) return null;
  if (typeof value.tenantName !== "string") return null;
  if (typeof value.joinedAt !== "string" || !value.joinedAt.trim()) return null;
  const roleIds = stringList(value.roleIds);
  const roleCodes = stringList(value.roleCodes);
  const roleNames = stringList(value.roleNames);
  const permissionIds = stringList(value.permissionIds);
  const contractedApps = stringList(value.contractedApps);
  if (!roleIds || !roleCodes || !roleNames || !permissionIds || !contractedApps) return null;

  let authorizedApps: NelzuriConnectApp[] | null = null;
  if (value.authorizedApps != null) {
    const apps = stringList(value.authorizedApps);
    if (!apps || apps.some((id) => !isConnectApp(id))) return null;
    authorizedApps = apps.filter(isConnectApp);
  }

  const unitAccess = parseUnitAccess(value.unitAccess);
  const studentAffairsScope = parseAffairsScope(value.studentAffairsScope);
  if (unitAccess === null || studentAffairsScope === null) return null;

  return {
    id: value.id,
    tenantId: value.tenantId,
    tenantName: value.tenantName,
    status: "active",
    roleIds,
    roleCodes,
    roleNames,
    authorizedApps,
    permissionIds,
    contractedApps,
    joinedAt: value.joinedAt,
    ...(unitAccess ? { unitAccess } : {}),
    ...(studentAffairsScope ? { studentAffairsScope } : {}),
  };
}

/** Cuerpo de POST /api/connect/authority. Un campo inválido anula la respuesta. */
export function parseNelzuriAuthority(value: unknown): NelzuriAuthority | null {
  if (!isRecord(value) || value.ok !== true || !isRecord(value.user)) return null;
  const user = value.user;
  if (typeof user.id !== "string" || !user.id.trim()) return null;
  if (typeof user.email !== "string" || !user.email.trim()) return null;
  if (typeof user.displayName !== "string") return null;
  if (typeof user.status !== "string" || !isPersonStatus(user.status)) return null;
  if (!Array.isArray(value.memberships)) return null;

  const memberships: NelzuriAuthorityMembership[] = [];
  for (const item of value.memberships) {
    const membership = parseMembership(item);
    if (!membership) return null;
    memberships.push(membership);
  }

  const institutionalMemberships: NelzuriAuthorityMembership[] = [];
  if (value.institutionalMemberships != null) {
    if (!Array.isArray(value.institutionalMemberships)) return null;
    for (const item of value.institutionalMemberships) {
      const membership = parseMembership(item);
      if (!membership) return null;
      institutionalMemberships.push(membership);
    }
  }

  const units: NelzuriAuthorityUnit[] = [];
  if (value.units != null) {
    if (!Array.isArray(value.units)) return null;
    for (const item of value.units) {
      const unit = parseUnit(item);
      if (!unit) return null;
      units.push(unit);
    }
  }

  let platformRoles: NelzuriPlatformRole[] | undefined;
  if (user.platformRoles != null) {
    const roles = stringList(user.platformRoles);
    if (!roles || roles.some((role) => !isPlatformRole(role))) return null;
    platformRoles = roles.filter(isPlatformRole);
  }

  return {
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      status: user.status,
      ...(platformRoles ? { platformRoles } : {}),
    },
    memberships,
    ...(institutionalMemberships.length > 0 ? { institutionalMemberships } : {}),
    ...(value.units != null ? { units } : {}),
  };
}

/**
 * Sesión anterior a este corte: no trae marca y sigue leyendo la copia local.
 * La cookie no cambia.
 */
export function readsLocalIdentity(session: { authority?: string | null }): boolean {
  return session.authority !== "nelzuri";
}

/**
 * Sesión sin marca. No usa la copia local.
 * Si NELZURI no puede confirmar a la persona, hay que volver a entrar.
 * Si la confirma, los permisos son los de esta respuesta, no los que la copia todavía tenga.
 */
export function decideUnmarkedSession(input: {
  userId: string;
  sessionTenantId: string;
  authority: NelzuriAuthority | null;
}):
  | { action: "reauthenticate"; reason: "unverified" | "inactive" | "unknown_user" }
  | { action: "authorize"; view: Extract<NelzuriSessionView, { ok: true }> } {
  if (!input.authority) return { action: "reauthenticate", reason: "unverified" };
  const view = materializeNelzuriSession(input);
  if (!view.ok) return { action: "reauthenticate", reason: view.reason };
  return { action: "authorize", view };
}

/**
 * Login que ya autenticó a la persona y pide a NELZURI el id y el Espacio.
 * No escribe la copia local. Sin confirmación no hay sesión.
 */
export function planCentralSession(input: {
  authority: NelzuriAuthority | null;
  preferredTenantId?: string | null;
}):
  | { ok: true; userId: string; tenantId: string; authority: "nelzuri" }
  | { ok: false; reason: "unverified" | "inactive" | "unknown_user" } {
  if (!input.authority) return { ok: false, reason: "unverified" };
  const view = materializeNelzuriSession({
    userId: input.authority.user.id,
    sessionTenantId: input.preferredTenantId?.trim() || "",
    authority: input.authority,
  });
  if (!view.ok) return { ok: false, reason: view.reason };
  return { ok: true, userId: view.user.id, tenantId: view.tenantId, authority: "nelzuri" };
}

/** El canje solo crea sesión si NELZURI confirma persona activa y membresía en ese Espacio. */
export function planGrowthOsSession(input: {
  exchangeOk: boolean;
  appId?: string;
  userId?: string;
  tenantId?: string;
  authority: NelzuriAuthority | null;
}): GrowthOsSessionPlan {
  const userId = input.userId?.trim() ?? "";
  const tenantId = input.tenantId?.trim() ?? "";
  if (!input.exchangeOk || input.appId !== "growth-os" || !userId || !tenantId) {
    return { ok: false, reason: "exchange" };
  }
  if (!input.authority || input.authority.user.id !== userId) {
    return { ok: false, reason: "unknown_user" };
  }
  if (input.authority.user.status !== "active") {
    return { ok: false, reason: "inactive" };
  }
  const member = input.authority.memberships.some((item) => item.tenantId === tenantId);
  if (!member) return { ok: false, reason: "no_membership" };
  return { ok: true, userId, tenantId, authority: "nelzuri" };
}

/**
 * Ruta del módulo, tomada de su ficha. El navegador no elige el destino.
 * Admisión y Asuntos Estudiantiles quedan en el Seminario. Congreso, en IPN Chile.
 */
export function institutionalModulePath(appId: string): string | null {
  ensureSpecializedCapabilities();
  if (!isSpecializedAppId(appId)) return null;
  const manifest = manifestById(appId);
  if (manifest.class !== "specialized" || manifest.contractable) return null;
  if (manifest.open.type !== "internal") return null;
  if (!manifest.open.href.startsWith("/admin/portal/")) return null;
  return manifest.open.href;
}

/**
 * El canje entra al módulo solo si NELZURI confirma la persona, el Espacio de esa ficha
 * y una puerta que el módulo ya exige. No abre Growth OS ni otro Espacio.
 */
export function planInstitutionalSession(input: {
  exchangeOk: boolean;
  appId?: string;
  userId?: string;
  tenantId?: string;
  authority: NelzuriAuthority | null;
}): GrowthOsSessionPlan {
  const userId = input.userId?.trim() ?? "";
  const tenantId = input.tenantId?.trim() ?? "";
  const appId = input.appId?.trim() ?? "";
  const path = institutionalModulePath(appId);
  if (!input.exchangeOk || !userId || !tenantId || !path || !isSpecializedAppId(appId)) {
    return { ok: false, reason: "exchange" };
  }
  const manifest = manifestById(appId);
  if (tenantId !== manifest.requiresSpaceId) return { ok: false, reason: "exchange" };
  if (!input.authority || input.authority.user.id !== userId) {
    return { ok: false, reason: "unknown_user" };
  }
  if (input.authority.user.status !== "active") return { ok: false, reason: "inactive" };
  const member = [
    ...input.authority.memberships,
    ...(input.authority.institutionalMemberships ?? []),
  ].find((item) => item.tenantId === tenantId);
  if (!member) return { ok: false, reason: "no_membership" };
  const door = manifest.door?.anyPermission ?? [];
  if (!door.some((code) => member.permissionIds.includes(code))) {
    return { ok: false, reason: "exchange" };
  }
  return { ok: true, userId, tenantId, authority: "nelzuri" };
}

function activeMemberships(
  memberships: readonly NelzuriAuthorityMembership[]
): NelzuriAuthorityMembership[] {
  return memberships.filter((item) => item.status === "active");
}

/** Cada lectura elige el Espacio que NELZURI todavía autoriza. */
export function materializeNelzuriSession(input: {
  userId: string;
  sessionTenantId: string;
  authority: NelzuriAuthority | null;
}): NelzuriSessionView {
  const userId = input.userId.trim();
  if (!input.authority || input.authority.user.id !== userId) {
    return { ok: false, reason: "unknown_user" };
  }
  if (input.authority.user.status !== "active") {
    return { ok: false, reason: "inactive" };
  }

  const growth = activeMemberships(input.authority.memberships);
  const currentId = input.sessionTenantId.trim();
  const institutional = activeMemberships(input.authority.institutionalMemberships ?? []).filter(
    (item) => item.tenantId === currentId && !growth.some((kept) => kept.tenantId === item.tenantId)
  );
  const memberships = [...growth, ...institutional];
  const tenantId = pickActiveTenantId(memberships, currentId) ?? "";
  const membership = memberships.find((item) => item.tenantId === tenantId) ?? null;
  const allowed = new Set(memberships.map((item) => item.tenantId));
  const units = (input.authority.units ?? []).filter((unit) => allowed.has(unit.tenantId));

  return {
    ok: true,
    recovered: tenantId !== currentId,
    tenantId,
    user: input.authority.user,
    membership,
    permissions: membership?.permissionIds ?? [],
    roleCodes: membership?.roleCodes ?? [],
    roleNames: membership?.roleNames ?? [],
    spaces: memberships.map((item) => ({ tenantId: item.tenantId, name: item.tenantName })),
    contractedApps: membership?.contractedApps ?? [],
    units,
  };
}

export function decideNelzuriSpaceSwitch(input: {
  requestedTenantId: string;
  memberships: readonly NelzuriAuthorityMembership[];
}): { ok: true; tenantId: string } | { ok: false; reason: "no_membership" } {
  const tenantId = input.requestedTenantId.trim();
  const allowed = activeMemberships(input.memberships).some((item) => item.tenantId === tenantId);
  if (!tenantId || !allowed) return { ok: false, reason: "no_membership" };
  return { ok: true, tenantId };
}

export function asContractedApps(ids: readonly string[]): MentorAppId[] {
  return MENTOR_APPS.filter((id) => ids.includes(id));
}

export function decideNelzuriPermission(input: {
  permission: string;
  membership: Pick<
    NelzuriAuthorityMembership,
    "permissionIds" | "authorizedApps" | "contractedApps"
  > | null;
}): { ok: true } | { ok: false; reason: "no_membership" | "no_key" | "revoked" } {
  if (!input.membership) return { ok: false, reason: "no_membership" };
  if (input.permission.startsWith("growth.")) {
    const authorized = input.membership.authorizedApps;
    const open = hasAppKey("growth-os", {
      contracted: asContractedApps(input.membership.contractedApps),
      authorizedApps: authorized == null ? null : asContractedApps(authorized),
    });
    if (!open) return { ok: false, reason: "no_key" };
  }
  if (!input.membership.permissionIds.includes(input.permission)) {
    return { ok: false, reason: "revoked" };
  }
  return { ok: true };
}
