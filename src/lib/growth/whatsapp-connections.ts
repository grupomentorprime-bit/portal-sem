/**
 * Persistencia Mongo de conexiones WhatsApp.
 * El secreto del webhook se guarda cifrado (AES-256-GCM).
 */

import "server-only";

import type { Db } from "mongodb";
import {
  ensureGrowthWhatsAppIndexes,
  type GrowthWhatsAppConnection,
  type GrowthWhatsAppConnectionStore,
  GROWTH_WHATSAPP_CONNECTIONS_COLLECTION,
} from "@/core/growth/whatsapp";
import { decryptSecret, encryptSecret } from "@/lib/crypto/secrets";
import { getDatabase } from "@/lib/mongodb";

interface GrowthWhatsAppConnectionDocument {
  _id: string;
  tenantId: string;
  instanceName: string;
  webhookSecretEncrypted: string;
  displayPhoneNumber?: string;
  linked: boolean;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Ignora documentos heredados del proveedor anterior. */
const CURRENT = { instanceName: { $type: "string" as const } };

function toConnection(
  doc: GrowthWhatsAppConnectionDocument
): GrowthWhatsAppConnection {
  return {
    _id: doc._id,
    tenantId: doc.tenantId,
    instanceName: doc.instanceName,
    webhookSecret: decryptSecret(doc.webhookSecretEncrypted),
    ...(doc.displayPhoneNumber
      ? { displayPhoneNumber: doc.displayPhoneNumber }
      : {}),
    linked: Boolean(doc.linked),
    enabled: Boolean(doc.enabled),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function toDocument(
  connection: GrowthWhatsAppConnection
): GrowthWhatsAppConnectionDocument {
  return {
    _id: connection._id,
    tenantId: connection.tenantId,
    instanceName: connection.instanceName,
    webhookSecretEncrypted: encryptSecret(connection.webhookSecret),
    ...(connection.displayPhoneNumber
      ? { displayPhoneNumber: connection.displayPhoneNumber }
      : {}),
    linked: connection.linked,
    enabled: connection.enabled,
    createdAt: connection.createdAt,
    updatedAt: connection.updatedAt,
  };
}

export function createMongoGrowthWhatsAppConnectionStore(
  db: Db
): GrowthWhatsAppConnectionStore {
  const col = db.collection<GrowthWhatsAppConnectionDocument>(
    GROWTH_WHATSAPP_CONNECTIONS_COLLECTION
  );

  return {
    async findByInstanceName(instanceName) {
      const docs = await col.find({ instanceName }).limit(2).toArray();
      return docs.length === 1 ? toConnection(docs[0]) : null;
    },

    async findByTenantId(tenantId) {
      const doc = await col.findOne({ tenantId, ...CURRENT });
      return doc ? toConnection(doc) : null;
    },

    async upsert(connection) {
      // Un documento heredado del mismo Espacio tiene otro _id.
      await col.deleteOne({
        tenantId: connection.tenantId,
        instanceName: { $exists: false },
      });
      await col.replaceOne(
        { tenantId: connection.tenantId },
        toDocument(connection),
        { upsert: true }
      );
      return connection;
    },

    async deleteByTenantId(tenantId) {
      const result = await col.deleteOne({ tenantId });
      return result.deletedCount === 1;
    },
  };
}

export async function openGrowthWhatsAppConnectionStore(options?: {
  ensureIndexes?: boolean;
}): Promise<GrowthWhatsAppConnectionStore> {
  const db = await getDatabase();
  if (options?.ensureIndexes !== false) {
    await ensureGrowthWhatsAppIndexes(db);
  }
  return createMongoGrowthWhatsAppConnectionStore(db);
}
