import { NextResponse } from "next/server";
import { deskIssuerFromRequest } from "@/lib/connect/desk";
import { writeNelzuriIdentity } from "@/lib/identity/nelzuri-identity-client";
import { loadSessionContext } from "@/lib/identity/sessions";
import { publicInternalError } from "@/core/security/public-error";

export const dynamic = "force-dynamic";

/**
 * Pide el código a NELZURI.
 * El plan (`contractedApps`) y la membresía se leen allá; esta ruta no los resuelve ni los guarda.
 */
export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  const [session, parsed] = await Promise.all([
    loadSessionContext(),
    request.json().catch(() => null),
  ]);
  if (!session) {
    return NextResponse.json({ ok: false, error: "No autenticado." }, { status: 401, headers });
  }

  const body = parsed as { appId?: unknown; transactionHash?: unknown } | null;
  const appId = typeof body?.appId === "string" ? body.appId : "";
  const transactionHash = typeof body?.transactionHash === "string" ? body.transactionHash : "";
  const tenantId = session.session.tenantId?.trim() ?? "";

  try {
    const issued = await writeNelzuriIdentity({
      op: "launch.issue",
      actorUserId: session.user._id,
      tenantId,
      appId,
      transactionHash,
      issuerOrigin: deskIssuerFromRequest(request),
    });
    if (!issued.ok || !issued.code || !issued.callback || !issued.expiresAt) {
      const status = issued.status === 503 ? 503 : 403;
      return NextResponse.json({ ok: false, reason: issued.reason ?? "denied" }, { status, headers });
    }
    return NextResponse.json(
      { ok: true, callback: issued.callback, code: issued.code, expiresAt: issued.expiresAt },
      { headers }
    );
  } catch (error) {
    return publicInternalError("connect-launch", error);
  }
}
