/**
 * ADR-010 §5 — índices tenant-scoped Growth Core.
 * Idempotente (createIndex / IndexOptionsConflict).
 */

import type { Collection, Db, Document } from "mongodb";
import { oncePerDatabase } from "./once-per-db";
import { ensureOptionalUniqueIndex } from "./optional-unique-index";
import { GROWTH_FUNNELS_COLLECTION } from "./funnel-types";
import {
  GROWTH_ACTIVIDADES_COLLECTION,
  GROWTH_OPORTUNIDADES_COLLECTION,
  GROWTH_PERSONAS_COLLECTION,
  GROWTH_SPACE_CONFIG_COLLECTION,
} from "./types";

export type EnsureIndexResult = "created" | "exists";

async function ensureIndex(
  collection: Collection<Document>,
  keys: Record<string, 1 | -1>,
  options: {
    name: string;
    unique?: boolean;
    sparse?: boolean;
  }
): Promise<EnsureIndexResult> {
  const fields = Object.keys(keys);
  if (options.unique && options.sparse && fields.length > 1) {
    return ensureOptionalUniqueIndex(
      collection,
      keys,
      options.name,
      fields[fields.length - 1]
    );
  }
  try {
    const indexOptions: {
      name: string;
      background: boolean;
      unique?: boolean;
      sparse?: boolean;
    } = {
      name: options.name,
      background: true,
    };
    if (options.unique) indexOptions.unique = true;
    if (options.sparse) indexOptions.sparse = true;
    await collection.createIndex(keys, indexOptions);
    return "created";
  } catch (error) {
    const code = (error as { code?: number }).code;
    if (code === 85 || code === 86) return "exists";
    throw error;
  }
}

async function ensureGrowthPersonaIndexesNow(db: Db): Promise<{
  results: Array<{ name: string; result: EnsureIndexResult }>;
}> {
  const personas = db.collection(GROWTH_PERSONAS_COLLECTION);
  const actividades = db.collection(GROWTH_ACTIVIDADES_COLLECTION);

  const specs: Array<{
    collection: typeof personas | typeof actividades;
    keys: Record<string, 1 | -1>;
    name: string;
    unique?: boolean;
    sparse?: boolean;
  }> = [
    {
      collection: personas,
      keys: { tenantId: 1, emailNormalized: 1 },
      name: "tenantId_emailNormalized_unique",
      unique: true,
      sparse: true,
    },
    {
      collection: personas,
      keys: { tenantId: 1, phoneNormalized: 1 },
      name: "tenantId_phoneNormalized_unique",
      unique: true,
      sparse: true,
    },
    {
      collection: personas,
      keys: { tenantId: 1, updatedAt: -1 },
      name: "tenantId_updatedAt",
    },
    // OT-GROWTH-ANALYTICS-IMPLEMENT-003 — Personas nuevas / Captación
    {
      collection: personas,
      keys: { tenantId: 1, createdAt: -1 },
      name: "tenantId_createdAt",
    },
    // Mínimo para idempotencia (CORE-004 ampliará el resto de actividades)
    {
      collection: actividades,
      keys: { tenantId: 1, ingestKey: 1 },
      name: "tenantId_ingestKey_unique",
      unique: true,
      sparse: true,
    },
  ];

  const results = await Promise.all(
    specs.map(async (spec) => ({
      name: spec.name,
      result: await ensureIndex(spec.collection, spec.keys, {
        name: spec.name,
        unique: spec.unique,
        sparse: spec.sparse,
      }),
    }))
  );

  return { results };
}

/** Índices OT-GROWTH-CORE-003 — oportunidades + space_config (+ actividades por oportunidad). */
async function ensureGrowthOpportunityIndexesNow(db: Db): Promise<{
  results: Array<{ name: string; result: EnsureIndexResult }>;
}> {
  const oportunidades = db.collection(GROWTH_OPORTUNIDADES_COLLECTION);
  const spaceConfigs = db.collection(GROWTH_SPACE_CONFIG_COLLECTION);
  const actividades = db.collection(GROWTH_ACTIVIDADES_COLLECTION);

  const specs: Array<{
    collection:
      | typeof oportunidades
      | typeof spaceConfigs
      | typeof actividades;
    keys: Record<string, 1 | -1>;
    name: string;
    unique?: boolean;
    sparse?: boolean;
  }> = [
    {
      collection: oportunidades,
      keys: { tenantId: 1, personaId: 1, status: 1 },
      name: "tenantId_personaId_status",
    },
    {
      collection: oportunidades,
      keys: {
        tenantId: 1,
        personaId: 1,
        typeKey: 1,
        subjectType: 1,
        subjectId: 1,
      },
      name: "tenantId_personaId_typeKey_subject",
    },
    // OT-GROWTH-ANALYTICS-IMPLEMENT-003 — cohorte / cierres / campañas periodizadas
    {
      collection: oportunidades,
      keys: { tenantId: 1, openedAt: -1 },
      name: "tenantId_openedAt",
    },
    {
      collection: oportunidades,
      keys: { tenantId: 1, status: 1, openedAt: -1 },
      name: "tenantId_status_openedAt",
    },
    {
      collection: oportunidades,
      keys: { tenantId: 1, closedAt: -1 },
      name: "tenantId_closedAt",
      sparse: true,
    },
    {
      collection: oportunidades,
      keys: { tenantId: 1, "origin.campaign": 1, openedAt: -1 },
      name: "tenantId_originCampaign_openedAt",
      sparse: true,
    },
    {
      collection: oportunidades,
      keys: { tenantId: 1, ownerUserId: 1, status: 1 },
      name: "tenantId_ownerUserId_status",
    },
    {
      collection: oportunidades,
      keys: { tenantId: 1, "nextAction.assigneeUserId": 1, status: 1 },
      name: "tenantId_nextActionAssignee_status",
    },
    {
      collection: spaceConfigs,
      keys: { tenantId: 1 },
      name: "tenantId_unique",
      unique: true,
    },
    {
      collection: actividades,
      keys: { tenantId: 1, personaId: 1, occurredAt: -1 },
      name: "tenantId_personaId_occurredAt",
    },
    {
      collection: actividades,
      keys: { tenantId: 1, oportunidadId: 1, occurredAt: -1 },
      name: "tenantId_oportunidadId_occurredAt",
    },
    // Reafirma ingestKey (idempotente si ya lo creó 013)
    {
      collection: actividades,
      keys: { tenantId: 1, ingestKey: 1 },
      name: "tenantId_ingestKey_unique",
      unique: true,
      sparse: true,
    },
  ];

  const results = await Promise.all(
    specs.map(async (spec) => ({
      name: spec.name,
      result: await ensureIndex(spec.collection, spec.keys, {
        name: spec.name,
        unique: spec.unique,
        sparse: spec.sparse,
      }),
    }))
  );

  return { results };
}

/** Índices OT-GROWTH-CORE-004 — reafirma timeline append-only (persona / oportunidad / ingestKey). */
async function ensureGrowthActivityIndexesNow(db: Db): Promise<{
  results: Array<{ name: string; result: EnsureIndexResult }>;
}> {
  const actividades = db.collection(GROWTH_ACTIVIDADES_COLLECTION);

  const specs: Array<{
    collection: typeof actividades;
    keys: Record<string, 1 | -1>;
    name: string;
    unique?: boolean;
    sparse?: boolean;
  }> = [
    {
      collection: actividades,
      keys: { tenantId: 1, personaId: 1, occurredAt: -1 },
      name: "tenantId_personaId_occurredAt",
    },
    {
      collection: actividades,
      keys: { tenantId: 1, oportunidadId: 1, occurredAt: -1 },
      name: "tenantId_oportunidadId_occurredAt",
    },
    {
      collection: actividades,
      keys: { tenantId: 1, ingestKey: 1 },
      name: "tenantId_ingestKey_unique",
      unique: true,
      sparse: true,
    },
    // OT-GROWTH-ACTIVITY-001 — feed global /admin/actividad (tenant + tiempo)
    {
      collection: actividades,
      keys: { tenantId: 1, occurredAt: -1 },
      name: "tenantId_occurredAt",
    },
  ];

  const results = await Promise.all(
    specs.map(async (spec) => ({
      name: spec.name,
      result: await ensureIndex(spec.collection, spec.keys, {
        name: spec.name,
        unique: spec.unique,
        sparse: spec.sparse,
      }),
    }))
  );

  return { results };
}

async function ensureGrowthFunnelIndexesNow(db: Db): Promise<{
  results: Array<{ name: string; result: EnsureIndexResult }>;
}> {
  const funnels = db.collection(GROWTH_FUNNELS_COLLECTION);
  const oportunidades = db.collection(GROWTH_OPORTUNIDADES_COLLECTION);
  const specs = [
    {
      collection: funnels,
      keys: { tenantId: 1, key: 1 } as Record<string, 1 | -1>,
      name: "tenantId_key_unique",
      unique: true,
    },
    {
      collection: oportunidades,
      keys: { tenantId: 1, funnelKey: 1, status: 1 } as Record<string, 1 | -1>,
      name: "tenantId_funnelKey_status",
    },
  ];
  const results = await Promise.all(
    specs.map(async (spec) => ({
      name: spec.name,
      result: await ensureIndex(spec.collection, spec.keys, {
        name: spec.name,
        unique: spec.unique,
      }),
    }))
  );
  return { results };
}

export function ensureGrowthFunnelIndexes(db: Db) {
  return oncePerDatabase(db, "growth-funnels-v1", () => ensureGrowthFunnelIndexesNow(db));
}

export function ensureGrowthPersonaIndexes(db: Db) {
  return oncePerDatabase(db, "growth-personas", () => ensureGrowthPersonaIndexesNow(db));
}

export function ensureGrowthOpportunityIndexes(db: Db) {
  return oncePerDatabase(db, "growth-opportunities-v2", () =>
    ensureGrowthOpportunityIndexesNow(db)
  );
}

export function ensureGrowthActivityIndexes(db: Db) {
  return oncePerDatabase(db, "growth-activities", () => ensureGrowthActivityIndexesNow(db));
}

/** Personas + Oportunidades + Actividades (ensure completo del núcleo actual). */
export async function ensureGrowthCoreIndexes(db: Db): Promise<{
  results: Array<{ name: string; result: EnsureIndexResult }>;
}> {
  const a = await ensureGrowthPersonaIndexes(db);
  const b = await ensureGrowthOpportunityIndexes(db);
  const c = await ensureGrowthActivityIndexes(db);
  return { results: [...a.results, ...b.results, ...c.results] };
}
