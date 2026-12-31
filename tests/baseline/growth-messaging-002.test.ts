/**
 * OT-GROWTH-MESSAGING-002 — webhook WhatsApp de Evolution API → Conversaciones.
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
  createMemoryGrowthPersonaStore,
  createMemoryGrowthWhatsAppConnectionStore,
  ensureGrowthWhatsAppIndexes,
  extractWhatsAppInboundMessages,
  GROWTH_MESSAGE_RECEIVED_EVENT,
  GROWTH_WHATSAPP_CONNECTIONS_COLLECTION,
  receiveWhatsAppWebhook,
  toPublicWhatsAppConnection,
  upsertGrowthPersona,
} from "../../src/core/growth";
import { migration019GrowthWhatsApp } from "../../src/core/migrations/019-growth-whatsapp";
import { MIGRATIONS } from "../../src/core/migrations/registry";
import { seedWhatsAppConnection, whatsappTextPayload } from "./whatsapp-fixtures";


function loadTestMongoEnv(): void {
  loadTestProcessEnv();
}

function readSrc(rel: string): string {
  return readFileSync(resolve(process.cwd(), rel), "utf8");
}

async function seedConnection(tenantId: string, instanceName: string, webhookSecret: string) {
  const connections = createMemoryGrowthWhatsAppConnectionStore();
  await seedWhatsAppConnection(connections, { tenantId, instanceName, webhookSecret });
  return connections;
}

type MutablePayload = {
  data: { key: Record<string, unknown>; message: Record<string, unknown> };
};

describe("OT-GROWTH-MESSAGING-002 — parseo Evolution API", () => {
  it("extrae texto e ignora mensajes propios, grupos y otros eventos", () => {
    const base = { instanceName: "wa-a", from: "56911112222", messageId: "m.1", body: "Hola, quiero info" };
    const messages = extractWhatsAppInboundMessages(whatsappTextPayload({ ...base, profileName: "Ana Pérez" }));
    assert.equal(messages.length, 1);
    assert.equal(messages[0].from, "56911112222");
    assert.equal(messages[0].body, "Hola, quiero info");
    assert.equal(messages[0].messageId, "m.1");
    assert.equal(messages[0].profileName, "Ana Pérez");

    assert.equal(extractWhatsAppInboundMessages(whatsappTextPayload({ ...base, fromMe: true })).length, 0);
    assert.equal(extractWhatsAppInboundMessages({ event: "messages.update", instance: "wa-a", data: {} }).length, 0);

    const group = whatsappTextPayload(base) as MutablePayload;
    group.data.key.remoteJid = "120363000000@g.us";
    assert.equal(extractWhatsAppInboundMessages(group).length, 0);
  });

  it("resuelve remitentes @lid y mensajes de texto extendido", () => {
    const payload = whatsappTextPayload({ instanceName: "wa-a", from: "56911112222", messageId: "m.2", body: "x" }) as MutablePayload;
    payload.data.key.remoteJid = "123456789@lid";
    payload.data.key.remoteJidAlt = "56911112222@s.whatsapp.net";
    payload.data.message = { extendedTextMessage: { text: "hola" } };
    const messages = extractWhatsAppInboundMessages(payload);
    assert.equal(messages[0].from, "56911112222");
    assert.equal(messages[0].body, "hola");

    payload.data.message = { imageMessage: {} };
    assert.equal(extractWhatsAppInboundMessages(payload)[0].body, "[imagen]");
  });
});

describe("OT-GROWTH-MESSAGING-002 — inbound", () => {
  it("mensaje de Persona existente entra a la conversación y publica GrowthMessageReceived", async () => {
    const connections = await seedConnection("space-a", "pn-a", "app-secret-a");
    const personas = createMemoryGrowthPersonaStore();
    const messaging = createMemoryGrowthMessagingStore();
    const bus = createMemoryGrowthEventBus();

    const seeded = await upsertGrowthPersona(personas, {
      tenantId: "space-a",
      email: "ana@example.com",
      phone: "+56 9 1111 2222",
      displayName: "Ana Pérez",
      origin: {
        kind: "form",
        channel: "contact",
        sourceCollection: "test",
        sourceId: "form-1",
      },
      now: "2026-09-01T10:00:00.000Z",
    });
    assert.equal(seeded.ok, true);
    if (!seeded.ok) throw new Error("persona seed failed");
    const originKind = seeded.persona.origin.kind;

    const payload = whatsappTextPayload({
      instanceName: "pn-a",
      from: "56911112222",
      messageId: "wa.existing-1",
      body: "Hola, sigo interesada",
    });
    const rawBody = JSON.stringify(payload);
    const result = await receiveWhatsAppWebhook(
      { connections, personas, messaging, eventBus: bus },
      {
        rawBody,
        secretHeader: "app-secret-a",
        now: "2026-09-07T21:00:00.000Z",
      }
    );

    assert.equal(result.ok, true);
    if (!result.ok) throw new Error("receive failed");
    assert.equal(result.processed.length, 1);
    assert.equal(result.processed[0].personaCreated, false);
    assert.equal(result.processed[0].personaId, seeded.persona._id);
    assert.equal(result.processed[0].conversationCreated, true);
    assert.equal(result.processed[0].published, true);
    assert.equal(personas.personas.size, 1);
    assert.equal(messaging.messages.size, 1);
    assert.equal(bus.events.length, 1);
    assert.equal(bus.events[0].type, GROWTH_MESSAGE_RECEIVED_EVENT);
    assert.equal(bus.events[0].tenantId, "space-a");
    assert.equal(bus.events[0].payload?.channel, "whatsapp");
    assert.equal(bus.events[0].payload?.externalMessageId, "wa.existing-1");
    const rematch = await personas.findById("space-a", seeded.persona._id);
    assert.equal(rematch?.origin.kind, originKind);
  });

  it("teléfono nuevo crea Persona con el mecanismo existente y reutiliza conversación", async () => {
    const connections = await seedConnection("space-a", "pn-a", "app-secret-a");
    const personas = createMemoryGrowthPersonaStore();
    const messaging = createMemoryGrowthMessagingStore();
    const bus = createMemoryGrowthEventBus();

    const firstPayload = whatsappTextPayload({
      instanceName: "pn-a",
      from: "56988887777",
      messageId: "wa.new-1",
      body: "Primera vez",
      profileName: "Luis Soto",
    });
    const firstRaw = JSON.stringify(firstPayload);
    const first = await receiveWhatsAppWebhook(
      { connections, personas, messaging, eventBus: bus },
      {
        rawBody: firstRaw,
        secretHeader: "app-secret-a",
        now: "2026-09-07T21:10:00.000Z",
      }
    );
    assert.equal(first.ok, true);
    if (!first.ok) throw new Error("first failed");
    assert.equal(first.processed[0].personaCreated, true);
    assert.equal(first.processed[0].conversationCreated, true);
    assert.equal(personas.personas.size, 1);
    const persona = [...personas.personas.values()][0];
    assert.equal(persona.displayName, "Luis Soto");
    assert.equal(persona.origin.kind, "unknown");
    assert.equal(persona.origin.channel, "whatsapp");
    assert.equal(persona.origin.sourceCollection, "whatsapp");

    const secondPayload = whatsappTextPayload({
      instanceName: "pn-a",
      from: "56988887777",
      messageId: "wa.new-2",
      body: "Segundo mensaje",
    });
    const secondRaw = JSON.stringify(secondPayload);
    const second = await receiveWhatsAppWebhook(
      { connections, personas, messaging, eventBus: bus },
      {
        rawBody: secondRaw,
        secretHeader: "app-secret-a",
        now: "2026-09-07T21:11:00.000Z",
      }
    );
    assert.equal(second.ok, true);
    if (!second.ok) throw new Error("second failed");
    assert.equal(second.processed[0].personaCreated, false);
    assert.equal(second.processed[0].conversationCreated, false);
    assert.equal(second.processed[0].personaId, persona._id);
    assert.equal(messaging.conversations.size, 1);
    assert.equal(messaging.messages.size, 2);
    assert.equal(personas.personas.size, 1);
  });

  it("reintento con el mismo id no duplica ni republica", async () => {
    const connections = await seedConnection("space-a", "pn-a", "app-secret-a");
    const personas = createMemoryGrowthPersonaStore();
    const messaging = createMemoryGrowthMessagingStore();
    const bus = createMemoryGrowthEventBus();

    const payload = whatsappTextPayload({
      instanceName: "pn-a",
      from: "56977776666",
      messageId: "wa.retry-1",
      body: "único",
    });
    const rawBody = JSON.stringify(payload);
    const header = "app-secret-a";

    const first = await receiveWhatsAppWebhook(
      { connections, personas, messaging, eventBus: bus },
      { rawBody, secretHeader: header }
    );
    const retry = await receiveWhatsAppWebhook(
      { connections, personas, messaging, eventBus: bus },
      { rawBody, secretHeader: header }
    );

    assert.equal(first.ok && retry.ok, true);
    if (!first.ok || !retry.ok) throw new Error("retry failed");
    assert.equal(retry.processed[0].duplicated, true);
    assert.equal(retry.processed[0].published, false);
    assert.equal(messaging.messages.size, 1);
    assert.equal(bus.events.length, 1);
  });

  it("aisla dos Espacios: un número conectado solo resuelve el suyo", async () => {
    const connections = createMemoryGrowthWhatsAppConnectionStore();
    await seedWhatsAppConnection(connections, { tenantId: "space-a", instanceName: "pn-a", webhookSecret: "app-secret-a" });
    await seedWhatsAppConnection(connections, { tenantId: "space-b", instanceName: "pn-b", webhookSecret: "app-secret-b" });

    const personas = createMemoryGrowthPersonaStore();
    const messaging = createMemoryGrowthMessagingStore();
    const bus = createMemoryGrowthEventBus();

    const payloadA = whatsappTextPayload({
      instanceName: "pn-a",
      from: "56911110001",
      messageId: "wa.iso-a",
      body: "mensaje A",
    });
    const rawA = JSON.stringify(payloadA);
    const recvA = await receiveWhatsAppWebhook(
      { connections, personas, messaging, eventBus: bus },
      {
        rawBody: rawA,
        secretHeader: "app-secret-a",
      }
    );

    const payloadB = whatsappTextPayload({
      instanceName: "pn-b",
      from: "56911110002",
      messageId: "wa.iso-b",
      body: "mensaje B",
    });
    const rawB = JSON.stringify(payloadB);
    const recvB = await receiveWhatsAppWebhook(
      { connections, personas, messaging, eventBus: bus },
      {
        rawBody: rawB,
        secretHeader: "app-secret-b",
      }
    );

    assert.equal(recvA.ok && recvB.ok, true);
    if (!recvA.ok || !recvB.ok) throw new Error("isolation receive failed");
    assert.equal(recvA.processed[0].tenantId, "space-a");
    assert.equal(recvB.processed[0].tenantId, "space-b");
    assert.notEqual(recvA.processed[0].personaId, recvB.processed[0].personaId);

    const msgsA = [...messaging.messages.values()].filter(
      (m) => m.tenantId === "space-a"
    );
    const msgsB = [...messaging.messages.values()].filter(
      (m) => m.tenantId === "space-b"
    );
    assert.equal(msgsA.length, 1);
    assert.equal(msgsB.length, 1);
    assert.equal(msgsA[0].body, "mensaje A");
    assert.equal(msgsB[0].body, "mensaje B");
  });

  it("secreto inválido, payload inválido o instancia desconocida no ingresan", async () => {
    const connections = await seedConnection("space-a", "pn-a", "app-secret-a");
    const personas = createMemoryGrowthPersonaStore();
    const messaging = createMemoryGrowthMessagingStore();
    const bus = createMemoryGrowthEventBus();
    const deps = { connections, personas, messaging, eventBus: bus };

    const payload = whatsappTextPayload({
      instanceName: "pn-a",
      from: "56911112222",
      messageId: "wa.sec-1",
      body: "no debe entrar",
    });
    const rawBody = JSON.stringify(payload);

    const badSig = await receiveWhatsAppWebhook(deps, {
      rawBody,
      secretHeader: "otro-secret",
    });
    assert.equal(badSig.ok, false);
    if (badSig.ok) throw new Error("bad sig should fail");
    assert.equal(badSig.reason, "invalid_secret");
    assert.equal(badSig.httpStatus, 403);

    const invalid = await receiveWhatsAppWebhook(deps, {
      rawBody: "no-json",
      secretHeader: "app-secret-a",
    });
    assert.equal(invalid.ok, false);
    if (invalid.ok) throw new Error("invalid payload should fail");
    assert.equal(invalid.reason, "invalid_payload");
    assert.equal(invalid.httpStatus, 400);

    const unknownPn = whatsappTextPayload({
      instanceName: "pn-desconocido",
      from: "56911112222",
      messageId: "wa.sec-2",
      body: "tampoco",
    });
    const rawUnknown = JSON.stringify(unknownPn);
    const unknown = await receiveWhatsAppWebhook(deps, {
      rawBody: rawUnknown,
      secretHeader: "app-secret-a",
    });
    assert.equal(unknown.ok, false);
    if (unknown.ok) throw new Error("unknown number should fail");
    assert.equal(unknown.reason, "unknown_instance");

    assert.equal(messaging.messages.size, 0);
    assert.equal(personas.personas.size, 0);
    assert.equal(bus.events.length, 0);
  });

  it("canal pausado confirma sin persistir; connection.update actualiza el vínculo", async () => {
    const connections = createMemoryGrowthWhatsAppConnectionStore();
    await seedWhatsAppConnection(connections, { tenantId: "space-a", instanceName: "wa-a", webhookSecret: "s", enabled: false });
    const personas = createMemoryGrowthPersonaStore();
    const messaging = createMemoryGrowthMessagingStore();
    const deps = { connections, personas, messaging };
    const paused = await receiveWhatsAppWebhook(deps, {
      rawBody: JSON.stringify(whatsappTextPayload({ instanceName: "wa-a", from: "56911112222", messageId: "p.1", body: "hola" })),
      secretHeader: "s",
    });
    assert.equal(paused.ok, true);
    if (!paused.ok) throw new Error("expected ack");
    assert.equal(paused.ignored, 1);
    assert.equal(messaging.messages.size, 0);

    await receiveWhatsAppWebhook(deps, {
      rawBody: JSON.stringify({ event: "connection.update", instance: "wa-a", data: { state: "close" } }),
      secretHeader: "s",
    });
    assert.equal((await connections.findByTenantId("space-a"))?.linked, false);
    await receiveWhatsAppWebhook(deps, {
      rawBody: JSON.stringify({ event: "connection.update", instance: "wa-a", data: { state: "open", wuid: "56987654321@s.whatsapp.net" } }),
      secretHeader: "s",
    });
    const linked = await connections.findByTenantId("space-a");
    assert.equal(linked?.linked, true);
    assert.equal(linked?.displayPhoneNumber, "+56 9 8765 4321");
  });

  it("mensajes propios no crean mensaje; la vista pública no expone secretos", async () => {
    const connections = await seedConnection("space-a", "pn-a", "app-secreto");
    const personas = createMemoryGrowthPersonaStore();
    const messaging = createMemoryGrowthMessagingStore();
    const rawBody = JSON.stringify(whatsappTextPayload({ instanceName: "pn-a", from: "56911112222", messageId: "own", body: "x", fromMe: true }));
    const result = await receiveWhatsAppWebhook(
      { connections, personas, messaging },
      {
        rawBody,
        secretHeader: "app-secreto",
      }
    );
    assert.equal(result.ok, true);
    if (!result.ok) throw new Error("status receive failed");
    assert.equal(result.processed.length, 0);
    assert.equal(messaging.messages.size, 0);

    const connection = await connections.findByTenantId("space-a");
    assert.ok(connection);
    const pub = toPublicWhatsAppConnection(connection);
    assert.equal("webhookSecret" in pub, false);
    assert.equal("instanceName" in pub, false);
    assert.equal(JSON.stringify(pub).includes("app-secreto"), false);
  });
});

describe("OT-GROWTH-MESSAGING-002 — frontera", () => {
  it("secretos no viven en el documento del Espacio ni en MESSAGING-001", () => {
    const spaceConfig = readSrc("src/core/growth/space-config.ts");
    const spaceTypes = readSrc("src/core/growth/types.ts");
    const messagingRecord = readSrc(
      "src/core/growth/messaging/record-inbound-message.ts"
    );
    assert.equal(spaceConfig.toLowerCase().includes("whatsapp"), false);
    assert.equal(spaceTypes.includes("webhookSecret"), false);
    assert.equal(spaceTypes.includes("instanceName"), false);
    assert.match(messagingRecord, /recordGrowthInboundMessage/);
    assert.equal(messagingRecord.includes("remoteJid"), false);

    const webhook = readSrc("src/app/api/webhooks/whatsapp/route.ts");
    assert.match(webhook, /WHATSAPP_WEBHOOK_SECRET_HEADER/);
    assert.match(webhook, /receiveWhatsAppWebhook/);
    assert.equal(webhook.includes("console.log"), false);
    assert.equal(webhook.includes("NEXT_PUBLIC"), false);

    const persist = readSrc("src/lib/growth/whatsapp-connections.ts");
    assert.match(persist, /encryptSecret/);
    assert.match(persist, /webhookSecretEncrypted/);
    assert.equal(persist.includes("GROWTH_SPACE_CONFIG_COLLECTION"), false);
    assert.equal(/collection\(\s*["']growth_space_config["']/.test(persist), false);
  });

  it("019-growth-whatsapp registrada", () => {
    assert.equal(
      MIGRATIONS.some((m) => m.id === "019-growth-whatsapp"),
      true
    );
    assert.equal(migration019GrowthWhatsApp.id, "019-growth-whatsapp");
    assert.equal(GROWTH_WHATSAPP_CONNECTIONS_COLLECTION, "growth_whatsapp_connections");
  });

  it("ensureGrowthWhatsAppIndexes es idempotente (si hay Mongo)", async () => {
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
      const first = await ensureGrowthWhatsAppIndexes(db);
      const second = await ensureGrowthWhatsAppIndexes(db);
      assert.equal(first.results.length, 2);
      assert.ok(
        second.results.every((r) => r.result === "exists" || r.result === "created")
      );
    } finally {
      await client.close();
    }
  });
});
