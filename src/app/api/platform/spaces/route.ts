import { NextResponse } from "next/server";
import { requirePlatformOperator } from "@/core/identity";
import { writeNelzuriIdentity } from "@/lib/identity/nelzuri-identity-client";
import { listPlatformSpaces } from "@/lib/platform/spaces";

/**
 * Catálogo global de Espacios (Growth OS Platform Admin).
 * Deny-by-default vía requirePlatformOperator. No usa Espacio activo.
 */
export async function GET() {
  const ctx = await requirePlatformOperator();
  if (ctx instanceof NextResponse) return ctx;

  try {
    const spaces = await listPlatformSpaces();
    return NextResponse.json({ ok: true, spaces });
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Error desconocido" },
      { status: 500 }
    );
  }
}

/**
 * Crear Espacio reutilizando provisionTenantFoundation.
 * No siembra pack SEM ni asigna al operador como Dueño automáticamente.
 */
export async function POST(request: Request) {
  const ctx = await requirePlatformOperator();
  if (ctx instanceof NextResponse) return ctx;

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const written = await writeNelzuriIdentity({
      op: "space.create",
      actorUserId: ctx.user._id,
      name: typeof body.name === "string" ? body.name : "",
      slug: typeof body.slug === "string" ? body.slug : "",
      type: typeof body.type === "string" ? body.type : "",
      host: typeof body.host === "string" ? body.host : "",
      siteName: typeof body.siteName === "string" ? body.siteName : null,
      ownerEmail: typeof body.ownerEmail === "string" ? body.ownerEmail : null,
    });
    if (!written.ok || !written.tenantId) {
      const status = written.status === 401 || written.status === 403 ? 403 : written.status || 400;
      return NextResponse.json(
        { ok: false, error: "No se pudo crear el Espacio.", reason: written.reason ?? "denied" },
        { status }
      );
    }

    return NextResponse.json({
      ok: true,
      message: written.created ? "Espacio creado" : "Espacio ya existía",
      space: {
        tenantId: written.tenantId,
        name: written.name ?? "",
        type: written.type ?? "",
        created: written.created === true,
      },
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Error desconocido" },
      { status: 500 }
    );
  }
}
