// Look again (browse.html#look-again): sites the person signed in to through Mini are not kept. The hub keeps a page's text
// "never [from] private windows, the Vault or your never-store list", and the Labs table names the gap: "sign-in detection is a
// guess" (core/lookAgain.ts looksSignedIn reads a password field or an account address, and a members-only page at an ordinary
// address slips through). Mini does know for certain when the person signs in through its own controls: a login filled from the
// Vault (the offer by a sign-in field, or the site panel) or the Browser's own sign-in dialog answered. From then on the pages of
// that site are what one person sees, so the site joins a short list of its own: nothing more of it is read, and what was kept of
// it is forgotten. Pure: the live half is in src/lookAgain.ts (noteSignedIn).
//
// Only the host is stored (never a user name, a login or a page), on this device, outside what Forget clears (the list keeps pages
// out, like the person's own never-store list). A site stays on it for 30 days after the last sign-in or visit to it, so a site
// left alone drops off; signing in again, or visiting it again, keeps it on. The switch going off clears the list with the rest.

/** storage.kv key of the list. Outside the snapshot prefix on purpose: Forget clears what Mini saw, not what keeps pages out. */
export const SIGNED_IN_KV_KEY = "browser.lookAgainSignedIn";
/**
 * One site on the list. `by: "page"` when the sign-in was seen on the page's own form (core/lookAgainPageSignIn.ts) rather than
 * through Mini's controls; History words it that way. Absent on lists stored before it existed.
 */
export interface SignedInSite { host: string; at: number; by?: "page" }
export interface SignedInList { v: 1; sites: SignedInSite[] }
/** Most sites on the list; the ones signed in to or visited longest ago go first. */
export const MAX_SIGNED_IN = 200;
/** A site stays on the list this long after the last sign-in to it, or visit to it. */
export const SIGNED_IN_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
/** A visit renews a site's place on the list at most this often, so loading its pages does not write each time. */
export const SIGNED_IN_TOUCH_MS = 24 * 60 * 60 * 1000;

/** Labels that name a sign-in or account front door: a sign-in at login.example.com signs in to example.com. */
const DOOR_LABEL = /^(login|signin|sign-in|auth|accounts?|sso|id|secure|my)$/i;
const HOST_CHARS = /^[a-z0-9.\-[\]:]+$/i;

/**
 * The site a sign-in at `host` covers: lower case, without a port, a leading "www." or one sign-in label (login., accounts., …)
 * when at least two labels are left. An IP address stays as it is. Null for anything that is not a host.
 */
export function signedInSiteOf(host: string): string | null {
  let h = host.trim().toLowerCase();
  if (!h) return null;
  if (h.startsWith("[")) { const end = h.indexOf("]"); return end > 1 ? h.slice(0, end + 1) : null; }
  h = h.replace(/:\d+$/, "").replace(/\.$/, "");
  if (!h || !HOST_CHARS.test(h) || h.includes(":")) return null;
  if (/^\d+(\.\d+){3}$/.test(h)) return h;
  h = h.replace(/^www\./, "");
  const labels = h.split(".");
  if (labels.some((l) => !l)) return null;
  const first = labels[0];
  if (labels.length >= 3 && first !== undefined && DOOR_LABEL.test(first)) return labels.slice(1).join(".");
  return h;
}

/** The sites of a stored list, newest first: anything malformed, doubled or older than SIGNED_IN_KEEP_MS is dropped. */
export function readSignedInList(raw: unknown, now: number): SignedInSite[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as SignedInList).sites) ? (raw as SignedInList).sites : [];
  const out: SignedInSite[] = [];
  for (const s of list) {
    if (!s || typeof s !== "object") continue;
    const { host, at, by } = s as Partial<SignedInSite>;
    if (typeof host !== "string" || typeof at !== "number" || !Number.isFinite(at)) continue;
    const site = signedInSiteOf(host);
    if (!site || site !== host || now - at > SIGNED_IN_KEEP_MS || out.some((o) => o.host === site)) continue;
    out.push({ host: site, at: Math.min(at, now), ...(by === "page" ? { by } : {}) });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, MAX_SIGNED_IN);
}

/**
 * The list with `site` signed in to now, first. `by: "page"` for a sign-in on the page's own form; a site Mini itself signed in to
 * stays worded that way when the page's form is used later.
 */
export function withSignedIn(list: readonly SignedInSite[], site: string, now: number, by?: "page"): SignedInSite[] {
  const was = list.find((s) => s.host === site);
  const page = by === "page" && (!was || was.by === "page");
  return [{ host: site, at: now, ...(page ? { by: "page" as const } : {}) }, ...list.filter((s) => s.host !== site)].slice(0, MAX_SIGNED_IN);
}

/** The list without `site`. */
export const withoutSignedIn = (list: readonly SignedInSite[], site: string): SignedInSite[] => list.filter((s) => s.host !== site);

const covers = (host: string, site: string) => host === site || host.endsWith(`.${site}`);

/** The entry on the list that covers a page's host (the site itself or a subdomain of it), if any. */
export function signedInEntryFor(list: readonly SignedInSite[], host: string): SignedInSite | undefined {
  const h = host.toLowerCase().replace(/^www\./, "");
  return list.find((s) => covers(h, s.host));
}

/**
 * A visit to a page of a site on the list renews its place: the list as it should be stored, or null when nothing changes (the
 * host is on no entry, or its entry was renewed within SIGNED_IN_TOUCH_MS).
 */
export function touchSignedIn(list: readonly SignedInSite[], host: string, now: number): SignedInSite[] | null {
  const e = signedInEntryFor(list, host);
  if (!e || now - e.at < SIGNED_IN_TOUCH_MS) return null;
  return withSignedIn(list, e.host, now, e.by);
}

/** Where a list is kept: `compareExchange` answers undefined in a host that does not know it. */
export interface SignedInKv { get<T = unknown>(key: string): Promise<T | undefined>; set(key: string, value: unknown): Promise<void>; compareExchange?(key: string, expected: unknown, replacement: unknown): Promise<boolean | undefined> }
/**
 * Change the list stored at `key` over what another window may have stored since. `fn` answers null to change nothing, and nothing is
 * written once `may` says no. Answers the list as it is from now on.
 */
export async function changeSignedIn(kv: SignedInKv, key: string, may: () => boolean, fn: (sites: SignedInSite[], now: number) => SignedInSite[] | null): Promise<SignedInSite[]> {
  for (let attempt = 0; ; attempt++) {
    const now = Date.now(), raw = await kv.get<unknown>(key), stored = readSignedInList(raw, now), next = fn(stored, now);
    if (!next) return stored;
    if (!may()) return next;
    const value: SignedInList = { v: 1, sites: next }, swapped = await kv.compareExchange?.(key, raw, value);
    // The list keeps pages out, so after a few tries this sign-in is written whatever else changed.
    if (swapped === false && attempt < 3) continue;
    if (!swapped) await kv.set(key, value);
    return next;
  }
}
