import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  connectWhatsApp,
  createHttpEvolutionApi,
  createMemoryGrowthWhatsAppConnectionStore,
  disconnectWhatsAppConnection,
  readEvolutionApiConfig,
  resolveWhatsAppWebhookUrl,
  setWhatsAppConnectionEnabled,
  syncWhatsAppConnection,
  WHATSAPP_WEBHOOK_SECRET_HEADER,
  whatsAppInstanceNameForTenant,
} from "../../src/core/growth/whatsapp";
import { fakeEvolutionApi, seedWhatsAppConnection } from "./whatsapp-fixtures";

const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;

describe("WhatsApp con Evolution API", () => {
  it("lee la configuración y arma la URL del webhook", () => {
    assert.equal(readEvolutionApiConfig(env({ EVOLUTION_API_URL: "https://evo.test" })), null);
    assert.deepEqual(
      readEvolutionApiConfig(env({ EVOLUTION_API_URL: "https://evo.test/", EVOLUTION_API_KEY: "k" })),
      { baseUrl: "https://evo.test", apiKey: "k" }
    );
    assert.equal(
      resolveWhatsAppWebhookUrl(env({ APP_URL: "https://app.test/" })),
      "https://app.test/api/webhooks/whatsapp"
    );
    assert.equal(
      resolveWhatsAppWebhookUrl(env({ EVOLUTION_WEBHOOK_URL: "http://app:3000/api/webhooks/whatsapp" })),
      "http://app:3000/api/webhooks/whatsapp"
    );
  });

  it("crea la instancia, configura el webhook y entrega el QR", async () => {
    const store = createMemoryGrowthWhatsAppConnectionStore();
    const calls: string[] = [];
    let secret = "";
    const api = fakeEvolutionApi({
      async getInstanceStatus() {
        return { ok: true, exists: false };
      },
      async createInstance(name) {
        calls.push(`create:${name}`);
        return { ok: true };
      },
      async setWebhook(input) {
        secret = input.secret;
        assert.ok(await store.findByInstanceName(input.instanceName));
        calls.push(`webhook:${input.url}`);
        return { ok: true };
      },
    });

    const result = await connectWhatsApp({ store, api, webhookUrl: "https://app.test/hook" }, "space-a");
    assert.equal(result.ok, true);
    if (!result.ok) throw new Error("connect failed");
    assert.equal(result.qrCode, "data:image/png;base64,AAAA");
    assert.equal(result.connection.linked, false);
    assert.equal(result.connection.webhookSecret, secret);
    assert.deepEqual(calls, [
      `create:${whatsAppInstanceNameForTenant("space-a")}`,
      "webhook:https://app.test/hook",
    ]);

    const synced = await syncWhatsAppConnection({ store, api: fakeEvolutionApi() }, "space-a");
    assert.equal(synced?.linked, true);
    assert.equal(synced?.displayPhoneNumber, "+56 9 1111 2222");

    const paused = await setWhatsAppConnectionEnabled(store, { tenantId: "space-a", enabled: false });
    assert.equal(paused?.enabled, false);

    const removed = await disconnectWhatsAppConnection({ store, api: fakeEvolutionApi() }, "space-a");
    assert.equal(removed.ok, true);
    assert.equal(await store.findByTenantId("space-a"), null);
  });

  it("no deja una conexión a medias si falla el proveedor", async () => {
    const store = createMemoryGrowthWhatsAppConnectionStore();
    const api = fakeEvolutionApi({
      async setWebhook() {
        return { ok: false, message: "x" };
      },
    });
    const result = await connectWhatsApp({ store, api, webhookUrl: "https://app.test/hook" }, "space-a");
    assert.deepEqual(result, { ok: false, reason: "provider_error" });
    assert.equal(store.connections.size, 0);

    await seedWhatsAppConnection(store, { tenantId: "space-b", instanceName: "wa-b" });
    const failed = await disconnectWhatsAppConnection(
      { store, api: fakeEvolutionApi({ async deleteInstance() { return { ok: false, message: "x" }; } }) },
      "space-b"
    );
    assert.equal(failed.ok, false);
    assert.ok(await store.findByTenantId("space-b"));
  });

  it("el cliente HTTP usa los endpoints de Evolution v2", async () => {
    const seen: Array<{ url: string; method?: string; body?: unknown; key: string | null }> = [];
    const responses: Record<string, unknown> = {
      "/message/sendText/wa-a": { key: { id: "ABC" } },
      "/instance/connectionState/wa-a": { instance: { state: "open" } },
      "/instance/fetchInstances?instanceName=wa-a": [{ name: "wa-a", ownerJid: "56911112222@s.whatsapp.net" }],
      "/instance/connect/wa-a": { base64: "data:image/png;base64,AAAA" },
      "/webhook/set/wa-a": {},
    };
    const api = createHttpEvolutionApi({
      config: { baseUrl: "https://evo.test", apiKey: "k" },
      fetchImpl: (async (url: string, init?: RequestInit) => {
        const path = url.replace("https://evo.test", "");
        seen.push({
          url: path,
          method: init?.method,
          body: init?.body ? JSON.parse(String(init.body)) : undefined,
          key: new Headers(init?.headers).get("apikey"),
        });
        return path in responses
          ? Response.json(responses[path])
          : Response.json({ response: { message: ["missing"] } }, { status: 404 });
      }) as typeof fetch,
    });

    assert.deepEqual(
      await api.sendTextMessage({ instanceName: "wa-a", to: "+56 9 1111 2222", body: "hola" }),
      { ok: true, externalMessageId: "ABC" }
    );
    assert.deepEqual(seen[0].body, { number: "56911112222", text: "hola" });
    assert.equal(seen[0].key, "k");

    assert.deepEqual(await api.getInstanceStatus("wa-a"), {
      ok: true,
      exists: true,
      state: "open",
      ownerPhone: "56911112222",
    });
    assert.deepEqual(await api.getInstanceStatus("nope"), { ok: true, exists: false });
    assert.deepEqual(await api.connectInstance("wa-a"), {
      ok: true,
      state: "connecting",
      qrCode: "data:image/png;base64,AAAA",
    });
    await api.setWebhook({ instanceName: "wa-a", url: "https://app.test/hook", secret: "s" });
    const hook = seen.at(-1)?.body as { webhook: { headers: Record<string, string>; events: string[] } };
    assert.equal(hook.webhook.headers[WHATSAPP_WEBHOOK_SECRET_HEADER], "s");
    assert.ok(hook.webhook.events.includes("MESSAGES_UPSERT"));
    assert.deepEqual(await api.deleteInstance("nope"), { ok: true });
  });
});
