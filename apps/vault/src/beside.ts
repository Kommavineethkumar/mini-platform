// Signing in needs the site and Vault at once: the username and the 2FA code are here, the boxes for them are there. From the main
// area the site would take Vault's place, and the clipboard is cleared when Vault is hidden. So Vault opens in the side panel on
// the same login first. Only the login's id and the time are handed over, as for a password change (changeCore.ts).

export interface BesideParams { openLogin: string; at: number }
const FRESH_MS = 60_000;

export const besideParams = (id: string, now = Date.now()): BesideParams => ({ openLogin: id, at: now });
/** The login a hand-over names. An old one (Mini puts the side panel back when it starts) opens nothing. */
export function loginFromParams(params: unknown, now = Date.now()): string | null {
  const p = params && typeof params === "object" ? params as Partial<BesideParams> : {};
  return typeof p.openLogin === "string" && p.openLogin.length <= 200 && typeof p.at === "number" && Math.abs(now - p.at) < FRESH_MS ? p.openLogin : null;
}
