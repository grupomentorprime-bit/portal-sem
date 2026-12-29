/**
 * Extrae mensajes entrantes y cambios de conexión de los eventos de Evolution API.
 * Ignora grupos, estados, difusiones y mensajes propios.
 */

import type { WhatsAppInboundExtracted } from "./types";

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

function eventName(root: Record<string, unknown>): string {
  return (asString(root.event) ?? "").toLowerCase().replace(/_/g, ".");
}

export function readWhatsAppWebhookInstance(payload: unknown): string | null {
  const root = asRecord(payload);
  return asString(root?.instance) ?? null;
}

function phoneFromJid(value: unknown): string | undefined {
  const jid = asString(value);
  if (!jid) return undefined;
  const [user, domain] = jid.split("@");
  if (domain !== "s.whatsapp.net" && domain !== "c.us") return undefined;
  const digits = user.split(":")[0].replace(/\D/g, "");
  return digits.length >= 7 ? digits : undefined;
}

function senderPhone(key: Record<string, unknown>): string | undefined {
  const remote = asString(key.remoteJid);
  if (!remote) return undefined;
  const direct = phoneFromJid(remote);
  if (direct) return direct;
  if (!remote.endsWith("@lid")) return undefined;
  return (
    phoneFromJid(key.remoteJidAlt) ??
    phoneFromJid(key.senderPn) ??
    phoneFromJid(key.participantAlt)
  );
}

const WRAPPERS = [
  "ephemeralMessage",
  "viewOnceMessage",
  "viewOnceMessageV2",
  "viewOnceMessageV2Extension",
  "documentWithCaptionMessage",
];

function unwrap(message: Record<string, unknown>): Record<string, unknown> {
  let current = message;
  for (let depth = 0; depth < 3; depth += 1) {
    const wrapper = WRAPPERS.map((name) => asRecord(asRecord(current[name])?.message)).find(
      Boolean
    );
    if (!wrapper) break;
    current = wrapper;
  }
  return current;
}

function extractBody(
  raw: Record<string, unknown>
): { type: string; body: string } | null {
  const message = unwrap(raw);
  const part = (name: string) => asRecord(message[name]);

  const text = asString(message.conversation) ?? asString(part("extendedTextMessage")?.text);
  if (text) return { type: "text", body: text };

  const media: Array<[string, string, string]> = [
    ["imageMessage", "image", "[imagen]"],
    ["videoMessage", "video", "[video]"],
    ["ptvMessage", "video", "[video]"],
    ["documentMessage", "document", "[documento]"],
    ["audioMessage", "audio", "[audio]"],
    ["stickerMessage", "sticker", "[sticker]"],
  ];
  for (const [name, type, placeholder] of media) {
    const item = part(name);
    if (!item) continue;
    return {
      type,
      body: asString(item.caption) ?? asString(item.fileName) ?? placeholder,
    };
  }

  const location = part("locationMessage") ?? part("liveLocationMessage");
  if (location) {
    return {
      type: "location",
      body: asString(location.name) ?? asString(location.address) ?? "[ubicación]",
    };
  }

  if (part("contactMessage") || part("contactsArrayMessage")) {
    return { type: "contacts", body: "[contacto]" };
  }

  const reply =
    asString(part("buttonsResponseMessage")?.selectedDisplayText) ??
    asString(part("listResponseMessage")?.title) ??
    asString(part("templateButtonReplyMessage")?.selectedDisplayText);
  if (reply) return { type: "interactive", body: reply };

  const poll = part("pollCreationMessage") ?? part("pollCreationMessageV3");
  const pollName = asString(poll?.name);
  if (pollName) return { type: "poll", body: pollName };

  return null;
}

function timestampOf(value: unknown): string {
  const direct = asString(value);
  if (direct) return direct;
  const long = asRecord(value);
  return asString(long?.low) ?? "";
}

export function extractWhatsAppInboundMessages(
  payload: unknown
): WhatsAppInboundExtracted[] {
  const root = asRecord(payload);
  if (!root || eventName(root) !== "messages.upsert") return [];
  const instanceName = asString(root.instance);
  if (!instanceName) return [];

  const owner = phoneFromJid(root.sender);
  const items = Array.isArray(root.data) ? root.data : [root.data];
  const extracted: WhatsAppInboundExtracted[] = [];

  for (const item of items) {
    const data = asRecord(item);
    const key = asRecord(data?.key);
    const message = asRecord(data?.message);
    if (!data || !key || !message) continue;
    if (key.fromMe === true) continue;

    const from = senderPhone(key);
    const messageId = asString(key.id);
    if (!from || !messageId || from === owner) continue;

    const content = extractBody(message);
    if (!content) continue;
    const profileName = asString(data.pushName);

    extracted.push({
      instanceName,
      from,
      ...(profileName ? { profileName } : {}),
      messageId,
      timestamp: timestampOf(data.messageTimestamp),
      type: content.type,
      body: content.body,
    });
  }

  return extracted;
}

export function extractWhatsAppConnectionUpdate(
  payload: unknown
): { linked: boolean; ownerPhone?: string } | null {
  const root = asRecord(payload);
  if (!root || eventName(root) !== "connection.update") return null;
  const data = asRecord(root.data);
  const state = (asString(data?.state) ?? asString(data?.status))?.toLowerCase();
  if (state === "open") {
    const ownerPhone = phoneFromJid(data?.wuid) ?? phoneFromJid(root.sender);
    return { linked: true, ...(ownerPhone ? { ownerPhone } : {}) };
  }
  if (state === "close" || state === "closed" || state === "refused") {
    return { linked: false };
  }
  return null;
}

export function occurredAtFromWhatsAppTimestamp(
  timestamp: string,
  fallbackIso: string
): string {
  if (!timestamp) return fallbackIso;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || seconds <= 0) return fallbackIso;
  return new Date(seconds * 1000).toISOString();
}

/** Destinatario desde externalThreadId (`instancia:telefono`). */
export function parseWhatsAppRecipientFromThreadId(
  externalThreadId: string | undefined
): string | null {
  const raw = externalThreadId?.trim();
  if (!raw) return null;
  const idx = raw.indexOf(":");
  if (idx <= 0 || idx >= raw.length - 1) return null;
  const phone = raw.slice(idx + 1).replace(/\D/g, "");
  return phone || null;
}
