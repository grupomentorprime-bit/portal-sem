import { createHmac, timingSafeEqual } from "node:crypto";

const VERSION = "v1";

/** `allow` es la ventana abierta: el `_id` pelado sigue abriendo el mismo documento. */
export type UnsignedSessionCookie = "reject" | "allow";

function signature(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body, "utf8").digest("base64url");
}

function sameSignature(presented: string, expected: string): boolean {
  const left = Buffer.from(presented);
  const right = Buffer.from(expected);
  if (left.length === 0 || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Firma el `_id` de la sesión. El documento no cambia: al abrir, vuelve el mismo id.
 * El id no puede llevar puntos; si no, la firma no se puede separar.
 */
export function sealSessionId(sessionId: string, secret: string): string {
  const id = sessionId.trim();
  const key = secret.trim();
  if (!id || id.includes(".") || id.length > 200) {
    throw new Error("El id de sesión no se puede firmar.");
  }
  if (!key) throw new Error("SESSION_SECRET es obligatorio.");
  const body = `${VERSION}.${id}`;
  return `${body}.${signature(body, key)}`;
}

/**
 * Devuelve el `_id` si la firma cierra, o si la ventana todavía acepta el id pelado.
 * Una firma distinta, cortada o ausente al cerrar la ventana no abre nada.
 */
export function openSessionCookie(
  value: string | null | undefined,
  secret: string,
  unsigned: UnsignedSessionCookie
): string | null {
  const raw = value?.trim() ?? "";
  const key = secret.trim();
  if (!raw || !key) return null;

  const parts = raw.split(".");
  if (parts.length === 3 && parts[0] === VERSION) {
    const id = parts[1] ?? "";
    const body = `${VERSION}.${id}`;
    if (!id || !sameSignature(parts[2] ?? "", signature(body, key))) return null;
    return id;
  }

  if (unsigned === "allow" && parts.length === 1 && raw.length <= 200) return raw;
  return null;
}

/** Cerrada salvo `AH_SESSION_UNSIGNED=allow`. Al finalizar, el id pelado se rechaza. */
export function unsignedSessionCookieMode(
  env: string | undefined = process.env.AH_SESSION_UNSIGNED
): UnsignedSessionCookie {
  return env?.trim().toLowerCase() === "allow" ? "allow" : "reject";
}
