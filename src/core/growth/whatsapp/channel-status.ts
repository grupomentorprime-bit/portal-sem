/**
 * OT-GROWTH-MESSAGING-005 — estado humano del canal WhatsApp (sin IDs/secretos).
 */

import type { GrowthWhatsAppConnectionPublic } from "./types";

export type WhatsAppChannelStatus =
  | "not_connected"
  | "incomplete"
  | "paused"
  | "connected";

export const WHATSAPP_CHANNEL_STATUS_LABEL: Record<
  WhatsAppChannelStatus,
  string
> = {
  not_connected: "No conectado",
  incomplete: "Incompleto",
  paused: "Pausado",
  connected: "Conectado",
};

/** Vista segura para Ajustes → Canales (nunca tokens ni IDs técnicos). */
export interface WhatsAppChannelAdminView {
  status: WhatsAppChannelStatus;
  statusLabel: string;
  displayPhoneNumber: string | null;
  receivesMessages: boolean;
  canReplyFromMensajes: boolean;
  updatedAt: string | null;
  /** Hay conexión persistida. */
  configured: boolean;
}

export function deriveWhatsAppChannelStatus(
  connection: GrowthWhatsAppConnectionPublic | null
): WhatsAppChannelStatus {
  if (!connection) return "not_connected";
  if (!connection.linked) return "incomplete";
  if (!connection.enabled) return "paused";
  return "connected";
}

export function toWhatsAppChannelAdminView(
  connection: GrowthWhatsAppConnectionPublic | null
): WhatsAppChannelAdminView {
  const status = deriveWhatsAppChannelStatus(connection);
  const active = status === "connected";

  return {
    status,
    statusLabel: WHATSAPP_CHANNEL_STATUS_LABEL[status],
    displayPhoneNumber: connection?.displayPhoneNumber?.trim() || null,
    receivesMessages: active,
    canReplyFromMensajes: active,
    updatedAt: connection?.updatedAt ?? null,
    configured: Boolean(connection),
  };
}
