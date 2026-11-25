import { NextResponse } from "next/server";
import { requirePlatformOperator } from "@/core/identity";
import { hasPlatformOwnerCapability } from "@/core/identity/platform/capability";
import { writeNelzuriIdentity } from "@/lib/identity/nelzuri-identity-client";

interface RouteContext {
  params: Promise<{ tenantId: string }>;
}

/**
 * El superadministrador entra como dueño del Espacio.
 * El operador entra como Soporte. No impersona.
 * La membresía se crea en NELZURI.
 */
export async function POST(_request: Request, context: RouteContext) {
  const ctx = await requirePlatformOperator();
  if (ctx instanceof NextResponse) return ctx;

  try {
    const { tenantId } = await context.params;
    const decoded = decodeURIComponent(tenantId);
    const asOwner = hasPlatformOwnerCapability(ctx.user);
    const written = await writeNelzuriIdentity({
      op: "membership.grant",
      actorUserId: ctx.user._id,
      tenantId: decoded,
      userId: ctx.user._id,
      roleCode: asOwner ? "super_admin" : "support",
    });
    if (!written.ok) {
      const status = written.reason === "not_found" ? 404 : written.status === 403 ? 403 : 400;
      return NextResponse.json(
        { ok: false, error: "No se pudo crear el acceso.", reason: written.reason ?? "denied" },
        { status }
      );
    }

    return NextResponse.json({
      ok: true,
      membershipId: written.membershipId,
      roleCode: asOwner ? "super_admin" : "support",
      roleLabel: asOwner ? "Super administrador" : "Soporte",
      created: written.created === true,
      message: written.created
        ? asOwner
          ? "Entras como super administrador."
          : "Acceso de Soporte creado."
        : "Ya tenías acceso a este Espacio.",
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Error desconocido" },
      { status: 500 }
    );
  }
}
