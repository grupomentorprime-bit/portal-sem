import { NextResponse } from "next/server";
import { getSessionSecret, isSecureCookieFromHeaders, SESSION_COOKIE } from "@/core/identity/auth/config";
import { sealSessionId } from "@/lib/identity/session-cookie";
import { publicOriginFromHost } from "@/core/tenant/hosts";
import { allowedCumpleBase, deskOriginFromEnv } from "@/lib/connect/desk";
import {
  escritorioReturnHref,
  growthOsCallbackOrigin,
  normalizeOrigin,
  productLandingUrl,
  productSessionCookieOptions,
  readCallbackSubmission,
} from "@/lib/connect/policy";
import {
  institutionalModulePath,
  planGrowthOsSession,
  planInstitutionalSession,
} from "@/lib/identity/nelzuri-authority";
import { readNelzuriAuthority } from "@/lib/identity/nelzuri-authority-client";
import { readConnectSecret } from "@/lib/connect/secret";
import { createSession } from "@/lib/identity/sessions";
import { publicInternalError } from "@/core/security/public-error";
import { absoluteCallbackExit, nelzuriEscritorioUrl } from "@/lib/nelzuri-app";

export const dynamic = "force-dynamic";

function destinationFromRequest(request: Request): string {
  const url = new URL(request.url);
  const forwarded = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  return publicOriginFromHost(forwarded || url.host) ?? url.origin;
}

function backToDesk(requestOrigin: string): NextResponse {
  const href = nelzuriEscritorioUrl() ?? escritorioReturnHref(requestOrigin, deskOriginFromEnv());
  const response = NextResponse.redirect(absoluteCallbackExit(requestOrigin, href), 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export async function GET() {
  return new NextResponse(null, {
    status: 405,
    headers: {
      Allow: "POST",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function portalOrigin(): string | null {
  return normalizeOrigin(process.env.APP_URL) ?? normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL);
}

function deskOrigin(): string | null {
  const raw = process.env.NELZURI_APP_URL?.trim() ?? "";
  if (!/^https?:\/\//.test(raw)) return null;
  return normalizeOrigin(raw);
}

/** El escritorio canjea en su base. Growth OS abre la sesión en la suya y entra a /admin. */
async function openGrowthOs(request: Request, requestOrigin: string): Promise<NextResponse | null> {
  const desk = deskOrigin();
  const self = growthOsCallbackOrigin({
    requestOrigin,
    configuredOrigin: portalOrigin(),
    nodeEnv: process.env.NODE_ENV,
  });
  const issuer = normalizeOrigin(request.headers.get("origin"));
  if (!desk || !self || issuer !== desk) return null;

  const form = await request.formData().catch(() => null);
  const code = form?.get("code");
  const transaction = form?.get("transaction");
  if (typeof code !== "string" || typeof transaction !== "string") return backToDesk(requestOrigin);

  const secret = readConnectSecret();
  if (!secret) return backToDesk(requestOrigin);

  const exchanged = await fetch(`${desk}/api/connect/exchange`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${secret}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      code,
      transaction,
      destinationOrigin: self,
      issuerOrigin: desk,
    }),
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null);
  const body = (await exchanged?.json().catch(() => null)) as {
    ok?: boolean;
    appId?: string;
    userId?: string;
    tenantId?: string;
  } | null;
  if (!exchanged?.ok || !body?.ok || !body.userId) {
    return backToDesk(requestOrigin);
  }

  const authority = await readNelzuriAuthority(body.userId);
  const modulePath = institutionalModulePath(body.appId ?? "");
  const plan = modulePath
    ? planInstitutionalSession({
        exchangeOk: true,
        appId: body.appId,
        userId: body.userId,
        tenantId: body.tenantId,
        authority,
      })
    : planGrowthOsSession({
        exchangeOk: true,
        appId: body.appId,
        userId: body.userId,
        tenantId: body.tenantId,
        authority,
      });
  if (!plan.ok) return backToDesk(requestOrigin);
  if (!modulePath && body.appId !== "growth-os") return backToDesk(requestOrigin);

  const session = await createSession({
    userId: plan.userId,
    tenantId: plan.tenantId,
    authority: plan.authority,
  });
  const response = NextResponse.redirect(`${self}${modulePath ?? "/admin"}`, 303);
  response.cookies.set(SESSION_COOKIE, sealSessionId(session._id, getSessionSecret()), {
    httpOnly: true,
    secure: isSecureCookieFromHeaders(request.headers),
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const requestOrigin = destinationFromRequest(request);
  // El navegador no presenta el secreto. Si lo trae, no se usa y no hay sesión.
  if (request.headers.get("authorization")) return backToDesk(requestOrigin);

  const growth = await openGrowthOs(request, requestOrigin);
  if (growth) return growth;

  const form = await request.formData().catch(() => null);
  const bodyCode = form?.get("code");
  const bodyTransaction = form?.get("transaction");
  const base = allowedCumpleBase();
  const submission = readCallbackSubmission({
    method: "POST",
    queryCode: url.searchParams.has("code") ? (url.searchParams.get("code") ?? "") : null,
    bodyCode: typeof bodyCode === "string" ? bodyCode : null,
    bodyTransaction: typeof bodyTransaction === "string" ? bodyTransaction : null,
    originHeader: request.headers.get("origin"),
    requestOrigin,
    allowedIssuer: deskOriginFromEnv(),
    spaceBaseDomain: base,
  });
  if (!submission.ok) return backToDesk(requestOrigin);

  try {
    const secret = readConnectSecret();
    const desk = deskOrigin();
    if (!secret || !desk) return backToDesk(submission.destinationOrigin);
    const exchanged = await fetch(`${desk}/api/connect/exchange`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        code: submission.code,
        transaction: submission.transaction,
        destinationOrigin: submission.destinationOrigin,
        issuerOrigin: submission.issuerOrigin,
      }),
      signal: AbortSignal.timeout(8_000),
    }).catch(() => null);
    const redeemed = (await exchanged?.json().catch(() => null)) as {
      ok?: boolean;
      userId?: string;
      tenantId?: string;
    } | null;
    if (!exchanged?.ok || !redeemed?.ok || !redeemed.userId || !redeemed.tenantId) {
      return backToDesk(submission.destinationOrigin);
    }

    const landing = productLandingUrl(submission.destinationOrigin, base);
    if (!landing) return backToDesk(submission.destinationOrigin);

    const session = await createSession({
      userId: redeemed.userId,
      tenantId: redeemed.tenantId,
      audience: "cumple",
    });
    const response = NextResponse.redirect(landing, 303);
    response.cookies.set(
      SESSION_COOKIE,
      sealSessionId(session._id, getSessionSecret()),
      productSessionCookieOptions(isSecureCookieFromHeaders(request.headers))
    );
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch (error) {
    return publicInternalError("connect-callback", error);
  }
}
