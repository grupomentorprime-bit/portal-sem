import type {
  EvolutionApiPort,
  GrowthWhatsAppConnection,
  GrowthWhatsAppConnectionStore,
} from "../../src/core/growth/whatsapp";

export function whatsappTextPayload(opts: {
  instanceName: string;
  from: string;
  messageId: string;
  body: string;
  profileName?: string;
  timestamp?: number;
  fromMe?: boolean;
}): Record<string, unknown> {
  return {
    event: "messages.upsert",
    instance: opts.instanceName,
    sender: "56900000000@s.whatsapp.net",
    data: {
      key: {
        remoteJid: `${opts.from}@s.whatsapp.net`,
        fromMe: opts.fromMe ?? false,
        id: opts.messageId,
      },
      pushName: opts.profileName ?? "Ana",
      message: { conversation: opts.body },
      messageType: "conversation",
      messageTimestamp: opts.timestamp ?? 1757260800,
    },
  };
}

export function seedWhatsAppConnection(
  store: GrowthWhatsAppConnectionStore,
  input: {
    tenantId: string;
    instanceName: string;
    webhookSecret?: string;
    linked?: boolean;
    enabled?: boolean;
    displayPhoneNumber?: string;
  }
): Promise<GrowthWhatsAppConnection> {
  return store.upsert({
    _id: `conn-${input.tenantId}`,
    tenantId: input.tenantId,
    instanceName: input.instanceName,
    webhookSecret: input.webhookSecret ?? "secret-wa",
    linked: input.linked ?? true,
    enabled: input.enabled ?? true,
    ...(input.displayPhoneNumber
      ? { displayPhoneNumber: input.displayPhoneNumber }
      : {}),
    createdAt: "2026-09-07T20:00:00.000Z",
    updatedAt: "2026-09-07T20:00:00.000Z",
  });
}

export function fakeEvolutionApi(
  overrides: Partial<EvolutionApiPort> = {}
): EvolutionApiPort {
  return {
    async sendTextMessage() {
      return { ok: true, externalMessageId: "out-1" };
    },
    async getInstanceStatus() {
      return { ok: true, exists: true, state: "open", ownerPhone: "56911112222" };
    },
    async createInstance() {
      return { ok: true };
    },
    async setWebhook() {
      return { ok: true };
    },
    async connectInstance() {
      return { ok: true, state: "connecting", qrCode: "data:image/png;base64,AAAA" };
    },
    async deleteInstance() {
      return { ok: true };
    },
    ...overrides,
  };
}
