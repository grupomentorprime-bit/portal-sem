/**
 * Puerto de conexiones WhatsApp (inyectable).
 */

import type { GrowthWhatsAppConnection } from "./types";

export interface GrowthWhatsAppConnectionStore {
  /** Una instancia de Evolution pertenece a un solo Espacio. */
  findByInstanceName(instanceName: string): Promise<GrowthWhatsAppConnection | null>;

  findByTenantId(tenantId: string): Promise<GrowthWhatsAppConnection | null>;

  upsert(
    connection: GrowthWhatsAppConnection
  ): Promise<GrowthWhatsAppConnection>;

  deleteByTenantId(tenantId: string): Promise<boolean>;
}
