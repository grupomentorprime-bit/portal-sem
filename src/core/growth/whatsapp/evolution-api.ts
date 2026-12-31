/**
 * Cliente de Evolution API v2. La clave global vive solo en el servidor.
 */

import { WHATSAPP_WEBHOOK_SECRET_HEADER } from "./crypto";

export const EVOLUTION_API_ENV = {
  url: "EVOLUTION_API_URL",
  apiKey: "EVOLUTION_API_KEY",
  webhookUrl: "EVOLUTION_WEBHOOK_URL",
} as const;

export const WHATSAPP_WEBHOOK_PATH = "/api/webhooks/whatsapp" as const;

const EVOLUTION_WEBHOOK_EVENTS = ["MESSAGES_UPSERT", "CONNECTION_UPDATE"];
const REQUEST_TIMEOUT_MS = 20_000;

export interface EvolutionApiConfig {
  baseUrl: string;
  apiKey: string;
}

function trimEnv(name: string, env: NodeJS.ProcessEnv): string {
  return (env[name] ?? "").trim().replace(/^["']|["']$/g, "").trim();
}

function httpUrl(value: string): string {
  if (!value) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return value.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

export function readEvolutionApiConfig(
  env: NodeJS.ProcessEnv = process.env
): EvolutionApiConfig | null {
  const baseUrl = httpUrl(trimEnv(EVOLUTION_API_ENV.url, env));
  const apiKey = trimEnv(EVOLUTION_API_ENV.apiKey, env);
  if (!baseUrl || !apiKey) return null;
  return { baseUrl, apiKey };
}

export function isEvolutionApiConfigured(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return readEvolutionApiConfig(env) !== null;
}

export function resolveWhatsAppWebhookUrl(
  env: NodeJS.ProcessEnv = process.env
): string {
  const explicit = httpUrl(trimEnv(EVOLUTION_API_ENV.webhookUrl, env));
  if (explicit) return explicit;
  const origin =
    httpUrl(trimEnv("APP_URL", env)) ||
    httpUrl(trimEnv("NEXT_PUBLIC_APP_URL", env)) ||
    "http://localhost:3000";
  return `${origin}${WHATSAPP_WEBHOOK_PATH}`;
}

export type EvolutionInstanceState = "open" | "connecting" | "close";

export interface WhatsAppSendTextInput {
  instanceName: string;
  /** Número internacional sin +. */
  to: string;
  body: string;
}

export type WhatsAppSendTextResult =
  | { ok: true; externalMessageId: string }
  | { ok: false; code?: string; message: string; httpStatus?: number };

export type EvolutionInstanceStatusResult =
  | { ok: true; exists: false }
  | {
      ok: true;
      exists: true;
      state: EvolutionInstanceState;
      ownerPhone?: string;
    }
  | { ok: false; message: string };

export type EvolutionQrResult =
  | { ok: true; state: EvolutionInstanceState; qrCode: string | null }
  | { ok: false; message: string };

export type EvolutionActionResult = { ok: true } | { ok: false; message: string };

export interface EvolutionApiPort {
  sendTextMessage(input: WhatsAppSendTextInput): Promise<WhatsAppSendTextResult>;
  getInstanceStatus(instanceName: string): Promise<EvolutionInstanceStatusResult>;
  createInstance(instanceName: string): Promise<EvolutionActionResult>;
  setWebhook(input: {
    instanceName: string;
    url: string;
    secret: string;
  }): Promise<EvolutionActionResult>;
  connectInstance(instanceName: string): Promise<EvolutionQrResult>;
  deleteInstance(instanceName: string): Promise<EvolutionActionResult>;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function toState(value: unknown): EvolutionInstanceState {
  const state = asString(value).toLowerCase();
  if (state === "open") return "open";
  if (state === "connecting") return "connecting";
  return "close";
}

function jidDigits(value: unknown): string {
  const raw = asString(value);
  if (!raw || raw.endsWith("@lid")) return "";
  return raw.split("@")[0].split(":")[0].replace(/\D/g, "");
}

function readQrCode(json: unknown): string | null {
  const root = asRecord(json);
  const base64 = asString(root?.base64) || asString(asRecord(root?.qrcode)?.base64);
  if (!base64) return null;
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(base64)) {
    return base64;
  }
  if (/^[A-Za-z0-9+/=]+$/.test(base64)) {
    return `data:image/png;base64,${base64}`;
  }
  return null;
}

function readError(json: unknown, fallback: string): string {
  const root = asRecord(json);
  const response = asRecord(root?.response);
  const message = response?.message ?? root?.message ?? root?.error;
  if (typeof message === "string" && message.trim()) return message.trim();
  if (Array.isArray(message)) {
    const first = message[0];
    if (typeof first === "string" && first.trim()) return first.trim();
    const item = asRecord(first);
    if (item?.exists === false) return "El número no tiene WhatsApp.";
  }
  return fallback;
}

interface EvolutionResponse {
  status: number;
  ok: boolean;
  json: unknown;
}

export function createHttpEvolutionApi(options?: {
  config?: EvolutionApiConfig | null;
  fetchImpl?: typeof fetch;
}): EvolutionApiPort {
  const config = options?.config === undefined ? readEvolutionApiConfig() : options.config;
  const fetchImpl = options?.fetchImpl ?? fetch;

  async function request(
    method: "GET" | "POST" | "DELETE",
    path: string,
    body?: unknown
  ): Promise<EvolutionResponse | null> {
    if (!config) return null;
    try {
      const response = await fetchImpl(`${config.baseUrl}${path}`, {
        method,
        headers: {
          apikey: config.apiKey,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const json = await response.json().catch(() => null);
      return { status: response.status, ok: response.ok, json };
    } catch {
      return null;
    }
  }

  const unavailable = config
    ? "No se pudo contactar la API de WhatsApp."
    : "WhatsApp no está configurado en esta instalación.";

  function action(res: EvolutionResponse | null, fallback: string): EvolutionActionResult {
    if (!res) return { ok: false, message: unavailable };
    if (!res.ok) return { ok: false, message: readError(res.json, fallback) };
    return { ok: true };
  }

  const segment = (instanceName: string) => encodeURIComponent(instanceName);

  return {
    async sendTextMessage(input) {
      const instanceName = input.instanceName?.trim();
      const to = input.to?.replace(/\D/g, "");
      const body = input.body?.trim();
      if (!instanceName || !to || !body) {
        return { ok: false, code: "invalid_request", message: "Faltan datos para enviar." };
      }
      if (!config) return { ok: false, code: "not_configured", message: unavailable };

      const res = await request("POST", `/message/sendText/${segment(instanceName)}`, {
        number: to,
        text: body,
      });
      if (!res) return { ok: false, code: "network_error", message: unavailable };
      if (!res.ok) {
        return {
          ok: false,
          code: `http_${res.status}`,
          message: readError(res.json, "WhatsApp rechazó el envío."),
          httpStatus: res.status,
        };
      }

      const externalMessageId = asString(asRecord(asRecord(res.json)?.key)?.id);
      if (!externalMessageId) {
        return {
          ok: false,
          code: "missing_message_id",
          message: "WhatsApp no devolvió el id del mensaje.",
          httpStatus: res.status,
        };
      }
      return { ok: true, externalMessageId };
    },

    async getInstanceStatus(instanceName) {
      const res = await request(
        "GET",
        `/instance/connectionState/${segment(instanceName)}`
      );
      if (!res) return { ok: false, message: unavailable };
      if (res.status === 404) return { ok: true, exists: false };
      if (!res.ok) {
        return { ok: false, message: readError(res.json, "No se pudo leer el estado.") };
      }
      const rawState = asRecord(asRecord(res.json)?.instance)?.state;
      if (!asString(rawState)) return { ok: true, exists: false };
      const state = toState(rawState);
      if (state !== "open") return { ok: true, exists: true, state };

      const info = await request(
        "GET",
        `/instance/fetchInstances?instanceName=${segment(instanceName)}`
      );
      const rows = Array.isArray(info?.json) ? info.json : [];
      const row = rows
        .map(asRecord)
        .find((item) => asString(item?.name) === instanceName);
      const ownerPhone = jidDigits(row?.ownerJid) || jidDigits(row?.number);
      return { ok: true, exists: true, state, ...(ownerPhone ? { ownerPhone } : {}) };
    },

    async createInstance(instanceName) {
      const res = await request("POST", "/instance/create", {
        instanceName,
        integration: "WHATSAPP-BAILEYS",
        qrcode: false,
        groupsIgnore: true,
      });
      return action(res, "No se pudo crear la conexión.");
    },

    async setWebhook({ instanceName, url, secret }) {
      const res = await request("POST", `/webhook/set/${segment(instanceName)}`, {
        webhook: {
          enabled: true,
          url,
          headers: { [WHATSAPP_WEBHOOK_SECRET_HEADER]: secret },
          byEvents: false,
          base64: false,
          events: EVOLUTION_WEBHOOK_EVENTS,
        },
      });
      return action(res, "No se pudo activar la recepción de mensajes.");
    },

    async connectInstance(instanceName) {
      const res = await request("GET", `/instance/connect/${segment(instanceName)}`);
      if (!res) return { ok: false, message: unavailable };
      const root = asRecord(res.json);
      if (!res.ok || root?.error === true) {
        return { ok: false, message: readError(res.json, "No se pudo generar el código QR.") };
      }
      const instance = asRecord(root?.instance);
      const state = toState(instance?.state ?? instance?.status ?? "connecting");
      return { ok: true, state, qrCode: state === "open" ? null : readQrCode(res.json) };
    },

    async deleteInstance(instanceName) {
      const res = await request("DELETE", `/instance/delete/${segment(instanceName)}`);
      if (res?.status === 404) return { ok: true };
      return action(res, "No se pudo eliminar la conexión.");
    },
  };
}
