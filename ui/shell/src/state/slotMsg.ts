// Keeping `init.view.slot` and the app token fresh for an iframe that is not reloaded (CONTRACT § 5).
// Pure helpers; the AppFrame component does the posting.

/** The slot an app is told it is in: an explicit override (hidden frames, pop-outs) wins over the layout slot. */
export const slotFor = (itemSlot: string, override?: string): string => override ?? itemSlot;

/** What to send after a move: the new slot when it differs from what the app was last told, else nothing. */
export function slotUpdate(lastSent: string, current: string): string | null {
  return lastSent === current ? null : current;
}

/** App tokens live 24 h (`POST /apps/{id}/token`); renew a little early. */
export const TOKEN_TTL_MS = 24 * 3600 * 1000;
export const TOKEN_RENEW_MS = 23 * 3600 * 1000;

/** Milliseconds until the token should be renewed, given when it expires (unix ms). Never below one minute. */
export function renewIn(expiresAt: number | undefined, now: number): number {
  if (!expiresAt || !Number.isFinite(expiresAt)) return TOKEN_RENEW_MS;
  return Math.max(60_000, expiresAt - now - (TOKEN_TTL_MS - TOKEN_RENEW_MS));
}
