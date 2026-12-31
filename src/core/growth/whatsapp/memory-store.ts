/**
 * Conexiones WhatsApp en memoria (tests).
 */

import type { GrowthWhatsAppConnectionStore } from "./connection-store";
import type { GrowthWhatsAppConnection } from "./types";

export function createMemoryGrowthWhatsAppConnectionStore(): GrowthWhatsAppConnectionStore & {
  connections: Map<string, GrowthWhatsAppConnection>;
} {
  const connections = new Map<string, GrowthWhatsAppConnection>();

  return {
    connections,

    async findByInstanceName(instanceName) {
      const matches = [...connections.values()].filter(
        (c) => c.instanceName === instanceName
      );
      return matches.length === 1 ? structuredClone(matches[0]) : null;
    },

    async findByTenantId(tenantId) {
      const found = connections.get(tenantId);
      return found ? structuredClone(found) : null;
    },

    async upsert(connection) {
      connections.set(connection.tenantId, structuredClone(connection));
      return structuredClone(connection);
    },

    async deleteByTenantId(tenantId) {
      return connections.delete(tenantId);
    },
  };
}
