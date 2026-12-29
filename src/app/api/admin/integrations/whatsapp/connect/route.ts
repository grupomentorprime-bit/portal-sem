/**
 * Prepara la instancia de WhatsApp del Espacio y entrega el código QR.
 */

import { NextResponse } from "next/server";
import { isAuthContext, requirePermission } from "@/core/identity";
import {
  connectWhatsApp,
  toPublicWhatsAppConnection,
  toWhatsAppChannelAdminView,
} from "@/core/growth/whatsapp";
import { logServerError } from "@/core/security/redact";
import { GROWTH_CHANNELS_UNAVAILABLE } from "@/lib/growth/labels";
import { writeAudit } from "@/lib/identity/audit";
import { openGrowthWhatsAppConnectionStore } from "@/lib/growth/whatsapp-connections";

export async function POST() {
  try {
    const auth = await requirePermission("settings.integrations");
    if (!isAuthContext(auth)) return auth;

    const store = await openGrowthWhatsAppConnectionStore();
    const existing = await store.findByTenantId(auth.tenantId);
    const result = await connectWhatsApp({ store }, auth.tenantId);

    if (!result.ok) {
      if (result.reason === "not_configured") {
        return NextResponse.json(
          { ok: false, error: GROWTH_CHANNELS_UNAVAILABLE },
          { status: 503 }
        );
      }
      return NextResponse.json(
        { ok: false, error: "No se pudo iniciar la conexión de WhatsApp." },
        { status: result.reason === "missing_tenant" ? 400 : 502 }
      );
    }

    if (!auth.compatMode && !existing) {
      await writeAudit({
        tenantId: auth.tenantId,
        userId: auth.user._id,
        action: "settings.integrations.update",
        entity: "growth_whatsapp_connections",
        entityId: result.connection._id,
      });
    }

    const connection = toPublicWhatsAppConnection(result.connection);
    return NextResponse.json({
      ok: true,
      available: true,
      connection,
      channel: toWhatsAppChannelAdminView(connection),
      qrCode: result.qrCode,
    });
  } catch (error) {
    logServerError("whatsapp-connection-connect", error);
    return NextResponse.json(
      { ok: false, error: "No se pudo iniciar la conexión de WhatsApp." },
      { status: 500 }
    );
  }
}
