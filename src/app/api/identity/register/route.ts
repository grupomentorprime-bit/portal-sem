import { NextResponse } from "next/server";
import { isEmailAuthEnabled } from "@/core/identity/auth/config";
import { PLATFORM_DISPLAY_NAME } from "@/core/branding/display";
import { publicInternalError } from "@/core/security/public-error";
import { writeNelzuriIdentity } from "@/lib/identity/nelzuri-identity-client";

export async function POST(request: Request) {
  try {
    if (!isEmailAuthEnabled()) {
      return NextResponse.json(
        { ok: false, error: `El registro local está deshabilitado. Usa tu cuenta de ${PLATFORM_DISPLAY_NAME}.` },
        { status: 403 }
      );
    }

    const body = (await request.json()) as {
      email?: string;
      password?: string;
      displayName?: string;
    };

    if (!body.email?.trim() || !body.password || !body.displayName?.trim()) {
      return NextResponse.json(
        { ok: false, error: "Email, nombre y contraseña son obligatorios." },
        { status: 400 }
      );
    }

    const result = await writeNelzuriIdentity({
      op: "user.create",
      actorUserId: "",
      email: body.email,
      password: body.password,
      displayName: body.displayName,
      profile: "platform_owner",
    });

    if (!result.ok || !result.userId) {
      const status = result.reason === "forbidden" ? 403 : result.status || 400;
      return NextResponse.json(
        {
          ok: false,
          error:
            result.reason === "forbidden"
              ? "Registro deshabilitado. Solicite una invitación."
              : "No se pudo crear la cuenta.",
        },
        { status }
      );
    }

    return NextResponse.json({
      ok: true,
      user: {
        id: result.userId,
        email: result.email ?? body.email,
        displayName: body.displayName,
      },
    });
  } catch (error) {
    return publicInternalError("identity-register", error);
  }
}
