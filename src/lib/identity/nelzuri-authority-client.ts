import "server-only";

import { readConnectSecret } from "@/lib/connect/secret";
import { parseNelzuriAuthority, type NelzuriAuthority } from "@/lib/identity/nelzuri-authority";

function nelzuriOrigin(): string | null {
  const base = process.env.NELZURI_APP_URL?.trim().replace(/\/$/, "") ?? "";
  if (!/^https?:\/\//.test(base)) return null;
  return base;
}

/** Lee persona, membresías, roles, permisos y plan. No escribe. */
export async function readNelzuriAuthority(userId: string): Promise<NelzuriAuthority | null> {
  const origin = nelzuriOrigin();
  const secret = readConnectSecret();
  const id = userId.trim();
  if (!origin || !secret || !id) return null;

  const response = await fetch(`${origin}/api/connect/authority`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${secret}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ userId: id }),
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null);
  if (!response?.ok) return null;

  const body = await response.json().catch(() => null);
  return parseNelzuriAuthority(body);
}

/** Misma lectura que `readNelzuriAuthority`, partiendo del correo que autenticó Keycloak. */
export async function readNelzuriAuthorityByEmail(email: string): Promise<NelzuriAuthority | null> {
  const origin = nelzuriOrigin();
  const secret = readConnectSecret();
  const id = email.trim().toLowerCase();
  if (!origin || !secret || !id.includes("@")) return null;

  const response = await fetch(`${origin}/api/connect/resolve`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${secret}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ email: id }),
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null);
  if (!response?.ok) return null;

  const body = await response.json().catch(() => null);
  return parseNelzuriAuthority(body);
}
