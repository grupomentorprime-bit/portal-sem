import { NextResponse } from "next/server";
import { isSecureCookieFromHeaders, SESSION_COOKIE } from "@/core/identity/auth/config";
import { publicOriginFromHost } from "@/core/tenant/hosts";
import { auditConnect } from "@/lib/connect/audit";
import { readConnectAccess } from "@/lib/connect/access";
import { allowedCumpleBase, deskOriginFromEnv } from "@/lib/connect/desk";
import {
  escritorioReturnHref,
  growthOsConnectLanding,
  isGrowthOsReceiverOrigin,
  isLaunchCode,
  isTransactionVerifier,
  nelzuriConnectIssuer,
  nelzuriEscritorioHref,
  parseGrowthOsConnectExchange,
  productLandingUrl,
  productSessionCookieOptions,
  readCallbackSubmission,
} from "@/lib/connect/policy";
import { ensureGrowthOsConnectIdentity } from "@/lib/connect/growth-os-identity";
import { redeemLaunchCode } from "@/lib/connect/protocol";
import { readConnectSecret, readPreviousConnectSecret } from "@/lib/connect/secret";
import { connectSecretHasEntropy } from "@/lib/connect/secret-policy";
import { mongoLaunchCodeStore } from "@/lib/connect/store";
import { createSession } from "@/lib/identity/sessions";
import { publicInternalError } from "@/core/security/public-error";

export const dynamic = "force-dynamic";

function destinationFromRequest(request: Request): string {
  const url = new URL(request.url);
  const forwarded = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  return publicOriginFromHost(forwarded || url.host) ?? url.origin;
}

function nelzuriDeskOrigin(): string {
  return nelzuriEscritorioHref().replace(/\/escritorio$/, "");
}

function absoluteHref(requestOrigin: string, href: string): string {
  if (href.startsWith("http://") || href.startsWith("https://")) return href;
  return `${requestOrigin}${href.startsWith("/") ? href : `/${href}`}`;
}

function backToDesk(requestOrigin: string): NextResponse {
  const href = isGrowthOsReceiverOrigin(requestOrigin)
    ? `${nelzuriDeskOrigin()}/escritorio`
    : absoluteHref(requestOrigin, escritorioReturnHref(requestOrigin, deskOriginFromEnv()));
  const response = NextResponse.redirect(href, 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

function growthOsExchangeSecrets(): string[] {
  const seen = new Set<string>();
  const secrets: string[] = [];
  for (const value of [
    process.env.GROWTH_OS_CONNECT_SECRET,
    process.env.GROWTH_OS_CONNECT_SECRET_PREVIOUS,
    readConnectSecret(),
    readPreviousConnectSecret(),
  ]) {
    const secret = value?.trim() ?? "";
    if (!connectSecretHasEntropy(secret) || seen.has(secret)) continue;
    seen.add(secret);
    secrets.push(secret);
  }
  return secrets;
}

async function openGrowthOs(request: Request, requestOrigin: string): Promise<NextResponse> {
  const url = new URL(request.url);
  if (url.searchParams.has("code")) return backToDesk(requestOrigin);

  const issuer = nelzuriConnectIssuer({
    originHeader: request.headers.get("origin"),
    destinationOrigin: requestOrigin,
    configuredDesk: process.env.NELZURI_APP_URL ?? null,
    nodeEnv: process.env.NODE_ENV,
  });
  if (!issuer) return backToDesk(requestOrigin);

  const form = await request.formData().catch(() => null);
  const code = typeof form?.get("code") === "string" ? String(form.get("code")).trim() : "";
  const transaction =
    typeof form?.get("transaction") === "string" ? String(form.get("transaction")).trim() : "";
  if (!isLaunchCode(code) || !isTransactionVerifier(transaction)) return backToDesk(requestOrigin);

  const secrets = growthOsExchangeSecrets();
  if (secrets.length === 0) return backToDesk(requestOrigin);

  let exchanged: Response | null = null;
  for (const secret of secrets) {
    exchanged = await fetch(`${issuer}/api/connect/exchange`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        code,
        transaction,
        destinationOrigin: requestOrigin,
        issuerOrigin: issuer,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    }).catch(() => null);
    if (exchanged?.status !== 401) break;
  }
  const snapshot = parseGrowthOsConnectExchange(await exchanged?.json().catch(() => null));
  const landing = growthOsConnectLanding(snapshot?.appId);
  if (!exchanged?.ok || !snapshot || !landing) {
    return backToDesk(requestOrigin);
  }

  const ready = await ensureGrowthOsConnectIdentity(snapshot);
  if (!ready) return backToDesk(requestOrigin);

  const session = await createSession({
    userId: snapshot.userId,
    tenantId: snapshot.tenantId,
  });
  const response = NextResponse.redirect(`${requestOrigin}${landing}`, 303);
  response.cookies.set(
    SESSION_COOKIE,
    session._id,
    productSessionCookieOptions(isSecureCookieFromHeaders(request.headers))
  );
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

export async function POST(request: Request) {
  const url = new URL(request.url);
  const requestOrigin = destinationFromRequest(request);
  // El navegador no presenta el secreto. Si lo trae, no se usa y no hay sesión.
  if (request.headers.get("authorization")) return backToDesk(requestOrigin);

  if (isGrowthOsReceiverOrigin(requestOrigin)) {
    try {
      return await openGrowthOs(request, requestOrigin);
    } catch (error) {
      return publicInternalError("connect-callback", error);
    }
  }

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
    const redeemed = await redeemLaunchCode({
      now: new Date(),
      secret,
      previousSecret: readPreviousConnectSecret(),
      providedSecret: secret ?? "",
      code: submission.code,
      transaction: submission.transaction,
      destinationOrigin: submission.destinationOrigin,
      issuerOrigin: submission.issuerOrigin,
      accessFor: (ticket) => readConnectAccess(ticket),
      store: mongoLaunchCodeStore(),
      audit: auditConnect,
    });
    if (!redeemed.ok) return backToDesk(submission.destinationOrigin);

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
      session._id,
      productSessionCookieOptions(isSecureCookieFromHeaders(request.headers))
    );
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch (error) {
    return publicInternalError("connect-callback", error);
  }
}
