/** URL del escritorio separado. Sin NELZURI_APP_URL no hay enlace. */
export function nelzuriEscritorioUrl(): string | null {
  const base = process.env.NELZURI_APP_URL?.trim().replace(/\/$/, "") ?? "";
  if (!/^https?:\/\//.test(base)) return null;
  return `${base}/escritorio`;
}

/** A dónde manda el portal cuando antes iba a /escritorio. */
export function portalDeskRedirect(): string {
  return nelzuriEscritorioUrl() ?? "/admin";
}
