import { NextResponse } from "next/server";
import { requirePlatformOperator } from "@/core/identity/middleware/guards";
import { parseContractPatch, resolveContractedApps } from "@/lib/desktop/contract";
import { noteCommercialActivation } from "@/lib/desktop/attention-store";
import { mongoAppRequestStore } from "@/lib/desktop/store";
import { writeAudit } from "@/lib/identity/audit";
import { writeNelzuriIdentity } from "@/lib/identity/nelzuri-identity-client";

interface RouteParams {
  params: Promise<{ tenantId: string }>;
}

export async function POST(request: Request, { params }: RouteParams) {
  const ctx = await requirePlatformOperator();
  if (ctx instanceof NextResponse) return ctx;

  const { tenantId } = await params;
  const decoded = decodeURIComponent(tenantId);
  const body = (await request.json().catch(() => null)) as {
    contractedApps?: unknown;
    aprendeHoyEntryUrl?: unknown;
  } | null;
  const patch = parseContractPatch({
    contractedApps: body?.contractedApps,
    aprendeHoyEntryUrl: body?.aprendeHoyEntryUrl,
  });
  if (!patch.ok) return NextResponse.json({ ok: false }, { status: 400 });

  const written = await writeNelzuriIdentity({
    op: "contract.set",
    actorUserId: ctx.user._id,
    tenantId: decoded,
    contractedApps: patch.contractedApps,
    aprendeHoyEntryUrl: patch.aprendeHoyEntryUrl,
  });
  if (!written.ok) {
    const status = written.reason === "not_found" ? 404 : written.status === 403 ? 403 : 400;
    return NextResponse.json({ ok: false, reason: written.reason ?? "denied" }, { status });
  }

  const added = written.added ?? [];
  const store = mongoAppRequestStore();
  for (const appId of added) {
    if (appId !== "growth-os" && appId !== "cumple" && appId !== "aprende-hoy" && appId !== "rrhh") {
      continue;
    }
    await store.fulfillOpen(decoded, appId);
    await noteCommercialActivation({
      tenantId: decoded,
      appId,
      actorUserId: ctx.user._id,
      actorName: ctx.user.displayName,
    }).catch(() => null);
  }

  const appsChanged = written.appsChanged === true;
  const entryChanged = written.entryChanged === true;
  if (appsChanged || entryChanged) {
    await writeAudit({
      scope: "platform",
      userId: ctx.user._id,
      action: "platform.space.contract",
      entity: "tenant",
      entityId: decoded,
      metadata: {
        contractedApps: patch.contractedApps,
        appsChanged,
        entryChanged,
      },
    });
  }

  return NextResponse.json({
    ok: true,
    contractedApps: resolveContractedApps({
      tenantId: decoded,
      contractedApps: patch.contractedApps,
    }),
  });
}
