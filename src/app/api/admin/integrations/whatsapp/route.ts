/**
 * Conexión WhatsApp del Espacio: estado, pausa y desconexión.
 * La respuesta pública nunca incluye secretos.
 */

import { NextResponse } from "next/server";
import { isAuthContext, requirePermission } from "@/core/identity";
import {
  disconnectWhatsAppConnection,
  isEvolutionApiConfigured,
  setWhatsAppConnectionEnabled,
  syncWhatsAppConnection,
  toPublicWhatsAppConnection,
  toWhatsAppChannelAdminView,
  type GrowthWhatsAppConnection,
} from "@/core/growth/whatsapp";
import { logServerError } from "@/core/security/redact";
import { writeAudit } from "@/lib/identity/audit";
import { openGrowthWhatsAppConnectionStore } from "@/lib/growth/whatsapp-connections";

function payload(connection: GrowthWhatsAppConnection | null) {
  const publicConnection = connection
    ? toPublicWhatsAppConnection(connection)
    : null;
  return {
    ok: true,
    available: isEvolutionApiConfigured(),
    connection: publicConnection,
    channel: toWhatsAppChannelAdminView(publicConnection),
  };
}

export async function GET() {
  try {
    const auth = await requirePermission("settings.integrations");
    if (!isAuthContext(auth)) return auth;

    const store = await openGrowthWhatsAppConnectionStore({
      ensureIndexes: false,
    });
    const connection = await syncWhatsAppConnection({ store }, auth.tenantId);
    return NextResponse.json(payload(connection));
  } catch (error) {
    logServerError("whatsapp-connection-get", error);
    return NextResponse.json(
      { ok: false, error: "No se pudo leer la conexión de WhatsApp." },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await requirePermission("settings.integrations");
    if (!isAuthContext(auth)) return auth;

    const body = (await request.json().catch(() => ({}))) as {
      enabled?: unknown;
    };
    if (typeof body.enabled !== "boolean") {
      return NextResponse.json(
        { ok: false, error: "Indica si el canal queda activo o pausado." },
        { status: 400 }
      );
    }

    const store = await openGrowthWhatsAppConnectionStore({
      ensureIndexes: false,
    });
    const connection = await setWhatsAppConnectionEnabled(store, {
      tenantId: auth.tenantId,
      enabled: body.enabled,
    });
    if (!connection) {
      return NextResponse.json(
        { ok: false, error: "No hay una conexión de WhatsApp en este Espacio." },
        { status: 404 }
      );
    }

    if (!auth.compatMode) {
      await writeAudit({
        tenantId: auth.tenantId,
        userId: auth.user._id,
        action: "settings.integrations.update",
        entity: "growth_whatsapp_connections",
        entityId: connection._id,
      });
    }

    return NextResponse.json(payload(connection));
  } catch (error) {
    logServerError("whatsapp-connection-put", error);
    return NextResponse.json(
      { ok: false, error: "No se pudo guardar la conexión de WhatsApp." },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  try {
    const auth = await requirePermission("settings.integrations");
    if (!isAuthContext(auth)) return auth;

    const store = await openGrowthWhatsAppConnectionStore({
      ensureIndexes: false,
    });
    const result = await disconnectWhatsAppConnection({ store }, auth.tenantId);
    if (!result.ok) {
      return result.reason === "not_found"
        ? NextResponse.json(
            { ok: false, error: "No hay una conexión de WhatsApp en este Espacio." },
            { status: 404 }
          )
        : NextResponse.json(
            { ok: false, error: "No se pudo desconectar WhatsApp. Inténtalo de nuevo." },
            { status: 502 }
          );
    }

    if (!auth.compatMode) {
      await writeAudit({
        tenantId: auth.tenantId,
        userId: auth.user._id,
        action: "settings.integrations.update",
        entity: "growth_whatsapp_connections",
        entityId: result.connection._id,
      });
    }

    return NextResponse.json(payload(null));
  } catch (error) {
    logServerError("whatsapp-connection-delete", error);
    return NextResponse.json(
      { ok: false, error: "No se pudo desconectar WhatsApp." },
      { status: 500 }
    );
  }
}
