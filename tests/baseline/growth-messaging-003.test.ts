/**
 * OT-GROWTH-MESSAGING-003 — responder WhatsApp (envío por Evolution API).
 */
import { isolatedDatabaseName, loadTestProcessEnv } from "./mongo-isolation";

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MongoClient } from "mongodb";
import {
  createMemoryGrowthEventBus,
  createMemoryGrowthMessagingStore,
  createMemoryGrowthWhatsAppConnectionStore,
  ensureGrowthConversation,
  ensureGrowthMessagingIndexes,
  GROWTH_MESSAGE_SENT_EVENT,
  parseWhatsAppRecipientFromThreadId,
  recordGrowthInboundMessage,
  sendWhatsAppReply,
  toPublicWhatsAppConnection,
  type EvolutionApiPort,
} from "../../src/core/growth";
import { migration020GrowthWhatsAppOutbound } from "../../src/core/migrations/020-growth-whatsapp-outbound";
import { MIGRATIONS } from "../../src/core/migrations/registry";
import { seedWhatsAppConnection } from "./whatsapp-fixtures";


function loadTestMongoEnv(): void {
  loadTestProcessEnv();
}

function readSrc(rel: string): string {
  return readFileSync(resolve(process.cwd(), rel), "utf8");
}

function mockApi(impl: EvolutionApiPort["sendTextMessage"]) {
  const api = {
    calls: 0,
    async sendTextMessage(input: Parameters<EvolutionApiPort["sendTextMessage"]>[0]) {
      api.calls += 1;
      return impl(input);
    },
  };
  return api;
}

async function seedSpace(opts?: { enabled?: boolean }) {
  const messaging = createMemoryGrowthMessagingStore();
  const connections = createMemoryGrowthWhatsAppConnectionStore();
  const eventBus = createMemoryGrowthEventBus();

  await seedWhatsAppConnection(connections, {
    tenantId: "space-a",
    instanceName: "pn-a",
    enabled: opts?.enabled ?? true,
  });

  const ensured = await ensureGrowthConversation(messaging, {
    tenantId: "space-a",
    personaId: "persona-1",
    channel: "whatsapp",
    externalThreadId: "pn-a:56911112222",
    now: "2026-09-07T10:00:00.000Z",
  });
  assert.equal(ensured.ok, true);
  if (!ensured.ok) throw new Error("ensure failed");

  await recordGrowthInboundMessage(messaging, {
    tenantId: "space-a",
    personaId: "persona-1",
    channel: "whatsapp",
    conversationId: ensured.conversation._id,
    body: "Hola",
    externalMessageId: "wa.in-1",
    occurredAt: "2026-09-07T12:00:00.000Z",
  });

  return {
    messaging,
    connections,
    eventBus,
    conversationId: ensured.conversation._id,
  };
}

describe("OT-GROWTH-MESSAGING-003 — destinatario", () => {
  it("parsea destinatario del hilo", () => {
    assert.equal(parseWhatsAppRecipientFromThreadId("pn-a:56911112222"), "56911112222");
    assert.equal(parseWhatsAppRecipientFromThreadId(undefined), null);
  });
});

describe("OT-GROWTH-MESSAGING-003 — envío", () => {
  it("envía, guarda saliente y mantiene la conversación", async () => {
    const { messaging, connections, eventBus, conversationId } =
      await seedSpace();
    const api = mockApi(async (input) => {
      assert.equal(input.instanceName, "pn-a");
      assert.equal(input.to, "56911112222");
      assert.equal(input.body, "Claro, te ayudo");
      return { ok: true, externalMessageId: "wa.out-1" };
    });

    const result = await sendWhatsAppReply(
      { messaging, connections, api, eventBus },
      {
        tenantId: "space-a",
        conversationId,
        body: "Claro, te ayudo",
        clientRequestId: "req-1",
        now: "2026-09-07T12:30:00.000Z",
      }
    );

    assert.equal(result.ok, true);
    if (!result.ok) throw new Error("send failed");
    assert.equal(result.duplicated, false);
    assert.equal(result.message.direction, "outbound");
    assert.equal(result.message.status, "sent");
    assert.equal(result.message.body, "Claro, te ayudo");
    assert.equal(result.message.externalMessageId, "wa.out-1");
    assert.equal(result.message.conversationId, conversationId);
    assert.equal(result.conversation.lastMessageAt, "2026-09-07T12:30:00.000Z");
    assert.equal(result.published, true);
    assert.equal(eventBus.events.length, 1);
    assert.equal(eventBus.events[0].type, GROWTH_MESSAGE_SENT_EVENT);
    assert.equal(api.calls, 1);
  });

  it("aísla por tenant: conversación de otro Espacio no envía", async () => {
    const { messaging, connections, conversationId } = await seedSpace();
    const api = mockApi(async () => ({
      ok: true,
      externalMessageId: "wa.x",
    }));

    const result = await sendWhatsAppReply(
      { messaging, connections, api },
      {
        tenantId: "space-b",
        conversationId,
        body: "Hola",
        now: "2026-09-07T12:30:00.000Z",
      }
    );
    assert.equal(result.ok, false);
    if (result.ok) throw new Error("expected fail");
    assert.equal(result.reason, "conversation_not_found");
    assert.equal(api.calls, 0);
  });

  it("El proveedor rechaza: no finge enviado y conserva fallo", async () => {
    const { messaging, connections, conversationId } = await seedSpace();
    const api = mockApi(async () => ({
      ok: false,
      code: "131026",
      message: "Message undeliverable",
    }));

    const result = await sendWhatsAppReply(
      { messaging, connections, api },
      {
        tenantId: "space-a",
        conversationId,
        body: "Reintento",
        clientRequestId: "req-fail-1",
        now: "2026-09-07T12:30:00.000Z",
      }
    );

    assert.equal(result.ok, false);
    if (result.ok) throw new Error("expected reject");
    assert.equal(result.reason, "provider_rejected");
    assert.equal(result.message.status, "failed");
    assert.equal(result.message.failureCode, "131026");
    assert.match(result.message.failureDetail ?? "", /undeliverable/i);
    assert.equal(result.message.externalMessageId, undefined);
  });

  it("reintento con mismo clientRequestId no duplica un envío exitoso", async () => {
    const { messaging, connections, conversationId } = await seedSpace();
    let seq = 0;
    const api = mockApi(async () => {
      seq += 1;
      return { ok: true, externalMessageId: `wa.out-${seq}` };
    });

    const first = await sendWhatsAppReply(
      { messaging, connections, api },
      {
        tenantId: "space-a",
        conversationId,
        body: "Primera",
        clientRequestId: "req-idem",
        now: "2026-09-07T12:30:00.000Z",
      }
    );
    assert.equal(first.ok, true);

    const second = await sendWhatsAppReply(
      { messaging, connections, api },
      {
        tenantId: "space-a",
        conversationId,
        body: "Primera otra vez",
        clientRequestId: "req-idem",
        now: "2026-09-07T12:31:00.000Z",
      }
    );
    assert.equal(second.ok, true);
    if (!second.ok || !first.ok) throw new Error("expected ok");
    assert.equal(second.duplicated, true);
    assert.equal(second.message._id, first.message._id);
    assert.equal(second.message.externalMessageId, "wa.out-1");
    assert.equal(api.calls, 1);

    const outbound = [...messaging.messages.values()].filter(
      (m) => m.direction === "outbound"
    );
    assert.equal(outbound.length, 1);
  });

  it("reintento tras fallo reutiliza el mismo mensaje y puede enviar", async () => {
    const { messaging, connections, conversationId } = await seedSpace();
    let failOnce = true;
    const api = mockApi(async () => {
      if (failOnce) {
        failOnce = false;
        return { ok: false, code: "500", message: "temporary" };
      }
      return { ok: true, externalMessageId: "wa.out-retry" };
    });

    const failed = await sendWhatsAppReply(
      { messaging, connections, api },
      {
        tenantId: "space-a",
        conversationId,
        body: "Hola",
        clientRequestId: "req-retry",
        now: "2026-09-07T12:30:00.000Z",
      }
    );
    assert.equal(failed.ok, false);

    const ok = await sendWhatsAppReply(
      { messaging, connections, api },
      {
        tenantId: "space-a",
        conversationId,
        body: "Hola",
        clientRequestId: "req-retry",
        now: "2026-09-07T12:31:00.000Z",
      }
    );
    assert.equal(ok.ok, true);
    assert.equal(failed.ok, false);
    if (!ok.ok) throw new Error("expected ok");
    if (!failed.ok && failed.reason !== "provider_rejected") {
      throw new Error("expected provider_rejected");
    }
    if (failed.ok) throw new Error("expected failed");
    assert.equal(ok.message._id, failed.message._id);
    assert.equal(ok.message.status, "sent");
    assert.equal(ok.message.externalMessageId, "wa.out-retry");
    assert.equal(api.calls, 2);

    const outbound = [...messaging.messages.values()].filter(
      (m) => m.direction === "outbound"
    );
    assert.equal(outbound.length, 1);
  });

  it("sin conexión o conexión deshabilitada → connection_unavailable", async () => {
    const missing = await seedSpace();
    await missing.connections.deleteByTenantId("space-a");
    const api = mockApi(async () => ({ ok: true, externalMessageId: "x" }));
    const r1 = await sendWhatsAppReply(
      { messaging: missing.messaging, connections: missing.connections, api },
      { tenantId: "space-a", conversationId: missing.conversationId, body: "Hola" }
    );
    assert.equal(r1.ok, false);
    if (r1.ok) throw new Error("expected unavailable");
    assert.equal(r1.reason, "connection_unavailable");

    const disabled = await seedSpace({ enabled: false });
    const r2 = await sendWhatsAppReply(
      {
        messaging: disabled.messaging,
        connections: disabled.connections,
        api,
      },
      {
        tenantId: "space-a",
        conversationId: disabled.conversationId,
        body: "Hola",
        now: "2026-09-07T12:30:00.000Z",
      }
    );
    assert.equal(r2.ok, false);
    if (r2.ok) throw new Error("expected unavailable");
    assert.equal(r2.reason, "connection_unavailable");
    assert.equal(api.calls, 0);
  });

  it("responde aunque el último mensaje entrante tenga días", async () => {
    const { messaging, connections, conversationId } = await seedSpace();
    const api = mockApi(async () => ({ ok: true, externalMessageId: "late" }));
    const result = await sendWhatsAppReply(
      { messaging, connections, api },
      { tenantId: "space-a", conversationId, body: "Hola de nuevo", now: "2026-09-12T12:00:00.000Z" }
    );
    assert.equal(result.ok, true);
    assert.equal(api.calls, 1);
  });
});

describe("OT-GROWTH-MESSAGING-003 — seguridad / frontera", () => {
  it("vista pública no expone tokens", async () => {
    const connections = createMemoryGrowthWhatsAppConnectionStore();
    const connection = await seedWhatsAppConnection(connections, {
      tenantId: "space-a",
      instanceName: "pn-a",
      webhookSecret: "secreto-xyz",
    });
    const pub = toPublicWhatsAppConnection(connection);
    assert.equal("webhookSecret" in pub, false);
    assert.equal(JSON.stringify(pub).includes("secreto-xyz"), false);
  });

  it("secretos solo servidor; API reply no loguea tokens", () => {
    const persist = readSrc("src/lib/growth/whatsapp-connections.ts");
    assert.match(persist, /webhookSecretEncrypted/);
    assert.match(persist, /encryptSecret/);

    const reply = readSrc(
      "src/app/api/growth/conversaciones/[id]/reply/route.ts"
    );
    assert.match(reply, /growth\.sales\.operate/);
    assert.match(reply, /sendWhatsAppReply/);
    assert.equal(reply.includes("console.log"), false);
    assert.equal(reply.includes("NEXT_PUBLIC"), false);
    assert.equal(reply.includes("EVOLUTION_API_KEY"), false);

    const send = readSrc("src/core/growth/whatsapp/send-reply.ts");
    assert.match(send, /GROWTH_MESSAGE_SENT_EVENT/);
    assert.equal(send.includes("bandeja"), false);
  });

  it("020-growth-whatsapp-outbound registrada", () => {
    assert.equal(
      MIGRATIONS.some((m) => m.id === "020-growth-whatsapp-outbound"),
      true
    );
    assert.equal(
      migration020GrowthWhatsAppOutbound.id,
      "020-growth-whatsapp-outbound"
    );
  });

  it("ensureGrowthMessagingIndexes incluye clientRequestId (si hay Mongo)", async () => {
    loadTestMongoEnv();
    const uri = process.env.MONGODB_URI;
    const dbName = uri ? isolatedDatabaseName(import.meta.url) : undefined;
    if (!uri || !dbName) {
      assert.ok(true);
      return;
    }
    const client = new MongoClient(uri);
    await client.connect();
    try {
      const db = client.db(dbName);
      const first = await ensureGrowthMessagingIndexes(db);
      assert.ok(
        first.results.some((r) => r.name === "tenantId_clientRequestId_unique")
      );
    } finally {
      await client.close();
    }
  });
});
