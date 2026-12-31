/**
 * Webhook de Evolution API: recepción de mensajes y estado de la conexión.
 * Público. Cada instancia se autentica con su propio secreto.
 */

import { NextResponse } from "next/server";
import {
  openGrowthMessagingStore,
  openGrowthOpportunityStore,
  openGrowthPersonaStore,
  receiveWhatsAppWebhook,
  WHATSAPP_WEBHOOK_SECRET_HEADER,
} from "@/core/growth";
import {
  createMongoGrowthAutomationStore,
  ensureGrowthAutomationIndexes,
  ensureGrowthStartupNextActionAutomation,
} from "@/core/growth/automations";
import { publicInternalError } from "@/core/security/public-error";
import { createGrowthEventBusAdapter } from "@/lib/growth/event-bus";
import { openGrowthFunnelDirectory } from "@/core/growth/funnel-mongo";
import { createMongoGrowthOpportunityWorkflow } from "@/lib/growth/opportunity-workflow";
import { openGrowthWhatsAppConnectionStore } from "@/lib/growth/whatsapp-connections";
import { getDatabase } from "@/lib/mongodb";

export const runtime = "nodejs";

async function ensureStartupNextActionAutomationSafe(
  db: Awaited<ReturnType<typeof getDatabase>>,
  tenantId: string
): Promise<void> {
  try {
    await ensureGrowthAutomationIndexes(db);
    await ensureGrowthStartupNextActionAutomation(
      createMongoGrowthAutomationStore(db),
      tenantId
    );
  } catch (error) {
    console.error(
      "[Growth WhatsApp] startup nextAction ensure failed (inbound continues)",
      tenantId,
      error instanceof Error ? error.message : error
    );
  }
}

export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    const secretHeader = request.headers.get(WHATSAPP_WEBHOOK_SECRET_HEADER);
    if (!secretHeader) {
      return NextResponse.json({ ok: false }, { status: 403 });
    }

    const db = await getDatabase();
    const ensuredTenants = new Set<string>();
    const [connections, personas, messaging, oportunidades] = await Promise.all(
      [
        openGrowthWhatsAppConnectionStore(),
        openGrowthPersonaStore(db),
        openGrowthMessagingStore(db),
        openGrowthOpportunityStore(db),
      ]
    );

    const result = await receiveWhatsAppWebhook(
      {
        connections,
        personas,
        messaging,
        oportunidades,
        workflow: createMongoGrowthOpportunityWorkflow(),
        eventBus: createGrowthEventBusAdapter(),
        funnels: await openGrowthFunnelDirectory(db),
        async onTenantResolved(tenantId) {
          if (ensuredTenants.has(tenantId)) return;
          ensuredTenants.add(tenantId);
          await ensureStartupNextActionAutomationSafe(db, tenantId);
          const { ensureLiveGrowthFunnels } = await import("@/lib/growth/funnels-live");
          await ensureLiveGrowthFunnels(tenantId);
        },
      },
      { rawBody, secretHeader }
    );

    if (!result.ok) {
      console.error(
        "[Growth WhatsApp] inbound rejected",
        result.reason,
        result.httpStatus
      );
      return NextResponse.json(
        { ok: false },
        { status: result.httpStatus }
      );
    }

    if (result.processed.length === 0 && result.ignored > 0) {
      console.error(
        "[Growth WhatsApp] inbound received but nothing persisted",
        `ignored=${result.ignored}`
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return publicInternalError("whatsapp-webhook-inbound", error);
  }
}
