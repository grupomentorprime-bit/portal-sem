/**
 * Conexión WhatsApp por Espacio mediante una instancia de Evolution API.
 * El secreto del webhook vive fuera del documento del Espacio.
 */

export const GROWTH_WHATSAPP_CONNECTIONS_COLLECTION =
  "growth_whatsapp_connections" as const;

export const GROWTH_WHATSAPP_CHANNEL = "whatsapp" as const;

export const GROWTH_WHATSAPP_SOURCE_COLLECTION = "whatsapp" as const;

/**
 * Tipo de Oportunidad comercial para inbound WhatsApp (default de plataforma).
 * Misma clave que Formulario contact / information_request — sin hardcode por cliente.
 */
export const GROWTH_WHATSAPP_OPPORTUNITY_TYPE_KEY = "inquiry" as const;

export interface GrowthWhatsAppConnection {
  _id: string;
  tenantId: string;
  /** Nombre de la instancia en Evolution API. */
  instanceName: string;
  /** Secreto que Evolution envía en cada webhook de esta instancia. */
  webhookSecret: string;
  /** Número vinculado (no es secreto). */
  displayPhoneNumber?: string;
  /** El teléfono está vinculado a la instancia. */
  linked: boolean;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Vista sin secretos ni identificadores técnicos. */
export interface GrowthWhatsAppConnectionPublic {
  tenantId: string;
  displayPhoneNumber?: string;
  linked: boolean;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export function toPublicWhatsAppConnection(
  connection: GrowthWhatsAppConnection
): GrowthWhatsAppConnectionPublic {
  return {
    tenantId: connection.tenantId,
    ...(connection.displayPhoneNumber
      ? { displayPhoneNumber: connection.displayPhoneNumber }
      : {}),
    linked: connection.linked,
    enabled: connection.enabled,
    createdAt: connection.createdAt,
    updatedAt: connection.updatedAt,
  };
}

/** Mensaje entrante extraído de un evento de Evolution API. */
export interface WhatsAppInboundExtracted {
  instanceName: string;
  from: string;
  profileName?: string;
  messageId: string;
  timestamp: string;
  type: string;
  body: string;
}
