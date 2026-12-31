/**
 * Ciclo de vida de la conexión WhatsApp de un Espacio con Evolution API.
 */

import { ObjectId } from "mongodb";
import { normalizeChilePhone } from "@/lib/experience/forms/phone-chile";
import type { GrowthWhatsAppConnectionStore } from "./connection-store";
import { createWhatsAppWebhookSecret, whatsAppInstanceNameForTenant } from "./crypto";
import {
  createHttpEvolutionApi,
  isEvolutionApiConfigured,
  resolveWhatsAppWebhookUrl,
  type EvolutionApiPort,
  type EvolutionInstanceStatusResult,
} from "./evolution-api";
import type { GrowthWhatsAppConnection } from "./types";

export interface WhatsAppConnectionDeps {
  store: GrowthWhatsAppConnectionStore;
  api?: EvolutionApiPort;
  webhookUrl?: string;
  now?: string;
}

function resolveApi(deps: WhatsAppConnectionDeps): EvolutionApiPort | null {
  if (deps.api) return deps.api;
  return isEvolutionApiConfigured() ? createHttpEvolutionApi() : null;
}

export function toDisplayPhoneNumber(digits: string | undefined): string | undefined {
  const clean = digits?.replace(/\D/g, "");
  if (!clean) return undefined;
  if (clean.startsWith("56")) {
    const chile = normalizeChilePhone(clean);
    if (chile) return chile;
  }
  return `+${clean}`;
}

export async function applyWhatsAppLinkState(
  store: GrowthWhatsAppConnectionStore,
  connection: GrowthWhatsAppConnection,
  next: { linked: boolean; ownerPhone?: string },
  now: string = new Date().toISOString()
): Promise<GrowthWhatsAppConnection> {
  const displayPhoneNumber =
    (next.linked ? toDisplayPhoneNumber(next.ownerPhone) : undefined) ??
    connection.displayPhoneNumber;
  if (
    connection.linked === next.linked &&
    connection.displayPhoneNumber === displayPhoneNumber
  ) {
    return connection;
  }
  return store.upsert({
    ...connection,
    linked: next.linked,
    ...(displayPhoneNumber ? { displayPhoneNumber } : {}),
    updatedAt: now,
  });
}

async function syncFromStatus(
  store: GrowthWhatsAppConnectionStore,
  connection: GrowthWhatsAppConnection,
  status: EvolutionInstanceStatusResult,
  now?: string
): Promise<GrowthWhatsAppConnection> {
  if (!status.ok) return connection;
  if (!status.exists) {
    return applyWhatsAppLinkState(store, connection, { linked: false }, now);
  }
  return applyWhatsAppLinkState(
    store,
    connection,
    { linked: status.state === "open", ownerPhone: status.ownerPhone },
    now
  );
}

/** Lee la conexión del Espacio y la actualiza con el estado real de la instancia. */
export async function syncWhatsAppConnection(
  deps: WhatsAppConnectionDeps,
  tenantId: string
): Promise<GrowthWhatsAppConnection | null> {
  const connection = await deps.store.findByTenantId(tenantId);
  if (!connection) return null;
  const api = resolveApi(deps);
  if (!api) return connection;
  const status = await api.getInstanceStatus(connection.instanceName);
  return syncFromStatus(deps.store, connection, status, deps.now);
}

export type ConnectWhatsAppResult =
  | { ok: true; connection: GrowthWhatsAppConnection; qrCode: string | null }
  | { ok: false; reason: "missing_tenant" | "not_configured" | "provider_error" };

/** Crea o reutiliza la instancia del Espacio y entrega el QR para vincular el teléfono. */
export async function connectWhatsApp(
  deps: WhatsAppConnectionDeps,
  tenantIdInput: string
): Promise<ConnectWhatsAppResult> {
  const tenantId = tenantIdInput?.trim();
  if (!tenantId) return { ok: false, reason: "missing_tenant" };
  const api = resolveApi(deps);
  if (!api) return { ok: false, reason: "not_configured" };

  const now = deps.now ?? new Date().toISOString();
  const existing = await deps.store.findByTenantId(tenantId);
  const connection: GrowthWhatsAppConnection = existing ?? {
    _id: new ObjectId().toString(),
    tenantId,
    instanceName: whatsAppInstanceNameForTenant(tenantId),
    webhookSecret: createWhatsAppWebhookSecret(),
    linked: false,
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };

  const fail = async (): Promise<ConnectWhatsAppResult> => {
    if (!existing) await deps.store.deleteByTenantId(tenantId);
    return { ok: false, reason: "provider_error" };
  };

  let status = await api.getInstanceStatus(connection.instanceName);
  if (!status.ok) return { ok: false, reason: "provider_error" };

  if (!status.exists) {
    const created = await api.createInstance(connection.instanceName);
    if (!created.ok) return { ok: false, reason: "provider_error" };
    status = { ok: true, exists: true, state: "close" };
  }

  // Guardar antes de activar el webhook para poder autenticar los primeros eventos.
  if (!existing) await deps.store.upsert(connection);

  const webhook = await api.setWebhook({
    instanceName: connection.instanceName,
    url: deps.webhookUrl ?? resolveWhatsAppWebhookUrl(),
    secret: connection.webhookSecret,
  });
  if (!webhook.ok) return fail();

  if (status.state === "open") {
    const synced = await syncFromStatus(deps.store, connection, status, now);
    return { ok: true, connection: synced, qrCode: null };
  }

  const qr = await api.connectInstance(connection.instanceName);
  if (!qr.ok) return fail();
  if (qr.state === "open") {
    const latest = await api.getInstanceStatus(connection.instanceName);
    const synced = await syncFromStatus(deps.store, connection, latest, now);
    return { ok: true, connection: synced, qrCode: null };
  }

  const synced = await applyWhatsAppLinkState(
    deps.store,
    connection,
    { linked: false },
    now
  );
  return { ok: true, connection: synced, qrCode: qr.qrCode };
}

export async function setWhatsAppConnectionEnabled(
  store: GrowthWhatsAppConnectionStore,
  input: { tenantId: string; enabled: boolean; now?: string }
): Promise<GrowthWhatsAppConnection | null> {
  const connection = await store.findByTenantId(input.tenantId);
  if (!connection) return null;
  return store.upsert({
    ...connection,
    enabled: input.enabled,
    updatedAt: input.now ?? new Date().toISOString(),
  });
}

export type DisconnectWhatsAppConnectionResult =
  | { ok: true; connection: GrowthWhatsAppConnection }
  | { ok: false; reason: "not_found" | "provider_error" };

export async function disconnectWhatsAppConnection(
  deps: WhatsAppConnectionDeps,
  tenantId: string
): Promise<DisconnectWhatsAppConnectionResult> {
  const connection = await deps.store.findByTenantId(tenantId);
  if (!connection) return { ok: false, reason: "not_found" };

  const api = resolveApi(deps);
  if (api) {
    const removed = await api.deleteInstance(connection.instanceName);
    if (!removed.ok) return { ok: false, reason: "provider_error" };
  }
  await deps.store.deleteByTenantId(tenantId);
  return { ok: true, connection };
}
