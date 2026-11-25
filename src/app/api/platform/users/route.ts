import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { requirePlatformOperator } from "@/core/identity";
import { hasPlatformOwnerCapability } from "@/core/identity/platform/capability";
import { writeNelzuriIdentity } from "@/lib/identity/nelzuri-identity-client";
import { listMaintainedUsers } from "@/lib/platform/user-maintainer";
import { isOwnerProfileId } from "@/lib/platform/user-profiles";
import { listPlatformSpaceNames } from "@/lib/platform/spaces";

async function requireOwner() {
  const ctx = await requirePlatformOperator();
  if (ctx instanceof NextResponse) return ctx;
  if (!hasPlatformOwnerCapability(ctx.user)) {
    return NextResponse.json(
      { ok: false, error: "Solo el dueño crea usuarios y perfiles." },
      { status: 403 }
    );
  }
  return ctx;
}

export async function GET() {
  const ctx = await requireOwner();
  if (ctx instanceof NextResponse) return ctx;

  const [users, spaces] = await Promise.all([listMaintainedUsers(), listPlatformSpaceNames()]);
  return NextResponse.json({
    ok: true,
    users,
    spaces,
  });
}

export async function POST(request: Request) {
  const ctx = await requireOwner();
  if (ctx instanceof NextResponse) return ctx;

  const body = (await request.json().catch(() => null)) as {
    displayName?: string;
    email?: string;
    profile?: string;
    tenantId?: string | null;
  } | null;

  if (!body?.profile || !isOwnerProfileId(body.profile)) {
    return NextResponse.json({ ok: false, error: "Elige un perfil." }, { status: 400 });
  }

  try {
    const password = randomBytes(18).toString("base64url");
    const created = await writeNelzuriIdentity({
      op: "user.create",
      actorUserId: ctx.user._id,
      displayName: body.displayName ?? "",
      email: body.email ?? "",
      profile: body.profile,
      tenantId: body.tenantId ?? "",
      password,
    });
    if (!created.ok) {
      const status = created.reason === "exists" ? 409 : created.status || 400;
      return NextResponse.json(
        { ok: false, error: created.reason === "exists" ? "Ese correo ya tiene cuenta." : "No se pudo crear el usuario." },
        { status }
      );
    }
    return NextResponse.json({
      ok: true,
      user: {
        email: created.email,
        displayName: body.displayName ?? "",
        profile: body.profile,
        password,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "No se pudo crear el usuario.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const ctx = await requireOwner();
  if (ctx instanceof NextResponse) return ctx;

  const body = (await request.json().catch(() => null)) as {
    userId?: string;
    displayName?: string;
    profile?: string;
  } | null;
  if (
    !body?.userId ||
    (body.profile !== "platform_owner" && body.profile !== "platform_operator")
  ) {
    return NextResponse.json({ ok: false, error: "Elige un perfil." }, { status: 400 });
  }

  try {
    const saved = await writeNelzuriIdentity({
      op: "user.profile",
      actorUserId: ctx.user._id,
      userId: body.userId,
      displayName: body.displayName ?? "",
      profile: body.profile,
    });
    if (!saved.ok) {
      const status = saved.reason === "not_found" ? 404 : saved.status || 400;
      return NextResponse.json({ ok: false, error: "No se pudo guardar la cuenta." }, { status });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "No se pudo guardar la cuenta.";
    const status = message === "No encontramos esa cuenta." ? 404 : 400;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}
