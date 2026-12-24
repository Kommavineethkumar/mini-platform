// The rules behind "Change password" (ChangePassword.tsx), without the screen.
//
// Mini's `vault/saveLogin` takes a site and a sign-in name, not an item: it changes the password of the login that has
// both, the one changed last when there are several, and makes a new login when none has them
// (crates/mini-caps/src/vault_cap.rs, `save_login`). So Vault offers to save only when that can be no other login than
// the one on screen, and reads back which login Mini says it changed.
import { siteUrl, type Item } from "./core";

/** The host Mini matches a site by: the same steps as `host_of` in vault.rs. Empty when they do not lead to a plain host name. */
export function siteHost(site: string | undefined): string {
  let host = (site ?? "").trim().toLowerCase();
  const scheme = host.indexOf("://");
  if (scheme >= 0) host = host.slice(scheme + 3);
  host = host.split(/[/?#]/)[0] ?? "";
  host = host.slice(host.lastIndexOf("@") + 1);
  host = host.replace(/^([^:]*):\d*$/, "$1");
  return host.length <= 253 && /^[\p{L}\p{M}\p{N}._-]+$/u.test(host) ? host : "";
}

export type SaveTarget = { ok: true; site: string; username: string } | { ok: false; why: string };

/** What to hand to `saveLogin` for this login, or why it could reach another one. */
export function saveTarget(item: Item, items: Item[]): SaveTarget {
  const site = siteHost(item.site);
  const username = item.username ?? "";
  if (item.kind !== "login" || !site) return { ok: false, why: "This login has no web address Mini can match, so its password cannot be saved from here." };
  if (!username) return { ok: false, why: "This login has no username, so saving here could change the wrong one." };
  // Mini trims the name it is given, so one saved with a space at its end would not be found and a second login made.
  if (/^[\s\u0085]|[\s\u0085]$/.test(username)) return { ok: false, why: "This login’s username starts or ends with a space, so saving here would make a second login." };
  const twin = items.find(other => other.id !== item.id && other.kind === "login" && siteHost(other.site) === site && (other.username ?? "") === username);
  if (twin) return { ok: false, why: `“${twin.name}” has the same site and username, so saving here could change the wrong one.` };
  return { ok: true, site, username };
}

/** The page the web standard names for changing a password on a site (W3C "A Well-Known URL for Changing Passwords"). */
export function passwordPageUrl(site: string | undefined): string | null {
  const url = siteUrl(site);
  return url && new URL("/.well-known/change-password", url).href;
}

/**
 * Pressing step 1 in the main area would put the site where Vault is, and a hidden Vault drops the new password. So Vault
 * opens again in the side panel and is told which login to go on with: its id and when, never anything about a password.
 */
export interface ChangeParams { changePassword: string; at: number }
const FRESH_MS = 60_000;
/** The login a hand-over names. An old one (Mini puts the side panel back when it starts) is not a wish to change anything now. */
export function changeFromParams(params: unknown, now = Date.now()): string | null {
  const p = params && typeof params === "object" ? params as Partial<ChangeParams> : {};
  return typeof p.changePassword === "string" && p.changePassword.length <= 200 && typeof p.at === "number" && Math.abs(now - p.at) < FRESH_MS ? p.changePassword : null;
}

/** Which login Mini says now holds the password. Null when the answer is not one: nothing is called saved then. */
export function savedId(answer: unknown): string | null {
  const a = answer as { status?: unknown; item?: { id?: unknown } } | null;
  return (a?.status === "updated" || a?.status === "unchanged" || a?.status === "created") && typeof a.item?.id === "string" ? a.item.id : null;
}
