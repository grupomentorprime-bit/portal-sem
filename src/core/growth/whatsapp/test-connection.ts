/**
 * OT-GROWTH-MESSAGING-005 — comprobar que el WhatsApp del Espacio está vinculado.
 */

import type { GrowthWhatsAppConnectionStore } from "./connection-store";
import { applyWhatsAppLinkState } from "./connection";
import {
  createHttpEvolutionApi,
  isEvolutionApiConfigured,
  type EvolutionApiPort,
} from "./evolution-api";

export type TestGrowthWhatsAppConnectionResult =
  | { ok: true }
  | { ok: false; reason: "missing_tenant" }
  | { ok: false; reason: "not_configured" }
  | { ok: false; reason: "incomplete" }
  | { ok: false; reason: "provider_rejected" };

export async function testGrowthWhatsAppConnection(
  store: GrowthWhatsAppConnectionStore,
  input: { tenantId: string },
  api?: EvolutionApiPort
): Promise<TestGrowthWhatsAppConnectionResult> {
  const tenantId = input.tenantId?.trim();
  if (!tenantId) return { ok: false, reason: "missing_tenant" };

  const connection = await store.findByTenantId(tenantId);
  if (!connection) return { ok: false, reason: "not_configured" };

  const client = api ?? (isEvolutionApiConfigured() ? createHttpEvolutionApi() : null);
  if (!client) return { ok: false, reason: "provider_rejected" };

  const status = await client.getInstanceStatus(connection.instanceName);
  if (!status.ok) return { ok: false, reason: "provider_rejected" };

  const linked = status.exists && status.state === "open";
  await applyWhatsAppLinkState(store, connection, {
    linked,
    ownerPhone: status.exists ? status.ownerPhone : undefined,
  });
  return linked ? { ok: true } : { ok: false, reason: "incomplete" };
}
