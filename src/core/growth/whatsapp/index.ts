/**
 * Adaptador WhatsApp sobre Evolution API.
 * Conexión por QR, recepción, envío y estado de canal admin.
 */

export {
  GROWTH_WHATSAPP_CHANNEL,
  GROWTH_WHATSAPP_CONNECTIONS_COLLECTION,
  GROWTH_WHATSAPP_OPPORTUNITY_TYPE_KEY,
  GROWTH_WHATSAPP_SOURCE_COLLECTION,
  toPublicWhatsAppConnection,
} from "./types";
export type {
  GrowthWhatsAppConnection,
  GrowthWhatsAppConnectionPublic,
  WhatsAppInboundExtracted,
} from "./types";

export {
  WHATSAPP_CHANNEL_STATUS_LABEL,
  deriveWhatsAppChannelStatus,
  toWhatsAppChannelAdminView,
} from "./channel-status";
export type {
  WhatsAppChannelAdminView,
  WhatsAppChannelStatus,
} from "./channel-status";

export type { GrowthWhatsAppConnectionStore } from "./connection-store";
export { createMemoryGrowthWhatsAppConnectionStore } from "./memory-store";
export { ensureGrowthWhatsAppIndexes } from "./indexes";
export type { EnsureWhatsAppIndexResult } from "./indexes";

export {
  WHATSAPP_WEBHOOK_SECRET_HEADER,
  createWhatsAppWebhookSecret,
  safeEqualString,
  verifyWhatsAppWebhookSecret,
  whatsAppInstanceNameForTenant,
} from "./crypto";

export {
  extractWhatsAppConnectionUpdate,
  extractWhatsAppInboundMessages,
  occurredAtFromWhatsAppTimestamp,
  parseWhatsAppRecipientFromThreadId,
} from "./parse";

export { receiveWhatsAppWebhook } from "./receive";
export type {
  ReceiveWhatsAppWebhookDeps,
  ReceiveWhatsAppWebhookInput,
  ReceiveWhatsAppWebhookResult,
  WhatsAppReceiveItem,
} from "./receive";

export {
  EVOLUTION_API_ENV,
  createHttpEvolutionApi,
  isEvolutionApiConfigured,
  readEvolutionApiConfig,
  resolveWhatsAppWebhookUrl,
} from "./evolution-api";
export type {
  EvolutionApiConfig,
  EvolutionApiPort,
  WhatsAppSendTextInput,
  WhatsAppSendTextResult,
} from "./evolution-api";

export {
  connectWhatsApp,
  disconnectWhatsAppConnection,
  setWhatsAppConnectionEnabled,
  syncWhatsAppConnection,
} from "./connection";
export type {
  ConnectWhatsAppResult,
  DisconnectWhatsAppConnectionResult,
  WhatsAppConnectionDeps,
} from "./connection";

export {
  GROWTH_MESSAGE_SENT_EVENT,
  sendWhatsAppReply,
} from "./send-reply";
export type {
  SendWhatsAppReplyDeps,
  SendWhatsAppReplyInput,
  SendWhatsAppReplyResult,
} from "./send-reply";

export { testGrowthWhatsAppConnection } from "./test-connection";
export type { TestGrowthWhatsAppConnectionResult } from "./test-connection";
