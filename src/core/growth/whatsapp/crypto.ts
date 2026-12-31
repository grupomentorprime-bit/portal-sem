/**
 * Secreto por instancia para autenticar los webhooks de Evolution API.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const WHATSAPP_WEBHOOK_SECRET_HEADER = "x-webhook-secret" as const;

export function safeEqualString(left: string, right: string): boolean {
  const a = createHash("sha256").update(left, "utf8").digest();
  const b = createHash("sha256").update(right, "utf8").digest();
  return timingSafeEqual(a, b);
}

export function createWhatsAppWebhookSecret(): string {
  return randomBytes(32).toString("hex");
}

export function verifyWhatsAppWebhookSecret(
  received: string | null | undefined,
  expected: string
): boolean {
  const value = received?.trim() ?? "";
  const secret = expected?.trim() ?? "";
  if (!value || !secret) return false;
  return safeEqualString(value, secret);
}

/** Nombre estable de instancia para un Espacio. */
export function whatsAppInstanceNameForTenant(tenantId: string): string {
  const slug = tenantId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const digest = createHash("sha256").update(tenantId, "utf8").digest("hex").slice(0, 10);
  return slug ? `wa-${slug}-${digest}` : `wa-${digest}`;
}
