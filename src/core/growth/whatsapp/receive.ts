/**
 * OT-GROWTH-MESSAGING-002 / E2E-FIX-002 — webhook POST: autenticar, Persona,
 * Oportunidad comercial (open/reuse), Conversación vinculada, inbound.
 * Reutiliza upsertGrowthPersona + openGrowthOpportunity + recordGrowthInboundMessage.
 * Sin segundo pipeline ni automatización especial WhatsApp.
 */

import type { GrowthEventBusPort } from "../event-bus-port";
import type { GrowthFunnelDirectory } from "../funnel-directory";
import { isGrowthOpportunityFinalStatus } from "../opportunity-definition";
import { openGrowthOpportunity } from "../open-opportunity";
import type { GrowthOpportunityStore } from "../opportunity-store";
import type { GrowthOpportunityWorkflowPort } from "../opportunity-workflow-port";
import {
  recordGrowthInboundMessage,
  type RecordGrowthInboundMessageResult,
} from "../messaging/record-inbound-message";
import type { GrowthMessagingStore } from "../messaging/store";
import { upsertGrowthPersona } from "../upsert-persona";
import type { GrowthPersonaStore } from "../store";
import { applyWhatsAppLinkState } from "./connection";
import type { GrowthWhatsAppConnectionStore } from "./connection-store";
import { verifyWhatsAppWebhookSecret } from "./crypto";
import {
  extractWhatsAppConnectionUpdate,
  extractWhatsAppInboundMessages,
  occurredAtFromWhatsAppTimestamp,
  readWhatsAppWebhookInstance,
} from "./parse";
import {
  GROWTH_WHATSAPP_CHANNEL,
  GROWTH_WHATSAPP_OPPORTUNITY_TYPE_KEY,
  GROWTH_WHATSAPP_SOURCE_COLLECTION,
  type WhatsAppInboundExtracted,
} from "./types";

export interface ReceiveWhatsAppWebhookInput {
  rawBody: string;
  secretHeader?: string | null;
  now?: string;
}

export interface ReceiveWhatsAppWebhookDeps {
  connections: GrowthWhatsAppConnectionStore;
  personas: GrowthPersonaStore;
  messaging: GrowthMessagingStore;
  /** Cableado comercial (E2E-FIX-002). Sin ellos → solo Persona + Conversación. */
  oportunidades?: GrowthOpportunityStore;
  workflow?: GrowthOpportunityWorkflowPort;
  eventBus?: GrowthEventBusPort;
  /** Resuelve el embudo predeterminado del Espacio en altas sin embudo explícito. */
  funnels?: GrowthFunnelDirectory;
  /**
   * Fail-soft: se invoca al resolver el Espacio, antes de abrir Oportunidad
   * (p. ej. ensure del playbook H1). Errores no deben tumbar el inbound.
   */
  onTenantResolved?: (tenantId: string) => Promise<void>;
}

export type ReceiveWhatsAppWebhookResult =
  | {
      ok: true;
      httpStatus: 200;
      processed: WhatsAppReceiveItem[];
      ignored: number;
    }
  | { ok: false; httpStatus: 400; reason: "invalid_payload" }
  | { ok: false; httpStatus: 403; reason: "invalid_secret" }
  | { ok: false; httpStatus: 403; reason: "unknown_instance" };

export interface WhatsAppReceiveItem {
  messageId: string;
  tenantId: string;
  personaId: string;
  personaCreated: boolean;
  conversationCreated: boolean;
  duplicated: boolean;
  published: boolean;
  oportunidadId?: string;
  opportunityCreated?: boolean;
  opportunityReused?: boolean;
  inbound: RecordGrowthInboundMessageResult;
}

function parseJsonPayload(rawBody: string): unknown | null {
  try {
    return JSON.parse(rawBody) as unknown;
  } catch {
    return null;
  }
}

async function resolvePersonaForInbound(
  personas: GrowthPersonaStore,
  extracted: WhatsAppInboundExtracted,
  tenantId: string,
  now: string
): Promise<
  | { ok: true; personaId: string; created: boolean }
  | { ok: false }
> {
  const result = await upsertGrowthPersona(personas, {
    tenantId,
    phone: extracted.from,
    displayName: extracted.profileName,
    origin: {
      kind: "unknown",
      channel: GROWTH_WHATSAPP_CHANNEL,
      sourceCollection: GROWTH_WHATSAPP_SOURCE_COLLECTION,
      sourceId: `${extracted.instanceName}:${extracted.from}`,
    },
    sourceCollection: GROWTH_WHATSAPP_SOURCE_COLLECTION,
    sourceId: extracted.messageId,
    now,
  });

  if (!result.ok) return { ok: false };
  return {
    ok: true,
    personaId: result.persona._id,
    created: result.outcome === "created",
  };
}

function whatsappThreadId(extracted: WhatsAppInboundExtracted): string {
  return `${extracted.instanceName}:${extracted.from}`;
}

/**
 * Resuelve Oportunidad comercial para el inbound WhatsApp.
 * 1) Si el hilo ya apunta a una opp abierta → reutilizarla.
 * 2) Si no → openGrowthOpportunity (inquiry / none) con reglas existentes
 *    (reusa compatible no final; crea si la previa está won/lost/handed_off/archived).
 */
async function resolveOpportunityForInbound(
  deps: {
    oportunidades: GrowthOpportunityStore;
    workflow: GrowthOpportunityWorkflowPort;
    messaging: GrowthMessagingStore;
    eventBus?: GrowthEventBusPort;
    funnels?: GrowthFunnelDirectory;
  },
  input: {
    tenantId: string;
    personaId: string;
    extracted: WhatsAppInboundExtracted;
    now: string;
  }
): Promise<
  | { ok: true; oportunidadId: string; created: boolean; reused: boolean }
  | { ok: false }
> {
  const externalThreadId = whatsappThreadId(input.extracted);

  const existingConv =
    (await deps.messaging.findConversationByExternalThread({
      tenantId: input.tenantId,
      channel: GROWTH_WHATSAPP_CHANNEL,
      externalThreadId,
    })) ??
    (await deps.messaging.findOpenConversationByPersonaChannel({
      tenantId: input.tenantId,
      personaId: input.personaId,
      channel: GROWTH_WHATSAPP_CHANNEL,
    }));

  if (existingConv?.oportunidadId) {
    const linked = await deps.oportunidades.findById(
      input.tenantId,
      existingConv.oportunidadId
    );
    if (linked && !isGrowthOpportunityFinalStatus(linked.status)) {
      return {
        ok: true,
        oportunidadId: linked._id,
        created: false,
        reused: true,
      };
    }
  }

  const opened = await openGrowthOpportunity(
    deps.oportunidades,
    deps.workflow,
    {
      tenantId: input.tenantId,
      personaId: input.personaId,
      typeKey: GROWTH_WHATSAPP_OPPORTUNITY_TYPE_KEY,
      subjectType: "none",
      origin: {
        kind: "unknown",
        channel: GROWTH_WHATSAPP_CHANNEL,
        sourceCollection: GROWTH_WHATSAPP_SOURCE_COLLECTION,
        sourceId: externalThreadId,
      },
      sourceCollection: GROWTH_WHATSAPP_SOURCE_COLLECTION,
      sourceId: input.extracted.messageId,
      now: input.now,
      eventBus: deps.eventBus,
      funnelDirectory: deps.funnels,
    }
  );

  if (!opened.ok) return { ok: false };
  return {
    ok: true,
    oportunidadId: opened.oportunidad._id,
    created: opened.outcome === "created",
    reused: opened.outcome === "reused",
  };
}

/**
 * Autentica el webhook, resuelve Espacio por instancia, Persona por teléfono,
 * abre/reutiliza Oportunidad comercial, vincula Conversación y registra inbound.
 */
export async function receiveWhatsAppWebhook(
  deps: ReceiveWhatsAppWebhookDeps,
  input: ReceiveWhatsAppWebhookInput
): Promise<ReceiveWhatsAppWebhookResult> {
  const rawBody = input.rawBody;
  if (!rawBody?.trim()) {
    return { ok: false, httpStatus: 400, reason: "invalid_payload" };
  }

  const payload = parseJsonPayload(rawBody);
  if (payload == null || typeof payload !== "object") {
    return { ok: false, httpStatus: 400, reason: "invalid_payload" };
  }

  const instanceName = readWhatsAppWebhookInstance(payload);
  if (!instanceName) {
    return { ok: false, httpStatus: 400, reason: "invalid_payload" };
  }

  const found = await deps.connections.findByInstanceName(instanceName);
  if (!found) {
    return { ok: false, httpStatus: 403, reason: "unknown_instance" };
  }
  if (!verifyWhatsAppWebhookSecret(input.secretHeader, found.webhookSecret)) {
    return { ok: false, httpStatus: 403, reason: "invalid_secret" };
  }

  const now = input.now ?? new Date().toISOString();
  const update = extractWhatsAppConnectionUpdate(payload);
  if (update) {
    await applyWhatsAppLinkState(deps.connections, found, update, now);
    return { ok: true, httpStatus: 200, processed: [], ignored: 0 };
  }

  const messages = extractWhatsAppInboundMessages(payload);
  if (messages.length === 0) {
    return { ok: true, httpStatus: 200, processed: [], ignored: 0 };
  }
  if (!found.enabled) {
    return { ok: true, httpStatus: 200, processed: [], ignored: messages.length };
  }

  const connection = await applyWhatsAppLinkState(
    deps.connections,
    found,
    { linked: true },
    now
  );
  const processed: WhatsAppReceiveItem[] = [];
  let ignored = 0;
  const commercial =
    deps.oportunidades && deps.workflow
      ? {
          oportunidades: deps.oportunidades,
          workflow: deps.workflow,
          funnels: deps.funnels,
        }
      : null;

  for (const extracted of messages) {
    if (deps.onTenantResolved) {
      try {
        await deps.onTenantResolved(connection.tenantId);
      } catch {
        // Fail-soft: inbound y Oportunidad siguen.
      }
    }

    const persona = await resolvePersonaForInbound(
      deps.personas,
      extracted,
      connection.tenantId,
      now
    );
    if (!persona.ok) {
      ignored += 1;
      continue;
    }

    let oportunidadId: string | undefined;
    let opportunityCreated: boolean | undefined;
    let opportunityReused: boolean | undefined;

    if (commercial) {
      const opportunity = await resolveOpportunityForInbound(
        {
          ...commercial,
          messaging: deps.messaging,
          eventBus: deps.eventBus,
          funnels: commercial.funnels,
        },
        {
          tenantId: connection.tenantId,
          personaId: persona.personaId,
          extracted,
          now,
        }
      );
      if (opportunity.ok) {
        oportunidadId = opportunity.oportunidadId;
        opportunityCreated = opportunity.created;
        opportunityReused = opportunity.reused;
      }
      // Fail-soft: si no hay opp, el mensaje igual entra al hilo.
    }

    const inbound = await recordGrowthInboundMessage(
      deps.messaging,
      {
        tenantId: connection.tenantId,
        personaId: persona.personaId,
        channel: GROWTH_WHATSAPP_CHANNEL,
        body: extracted.body,
        externalMessageId: extracted.messageId,
        externalThreadId: whatsappThreadId(extracted),
        ...(oportunidadId ? { oportunidadId } : {}),
        occurredAt: occurredAtFromWhatsAppTimestamp(extracted.timestamp, now),
      },
      { eventBus: deps.eventBus }
    );

    if (!inbound.ok) {
      ignored += 1;
      continue;
    }

    processed.push({
      messageId: extracted.messageId,
      tenantId: connection.tenantId,
      personaId: persona.personaId,
      personaCreated: persona.created,
      conversationCreated: inbound.conversationCreated,
      duplicated: inbound.duplicated,
      published: inbound.published,
      ...(oportunidadId
        ? {
            oportunidadId,
            opportunityCreated,
            opportunityReused,
          }
        : {}),
      inbound,
    });
  }

  return { ok: true, httpStatus: 200, processed, ignored };
}
