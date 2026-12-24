// Look again (browse.html#look-again): the page-text snapshot store (first step) and the diff (second step).
//
// With the Browser's setting `labsLookAgain` on, the Browser keeps the Reader-extracted text of the pages you visit on this
// device for 30 days: per page (normalised address, per profile) the latest text and the one before it, so the next step can
// show what changed. Private tabs, agent tabs, pages that are not http(s), pages that look like a sign-in and sites on the
// never-store list (built in: mail, sign-in, banking and health hosts; plus the person's own "Never keep this site") are never
// kept. "Forget what Mini saw" deletes every snapshot. This file is the pure logic plus the store over `storage.kv`; the Browser's
// wiring (the switch, when a page is read) is src/lookAgain.ts.
//
// The diff. The baseline is the text the person last looked at: when a page comes back changed, the old text is kept as `prev`
// with `pending` set, and further visits (a reload included) keep comparing against it until the person opens the diff
// (`acknowledge`). Only changes worth showing count: timestamps, relative times, dates, counters and page-chrome numbers, a
// paragraph that only moved, whitespace, and paragraphs under MIN_PARAGRAPH_WORDS words are noise; a price, fare, percentage or
// the one figure a short paragraph is about is a real change, shown inline ("€22 → €24"). A page whose text changed (beyond noise) on
// each of the last CHURN_VISITS visits gets no chip, and its baseline simply follows the latest text.
//
// Seen, change by change (core/lookAgainSeen.ts): the baseline moves forward only once every change has been seen (its row on
// screen in the diff panel, or stepped to as a mark in the page). Until then `seen` holds the ids of the changes already seen, so
// the chip on the next visit counts only what is left, and a seen change stays seen when the page is read again.
import { plainDigits } from "./letters";
import { CHROME_AFTER_ELSE, CHROME_BEFORE_ELSE, CLOCK_ELSE, COUNTED_ELSE, MONTHS_ELSE, PAID_ELSE, RELATIVE_ELSE, WEEKDAYS_ELSE, WRITTEN_ELSE } from "./timeWords";
import { altName, modChord } from "./keyNames";
import { addSeen, allSeen, readSeenIds, seenAmong, unseenCount, unseenSuffix } from "./lookAgainSeen";

/** The Reload control's name and tooltip when it looks again (the Browser's own bar, and the shell's band through `toolbar.state.reload`). */
export const LOOK_AGAIN_LABEL = "Reload and show what changed since you last looked";
export const lookAgainTitle = (): string => `Reload and show what changed (${modChord("R")}). ${altName()}-click to only reload.`;

/** How long a version is kept after it was last seen. */
export const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
/** Most pages kept; the least recently seen go first. */
export const MAX_PAGES = 2000;
/** Most text kept per version: a longer page keeps its first part. Two versions stay well under the host's 1 MiB value cap. */
export const MAX_TEXT_CHARS = 100_000;
/** Most text kept in all (characters, both versions counted): about 16 MB for mostly Latin text. */
export const MAX_TOTAL_CHARS = 16_000_000;
/** Pages with less readable text than this are not worth a snapshot (an empty shell, an error page). */
export const MIN_WORDS = 30;
/** A paragraph with fewer words than this is noise for the diff (a button label, a byline, a counter). */
export const MIN_PARAGRAPH_WORDS = 4;
/** A page that changed on each of this many visits in a row rewrites itself (a front page, a feed): no chip for it. */
export const CHURN_VISITS = 3;

/** storage.kv keys: one index, one companion metadata index for O(1) site/profile/expiry filtering, one value per page. */
export const LOOK_KV = {
  prefix: "browser.lookAgain.",
  index: "browser.lookAgain.index",
  meta: "browser.lookAgain.meta",
  page: (k: string) => `browser.lookAgain.p.${k}`,
} as const;

export interface Version {
  text: string;
  /** When this text was first seen. */
  at: number;
  /** When this text was last seen (a visit with the same text moves it forward). */
  seen: number;
}
export interface Snapshot {
  url: string;
  /** `project-<key>` (core/identity.ts); absent = personal. */
  profile?: string;
  latest: Version;
  /** The text before `latest`, when the page changed between two visits; while `pending`, the baseline. */
  prev?: Version;
  /** `prev` is the text the person last looked at and the changes since have not been seen: the diff is prev → latest. */
  pending?: true;
  /** While `pending`: ids (core/lookAgainSeen.ts `changeIds`) of the changes of prev → latest the person has already seen. */
  seen?: string[];
  /** Visits in a row whose text changed beyond noise; at CHURN_VISITS or more the page gets no chip. Absent = 0. */
  streak?: number;
  /**
   * 2: read with the composed reading (open shadow roots and same-origin frames in place, core/lookAgainCompose.ts). Absent: an
   * older reading of the light DOM only, which says the same for a page without web components or frames.
   */
  format?: 2;
  /**
   * While `pending`: the person put the marks up on this page and left it with changes unseen, so the next look draws them again
   * quietly (src/lookAgainMarks.ts), also after Mini restarts. Goes with the baseline: once every change is seen, on Clear marks,
   * and with the snapshot (Forget, Never keep this site, 30 days, the switch going off).
   */
  marksKept?: true;
}
export interface IndexRow {
  k: string;
  seen: number;
  size: number;
  /**
   * When the person's visit the kept reading came from was (the newest visit to the page in its profile that History held when the
   * page was read). History deleting that visit, even with an older one left, takes the page's text with it (core/lookAgainHistoryTie.ts).
   * Absent: no visit was found (an older index, a list that could not be read).
   */
  v?: number;
}
export interface Index { v: 1; rows: IndexRow[] }
export interface Limits { keepMs: number; maxPages: number; maxTotalChars: number; maxTextChars: number }
export const DEFAULT_LIMITS: Limits = { keepMs: KEEP_MS, maxPages: MAX_PAGES, maxTotalChars: MAX_TOTAL_CHARS, maxTextChars: MAX_TEXT_CHARS };

// ---------------------------------------------------------------- addresses

/** Query parameters that only say where a click came from: dropped so one page is one snapshot. */
const TRACKING = new Set([
  "fbclid", "gclid", "gclsrc", "dclid", "gbraid", "wbraid", "msclkid", "yclid", "twclid", "ttclid", "li_fat_id", "igshid",
  "mc_cid", "mc_eid", "_ga", "_gl", "_hsenc", "_hsmi", "mkt_tok", "oly_anon_id", "oly_enc_id", "vero_id", "ref_src", "ref_url", "s_cid",
]);
const isTracking = (name: string) => { const n = name.toLowerCase(); return n.startsWith("utm_") || TRACKING.has(n); };

/**
 * The address a snapshot is filed under: http(s) only, no fragment, no tracking parameters, no user name or password.
 * Null for anything else (mini://, file:, data:, about:, a malformed address).
 */
export function normalisePageUrl(raw: string): string | null {
  const URLCtor = (globalThis as { URL?: typeof URL }).URL;
  if (!URLCtor || typeof raw !== "string") return null;
  let u: URL;
  try { u = new URLCtor(raw.trim()); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  u.hash = "";
  u.username = "";
  u.password = "";
  const keep = [...u.searchParams].filter(([name]) => !isTracking(name));
  u.search = keep.length ? `?${new URLSearchParams(keep).toString()}` : "";
  return u.href;
}

/** Whole path segments that mark an account area (`/login`, `/login.php`, `/settings/...`): a page there is not kept, since its text is likely about the person. */
const ACCOUNT_PATH = /(^|\/)(login|log-in|signin|sign-in|signup|sign-up|logout|auth|oauth2?|sso|saml|account|accounts|my-account|profile|settings|preferences|billing|checkout|cart|basket|wallet|payment|payments|orders|statements?|transactions|banking|inbox|messages|webmail|mychart|patient-portal|medical-records?|health-records?|admin|dashboard|2fa|mfa|password|reset-password)(\.[a-z0-9]+)?(\/|$)/i;
const ACCOUNT_HOST = /^(login|signin|auth|accounts?|sso|id|secure|mail|webmail|inbox|my|admin|dashboard|portal|billing|pay|checkout)\./i;
const PASSWORD_FIELD = /<input\b[^>]*\btype\s*=\s*["']?password\b/i;

/**
 * A cheap guess that the page is a sign-in or sits behind one: a password field in the page, or an address that names an account
 * area (accounts.example.com, /login, /settings, /checkout). Pages behind a sign-in at an ordinary address (a members-only article,
 * a doc in a web app) cannot be told apart cheaply and are kept; Forget clears them with the rest.
 */
export function looksSignedIn(url: string, html = ""): boolean {
  if (PASSWORD_FIELD.test(html)) return true;
  let u: URL;
  try { u = new URL(url); } catch { return true; }
  return ACCOUNT_HOST.test(u.hostname) || ACCOUNT_PATH.test(u.pathname);
}

// ---------------------------------------------------------------- the never-store list

/**
 * Sites whose pages are never kept, at any address: mail, sign-in services and password managers, banks, payments and money
 * apps, and health portals. A host matches an entry or any subdomain of it. Small on purpose: the address patterns in
 * looksSignedIn and NEVER_HOST_LABEL catch the rest of the common cases, and the person's own list ("Never keep this site") the others.
 */
export const NEVER_STORE_HOSTS: readonly string[] = [
  // mail
  "mail.google.com", "outlook.live.com", "outlook.office.com", "outlook.office365.com", "mail.yahoo.com", "mail.aol.com", "proton.me",
  "protonmail.com", "mail.zoho.com", "mail.zoho.eu", "fastmail.com", "tuta.com", "hey.com", "icloud.com", "gmx.net", "gmx.com", "web.de",
  // sign-in and passwords
  "accounts.google.com", "myaccount.google.com", "login.microsoftonline.com", "login.live.com", "account.microsoft.com", "appleid.apple.com",
  "account.apple.com", "okta.com", "auth0.com", "onelogin.com", "duosecurity.com", "1password.com", "lastpass.com", "bitwarden.com",
  "id.me", "login.gov",
  // banks, payments and money
  "paypal.com", "venmo.com", "cash.app", "wise.com", "revolut.com", "monzo.com", "n26.com", "starlingbank.com", "chase.com",
  "bankofamerica.com", "wellsfargo.com", "citi.com", "capitalone.com", "americanexpress.com", "discover.com", "usbank.com", "schwab.com",
  "fidelity.com", "vanguard.com", "robinhood.com", "coinbase.com", "klarna.com", "barclays.co.uk", "hsbc.com", "hsbc.co.uk",
  "lloydsbank.com", "natwest.com", "santander.co.uk", "ing.com", "commbank.com.au", "rbc.com", "td.com",
  // health
  "mychart.com", "zocdoc.com", "doctolib.fr", "doctolib.de", "nhsapp.service.nhs.uk", "followmyhealth.com", "myhealthrecord.gov.au",
  "kp.org", "onemedical.com", "teladoc.com", "23andme.com",
];

/** Host labels that name a bank, a patient portal or a mail service: netbank.example, mychart.example.org, webmail.example.net. */
const NEVER_HOST_LABEL = /(^|[.-])((online|net|e|web|mobile|my|secure|private)?bank(ing)?|mychart|patient-?portal|myhealth|health-?portal|e?mail|webmail)([.-]|$)/i;

/** The host an address is filed under for the never-store list: lower case, without a leading "www.". Null for non-http(s). */
export function siteOf(url: string): string | null {
  const u = normalisePageUrl(url);
  if (!u) return null;
  return new URL(u).hostname.toLowerCase().replace(/^www\./, "") || null;
}

const hostMatches = (host: string, entry: string) => host === entry || host.endsWith(`.${entry}`);

/** Whether an address is on the built-in never-store list or the person's own (`own`: hosts from "Never keep this site"). */
export function onNeverList(url: string, own: readonly string[] = []): boolean {
  const host = siteOf(url);
  if (!host) return true;
  const bare = host.replace(/^\[|\]$/g, "");
  return bare.endsWith(".bank") || NEVER_HOST_LABEL.test(bare.split(".").slice(0, -1).join(".")) || NEVER_STORE_HOSTS.some((e) => hostMatches(host, e)) || own.some((e) => hostMatches(host, e));
}

/** storage.kv key of the person's own never-store list. Outside LOOK_KV.prefix on purpose: Forget clears what Mini saw, not this. */
export const NEVER_KV_KEY = "browser.lookAgainNever";
export interface NeverList { v: 1; hosts: string[] }
/** Most hosts on the person's own list. */
export const MAX_NEVER_HOSTS = 500;

/** The hosts of a stored never-store list (anything malformed is dropped). */
export function readNeverList(raw: unknown): string[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as NeverList).hosts) ? (raw as NeverList).hosts : [];
  const out: string[] = [];
  for (const h of list) if (typeof h === "string" && /^[a-z0-9.\-[\]:]+$/i.test(h) && !out.includes(h.toLowerCase())) out.push(h.toLowerCase());
  return out.slice(0, MAX_NEVER_HOSTS);
}

/** Whether a tab's page may be kept at all, before anything is read from it. */
export function mayKeep(tab: { url: string; private?: boolean; agent?: boolean }, on: boolean, never: readonly string[] = []): boolean {
  if (!on || tab.private || tab.agent) return false;
  const url = normalisePageUrl(tab.url);
  return !!url && !looksSignedIn(url) && !onNeverList(url, never);
}

/** FNV-1a, twice with different seeds: a short stable key for a profile and address (the snapshot keeps both to check). */
export function snapshotKey(url: string, profile?: string): string {
  const s = `${profile ?? ""}\n${url}`;
  const fnv = (seed: number) => {
    let h = seed >>> 0;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, "0");
  };
  return fnv(0x811c9dc5) + fnv(0x2f9be6cd);
}

// ---------------------------------------------------------------- versions

const sizeOf = (s: Snapshot) => s.latest.text.length + (s.prev?.text.length ?? 0);

/** Drop versions not seen for `keepMs`. Undefined when nothing is left. */
export function expire(s: Snapshot | undefined, now: number, keepMs = KEEP_MS): Snapshot | undefined {
  if (!s || now - s.latest.seen > keepMs) return undefined;
  if (s.prev && now - s.prev.seen > keepMs) { const { prev: _old, pending: _p, seen: _s, marksKept: _m, ...rest } = s; return rest; }
  return s;
}

/**
 * A new reading of a page: the same text moves `latest.seen` forward and keeps the earlier version; a different text becomes
 * `latest`. The old latest becomes `prev`, unless the person has not yet seen the changes since an older baseline: then that
 * baseline stays as `prev` (still `pending`), so a reload does not erase the change. A change that is only noise, a page back to
 * the text the person saw, or a page that churns (CHURN_VISITS changed visits in a row) leaves nothing pending.
 * A snapshot for another address (a key collision) is replaced.
 */
export function applyCapture(existing: Snapshot | undefined, cap: { url: string; profile?: string; text: string; format?: 2; shadow?: boolean }, now: number, limits: Limits = DEFAULT_LIMITS): Snapshot {
  const text = cap.text.length > limits.maxTextChars ? cap.text.slice(0, limits.maxTextChars) : cap.text;
  const same = existing && existing.url === cap.url && (existing.profile ?? "") === (cap.profile ?? "") ? expire(existing, now, limits.keepMs) : undefined;
  // The first composed reading of a page whose web components or frames hold text: the older light-DOM reading did not say the
  // same thing, so it starts again from this one rather than showing text that was always there as added.
  const base = same && !same.format && cap.format === 2 && cap.shadow ? undefined : same;
  const who = { ...(cap.profile ? { url: cap.url, profile: cap.profile } : { url: cap.url }), ...(cap.format === 2 || base?.format === 2 ? { format: 2 as const } : {}) };
  if (!base) return { ...who, latest: { text, at: now, seen: now } };
  if (base.latest.text === text) {
    return { ...who, latest: { ...base.latest, seen: now }, ...(base.prev ? { prev: base.prev } : {}), ...(base.pending && base.prev ? { pending: true as const } : {}), ...(base.pending && base.prev && base.seen?.length ? { seen: base.seen } : {}), ...(base.pending && base.prev && base.marksKept ? { marksKept: true as const } : {}) };
  }
  const latestDiff = meaningfulChanges(base.latest.text, text);
  const changed = latestDiff.entries.length > 0;
  const streak = changed ? (base.streak ?? 0) + 1 : 0;
  const baseline = base.pending && base.prev ? base.prev : base.latest;
  let baselineDiff: Meaningful | undefined;
  let pending = false;
  if (streak < CHURN_VISITS && baseline.text !== text) {
    if (baseline === base.latest) {
      pending = changed;
    } else {
      baselineDiff = meaningfulChanges(baseline.text, text);
      pending = baselineDiff.entries.length > 0;
    }
  }
  // Changes already seen against the same baseline stay seen; when the page now holds only seen changes, the baseline moves on.
  let seen: string[] = [];
  if (pending && baseline !== base.latest && base.seen?.length) {
    const entries = (baselineDiff ?? meaningfulChanges(baseline.text, text)).entries;
    seen = seenAmong(entries, base.seen);
    if (allSeen(entries, seen)) { pending = false; seen = []; }
  }
  // Kept marks stay with the same baseline: a page that changed again while its changes were unseen still has them drawn.
  const marksKept = pending && baseline !== base.latest && base.marksKept === true;
  return { ...who, latest: { text, at: now, seen: now }, prev: pending ? baseline : base.latest, ...(pending ? { pending: true as const } : {}), ...(seen.length ? { seen } : {}), ...(streak ? { streak } : {}), ...(marksKept ? { marksKept: true as const } : {}) };
}

/**
 * The hub's "the engine reports the page's readable text when you leave": a reading of the same visit taken as the person leaves
 * the page (another tab comes to the front, the Browser goes behind). It says what the page showed when they last saw it, so it
 * takes the place of the reading taken when the page loaded, rather than starting a new version: text that came in while they
 * were on the page (a live blog, a late script, more loaded below) is not shown as added on the next visit.
 *
 * Folded in only while the page's kept reading is still the one this visit took (`latest.at === expectAt`; another view or a later
 * load reading in between leaves it alone) and nothing is pending: while changes since an older baseline are unseen, that baseline
 * stays and the next visit compares against it whatever the page showed meanwhile, so nothing is skipped. Never makes a snapshot
 * (a forgotten page stays forgotten), never touches the baseline, the churn streak or what was seen. Answers the snapshot to write,
 * or null when there is nothing to change.
 */
export function applyLeave(existing: Snapshot | undefined, cap: { url: string; profile?: string; text: string; format?: 2 }, expectAt: number, now: number, limits: Limits = DEFAULT_LIMITS): Snapshot | null {
  const s = existing && existing.url === cap.url && (existing.profile ?? "") === (cap.profile ?? "") ? expire(existing, now, limits.keepMs) : undefined;
  if (!s || s.pending || s.latest.at !== expectAt) return null;
  // A light-DOM reading and a composed one may not say the same thing: only a reading of the same kind takes its place.
  if ((s.format ?? 1) !== (cap.format ?? 1)) return null;
  const text = cap.text.length > limits.maxTextChars ? cap.text.slice(0, limits.maxTextChars) : cap.text;
  if (text === s.latest.text) return { ...s, latest: { ...s.latest, seen: now } };
  // Back to the text before it: that one is the latest again, and there is no version before it to keep.
  if (s.prev && s.prev.text === text) { const { prev: _p, ...rest } = s; return { ...rest, latest: { text, at: now, seen: now } }; }
  return { ...s, latest: { text, at: now, seen: now } };
}

/** Rows to keep and keys to delete: expired rows go, then the least recently seen until the page and size caps hold. */
export function pruneIndex(rows: IndexRow[], now: number, limits: Limits = DEFAULT_LIMITS): { keep: IndexRow[]; drop: string[] } {
  const dropKeys = new Set<string>();
  const fresh: IndexRow[] = [];
  for (const r of rows) {
    if (now - r.seen > limits.keepMs) dropKeys.add(r.k);
    else fresh.push(r);
  }
  fresh.sort((a, b) => b.seen - a.seen);
  const keep: IndexRow[] = [];
  let total = 0;
  for (const r of fresh) {
    if (keep.length >= limits.maxPages || total + r.size > limits.maxTotalChars) { dropKeys.add(r.k); continue; }
    keep.push(r);
    total += r.size;
  }
  return { keep, drop: [...dropKeys] };
}

/** Put a row in (replacing the one with the same key). */
export function upsertRow(rows: IndexRow[], row: IndexRow): IndexRow[] {
  return [row, ...rows.filter((r) => r.k !== row.k)];
}

function readIndex(raw: unknown): Index {
  const rows: IndexRow[] = [];
  const list = raw && typeof raw === "object" && Array.isArray((raw as Index).rows) ? (raw as Index).rows : [];
  for (const r of list) {
    if (r && typeof r.k === "string" && typeof r.seen === "number" && typeof r.size === "number") {
      rows.push({ k: r.k, seen: r.seen, size: r.size, ...(typeof r.v === "number" && Number.isFinite(r.v) ? { v: r.v } : {}) });
    }
  }
  return { v: 1, rows };
}

function readSnapshot(raw: unknown): Snapshot | undefined {
  const s = raw as Snapshot | null | undefined;
  const ok = (v: Version | undefined) => !!v && typeof v.text === "string" && typeof v.at === "number" && typeof v.seen === "number";
  if (!s || typeof s !== "object" || typeof s.url !== "string" || !ok(s.latest)) return undefined;
  const prev = ok(s.prev);
  const seen = prev && s.pending === true ? readSeenIds(s.seen) : [];
  return {
    url: s.url, ...(typeof s.profile === "string" ? { profile: s.profile } : {}), latest: s.latest, ...(prev ? { prev: s.prev } : {}),
    ...(prev && s.pending === true ? { pending: true as const } : {}), ...(seen.length ? { seen } : {}), ...(typeof s.streak === "number" && s.streak > 0 ? { streak: s.streak } : {}),
    ...(s.format === 2 ? { format: 2 as const } : {}), ...(prev && s.pending === true && s.marksKept === true ? { marksKept: true as const } : {}),
  };
}

// ---------------------------------------------------------------- what changed

export interface Changes { added: number; removed: number; unchanged: number; summary: string }

/** Paragraphs of a snapshot's text (the Reader extract joins its blocks with a blank line), whitespace folded, empties dropped. */
export function paragraphsOf(text: string): string[] {
  return text.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/**
 * How the text moved between two versions, by paragraph: a paragraph that changed counts as one removed and one added; one that
 * only moved counts as unchanged. For the address bar's "2 changes since Tue" in the next step.
 */
export function changedSince(prev: string, next: string): Changes {
  const before = new Map<string, number>();
  for (const p of paragraphsOf(prev)) before.set(p, (before.get(p) ?? 0) + 1);
  let added = 0, unchanged = 0;
  for (const p of paragraphsOf(next)) {
    const n = before.get(p) ?? 0;
    if (n > 0) { before.set(p, n - 1); unchanged++; } else added++;
  }
  let removed = 0;
  for (const n of before.values()) removed += n;
  return { added, removed, unchanged, summary: countsText(added, removed) };
}

/** "1 paragraph changed, 2 added, 1 removed", "2 paragraphs added, 1 removed", "1 paragraph removed", "No changes". */
export function countsText(added: number, removed: number, changed = 0): string {
  const parts = ([[changed, "changed"], [added, "added"], [removed, "removed"]] as const).filter(([n]) => n > 0);
  if (!parts.length) return "No changes";
  return parts.map(([n, verb], i) => (i ? `${n} ${verb}` : `${n} paragraph${n === 1 ? "" : "s"} ${verb}`)).join(", ");
}

// ---------------------------------------------------------------- the diff and its noise filter

/** A paragraph added or removed. */
export interface PlainEntry { kind: "added" | "removed"; text: string }
/** A paragraph that changed only in a real figure: `text` is the new paragraph, `parts` the same text with each change as a swap. */
export interface ChangedEntry { kind: "changed"; text: string; before: string; parts: (string | FigureSwap)[] }
export type DiffEntry = PlainEntry | ChangedEntry;
type Step = { kind: "same" | "added" | "removed"; text: string };

/** Above this many cells (paragraphs before × after, once the common start and end are set aside) the lists are not lined up. */
const MAX_LCS_CELLS = 1_000_000;

/**
 * Paragraphs in reading order, each kept, added or removed: the longest common subsequence after the common start and end are
 * set aside. Two very long, very different lists fall back to "what is only before" then "what is only after".
 */
export function diffParagraphs(before: string[], after: string[]): Step[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let endB = before.length, endA = after.length;
  while (endB > start && endA > start && before[endB - 1] === after[endA - 1]) { endB--; endA--; }
  const b = before.slice(start, endB), a = after.slice(start, endA);
  const mid: Step[] = [];
  const n = b.length, m = a.length;
  if (n * m > MAX_LCS_CELLS) {
    const left = new Map<string, number>();
    for (const p of a) left.set(p, (left.get(p) ?? 0) + 1);
    const keptB: boolean[] = b.map((p) => { const c = left.get(p) ?? 0; if (c > 0) { left.set(p, c - 1); return true; } return false; });
    const right = new Map<string, number>();
    for (const p of b) right.set(p, (right.get(p) ?? 0) + 1);
    b.forEach((p, i) => { if (!keptB[i]) mid.push({ kind: "removed", text: p }); });
    for (const p of a) {
      const c = right.get(p) ?? 0;
      if (c > 0) { right.set(p, c - 1); mid.push({ kind: "same", text: p }); } else mid.push({ kind: "added", text: p });
    }
  } else {
    const w = m + 1;
    const t = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * w + j] = b[i] === a[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (b[i] === a[j]) { mid.push({ kind: "same", text: b[i] }); i++; j++; }
      else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) mid.push({ kind: "removed", text: b[i++] });
      else mid.push({ kind: "added", text: a[j++] });
    }
    while (i < n) mid.push({ kind: "removed", text: b[i++] });
    while (j < m) mid.push({ kind: "added", text: a[j++] });
  }
  return [...before.slice(0, start).map((text) => ({ kind: "same" as const, text })), ...mid, ...after.slice(endA).map((text) => ({ kind: "same" as const, text }))];
}

/** The lists as pages write them: letters and their marks as one, where there is one. */
const nfc = (s: string): string => s.normalize("NFC");
const MONTHS = "jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december";
const WEEKDAYS = "mon|monday|tue|tues|tuesday|wed|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday|sun|sunday";
const RELATIVE = "today|yesterday|tomorrow|now|ago|sec|secs|second|seconds|min|mins|minute|minutes|hr|hrs|hour|hours|day|days|week|weeks|month|months|year|years|yr|yrs";
const CLOCK_WORDS = "am|pm|utc|gmt";
/** Whole words. The vowel signs of Hindi, Tamil and their like belong to the word before them. */
const wordRe = (alts: string, flags: string) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${alts})\\.?(?![\\p{L}\\p{M}\\p{N}])`, flags);
const DAYS_ELSE = nfc(`${MONTHS_ELSE}|${WEEKDAYS_ELSE}|${RELATIVE_ELSE}`);
const TIME_WORD = wordRe(`${MONTHS}|${WEEKDAYS}|${RELATIVE}|${CLOCK_WORDS}|${DAYS_ELSE}|${nfc(CLOCK_ELSE)}`, "giu");
const DATE_WORD = wordRe(`${MONTHS}|${WEEKDAYS}|${RELATIVE}|${DAYS_ELSE}`, "iu");
const NUMBER = /\d+(?:[.,:/-]\d+)*(?:st|nd|rd|th)?/gi;
/** Stands in for a figure while a paragraph is masked: a private-use character page text does not use. */
const MASK = "";
/** A run of figures and time words with only spaces and separators between them ("3 Nov 2026", "06:20 – 07:40"); a comma ends one. */
const SLOT = new RegExp(`${MASK}+(?:[\\s.:/\\-–—+]*${MASK}+)*`, "g");

interface Slot { start: number; end: number; text: string }
interface Figures { slots: Slot[]; literals: string[] }

/** A paragraph split into its figures (numbers, dates, times and time words, runs of them joined) and the text between them. */
function figuresOf(raw: string): Figures {
  const p = plainDigits(raw);
  const mask = (s: string, re: RegExp) => s.replace(re, (m) => MASK.repeat(m.length));
  const masked = mask(mask(p, NUMBER), TIME_WORD);
  const slots: Slot[] = [], literals: string[] = [];
  let last = 0;
  for (const m of masked.matchAll(SLOT)) {
    const start = m.index ?? 0, end = start + m[0].length;
    literals.push(p.slice(last, start));
    slots.push({ start, end, text: p.slice(start, end) });
    last = end;
  }
  literals.push(p.slice(last));
  return { slots, literals };
}

/**
 * A paragraph with every number, date, time and relative-time word replaced by one placeholder: two paragraphs with the same key
 * differ only in figures ("Updated 5 minutes ago" and "Updated 2 hours ago"; "06:20" and "06:40"; "€22" and "€24"). Whether such a
 * difference is noise is for `figureChange` to say.
 */
export function noiseKey(paragraph: string): string {
  return figuresOf(paragraph).literals.join("#").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Words in a paragraph: tokens with a letter, plus one per two characters of a script written without spaces. */
export function wordCount(paragraph: string): number {
  const dense = (paragraph.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/gu) ?? []).length;
  return paragraph.split(/\s+/).filter((w) => /\p{L}/u.test(w) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(w)).length + Math.floor(dense / 2);
}

// What a changed figure is, read from the text right around it.
const CURRENCY_SIGN = "[$€£¥₹₩₽₺₪฿₫₱₦₴₸₲₡¢৳₨]";
const CURRENCY_CODE = "(?:usd|eur|gbp|jpy|chf|cad|aud|nzd|sek|nok|dkk|isk|pln|czk|huf|ron|inr|cny|rmb|hkd|sgd|twd|zar|brl|mxn|ars|clp|krw|rub|aed|sar|ils|thb|idr|myr|vnd|ngn|kes|rs\\.?|kr\\.?|zł|lei|रु\\.?|रू\\.?|रुपये|रुपए|रुपयांना|ரூ\\.?|ரூபாய்|రూ\\.?|రూపాయలు|টাকা|રૂ\\.?|રૂપિયા|ರೂ\\.?|ರೂಪಾಯಿ|രൂ\\.?|രൂപ|ਰੁਪਏ|روپے)";
const MONEY_BEFORE = new RegExp(`(?:${CURRENCY_SIGN}|(?<!\\p{L})${CURRENCY_CODE})\\s?$`, "iu");
const MONEY_AFTER = new RegExp(`^\\s?(?:${CURRENCY_SIGN}|${CURRENCY_CODE}(?!\\p{L}))`, "iu");
const PERCENT_AFTER = /^\s?(?:%|‰|percent(?!\p{L})|per cent(?!\p{L})|pct(?!\p{L})|percentage points?(?!\p{L}))/iu;
const COUNTER_WORD = "views?|viewers?|likes?|liked|loves?|comments?|replies|reply|shares?|shared|retweets?|reposts?|reactions?|votes?|upvotes?|downvotes?|points?|followers?|following|subscribers?|online|watching|stars?|forks?|watchers?|reads?|plays?|listens?|downloads?|clicks?|visits?|visitors?|readers?|answers?|claps?|kudos|hearts?|times";
const COUNTERS = `${COUNTER_WORD}|${nfc(COUNTED_ELSE)}`, NOT_LETTER = "(?![\\p{L}\\p{M}])", BEFORE_WORD = "(?<![\\p{L}\\p{M}])";
const COUNTER_AFTER = new RegExp(`^\\s?[kmb]?\\+?\\s*(?:${COUNTERS})${NOT_LETTER}`, "iu");
const COUNTER_BEFORE = new RegExp(`${BEFORE_WORD}(?:${COUNTERS})(?:\\s+by)?\\s*[:(\\[]?\\s*$`, "iu");
/** Page chrome: "2 of 5", "340 results", "Cart (3)", "[12]", "© 2026". */
const CHROME_AFTER = /^\s?(?:of\s+\d|results?(?!\p{L})|items?(?!\p{L})|unread(?!\p{L})|notifications?(?!\p{L})|messages?(?!\p{L})|alerts?(?!\p{L})|pages?(?!\p{L})|in\s+(?:your\s+)?(?:cart|basket|bag)(?!\p{L})|[)\]])/iu;
const CHROME_BEFORE = /(?:(?<!\p{L})(?:page|showing|results?|step|slide|photo|image|item|cart|basket|bag|inbox|notifications?|unread|copyright|version|v)\s*[:(\[#]?\s*|©\s*|\(c\)\s*|[([#]|\bv)$/iu;
const CHROME_AFTER_WORD = new RegExp(`^\\s?(?:${nfc(CHROME_AFTER_ELSE)})${NOT_LETTER}`, "iu"), CHROME_BEFORE_WORD = new RegExp(`${BEFORE_WORD}(?:${nfc(CHROME_BEFORE_ELSE)})\\s*[:(\\[#]?\\s*$`, "iu");
const NUMERIC_DATE = /\d{1,4}[./-]\d{1,2}[./-]\d{1,4}|\d(?:st|nd|rd|th)(?!\p{L})/iu;
const CLOCK = new RegExp(`\\d{1,2}:\\d{2}|\\d\\s?h\\d{2}|${wordRe(`am|pm|utc|gmt|${nfc(CLOCK_ELSE)}`, "iu").source}`, "iu");
/** "3 de enero": the day stands apart from its month. */
const OF_MONTH = new RegExp(`^\\s+(?:de|del|di|d['’])\\s*(?:${nfc(MONTHS_ELSE)})(?![\\p{L}\\p{M}])`, "iu");
const YEAR = /^(?:19|20)\d{2}$/;
/** Words that say the paragraph is about when something happened, so a clock time in it is a timestamp. */
const WRITTEN = wordRe(nfc(WRITTEN_ELSE), "iu"), PAID = wordRe(nfc(PAID_ELSE), "iu");
const TIMESTAMP_CUE = /(?<!\p{L})(?:updated|posted|published|edited|modified|last|as of|ago|refreshed|generated|retrieved|accessed|created|sent|uploaded|live|streamed|asked|answered|joined|seen|commented|replied)(?!\p{L})|©/iu;
/** Words near a figure that make it a price, fare or other amount. */
const PRICE_WORD = /(?<!\p{L})(?:prices?|priced|pricing|fares?|costs?|fees?|rent|rental|deposit|total|subtotal|tax|vat|charges?|tariffs?|tickets?|salary|wages?|budget|discount|sale|pay|paid|refund|bills?|tuition|premium|rates?|bid|interest|apr|per\s+\p{L}+|a\s+(?:month|week|night|day|year|person|head))(?!\p{L})/iu;
/** A short paragraph whose one changed figure is its main content ("First sailing from the island: 06:40"). */
export const SHORT_PARAGRAPH_WORDS = 12;
const WINDOW = 40;

type Verdict = "real" | "noise" | "maybe";

function judge(b: Slot, after: string, a: Slot, cue: boolean): Verdict {
  const left = after.slice(Math.max(0, a.start - WINDOW), a.start), right = after.slice(a.end, a.end + WINDOW);
  if (MONEY_BEFORE.test(left) || MONEY_AFTER.test(right) || PERCENT_AFTER.test(right)) return "real";
  if (COUNTER_AFTER.test(right) || COUNTER_BEFORE.test(left) || CHROME_AFTER.test(right) || CHROME_BEFORE.test(left) || CHROME_AFTER_WORD.test(right) || CHROME_BEFORE_WORD.test(left)) return "noise";
  const texts = [a.text, b.text];
  if (texts.some((t) => DATE_WORD.test(t) || NUMERIC_DATE.test(t))) return "noise";
  if (OF_MONTH.test(right)) return "noise";
  if (texts.some((t) => CLOCK.test(t))) return cue ? "noise" : "maybe";
  if (texts.every((t) => YEAR.test(t.trim()))) return "noise";
  if (PRICE_WORD.test(left) || PRICE_WORD.test(right) || PAID.test(left) || PAID.test(right)) return "real";
  return "maybe";
}

/** A figure that changed: "€22" → "€24", with its currency sign or code and percent sign. */
export interface FigureSwap { from: string; to: string }

/** Two versions of a slot narrowed to the words that differ: "now 3.5" and "now 3.25" become "3.5" and "3.25". */
function narrow(a: Slot, b: Slot): [Slot, Slot] {
  const words = (s: Slot) => [...s.text.matchAll(/\S+/g)].map((m) => ({ w: m[0], start: s.start + (m.index ?? 0), end: s.start + (m.index ?? 0) + m[0].length }));
  const wa = words(a), wb = words(b);
  let head = 0, tail = 0;
  while (head < wa.length - 1 && head < wb.length - 1 && wa[head].w === wb[head].w) head++;
  while (tail < wa.length - 1 - head && tail < wb.length - 1 - head && wa[wa.length - 1 - tail].w === wb[wb.length - 1 - tail].w) tail++;
  const cut = (s: Slot, ws: typeof wa, src: string): Slot => {
    const start = ws[head].start, end = ws[ws.length - 1 - tail].end;
    return { start, end, text: src.slice(start - s.start, end - s.start) };
  };
  return [cut(a, wa, a.text), cut(b, wb, b.text)];
}

/** A slot widened to take in a currency sign or code and a percent sign that stand next to it. */
function widen(p: string, s: Slot): { start: number; end: number } {
  const mb = p.slice(Math.max(0, s.start - 12), s.start).match(MONEY_BEFORE);
  const ma = p.slice(s.end, s.end + 24).match(MONEY_AFTER) ?? p.slice(s.end, s.end + 24).match(PERCENT_AFTER);
  return { start: s.start - (mb?.[0].length ?? 0), end: s.end + (ma?.[0].length ?? 0) };
}

/**
 * Two paragraphs with the same noiseKey (they differ only in figures): the change worth showing, or undefined when every changed
 * figure is noise. Noise: timestamps and relative times, dates, years, view/like/comment counters and page chrome ("2 of 5",
 * "Cart (3)"). Real: an amount with a currency sign or code, a percentage, a figure with a price or fare word near it, or the one
 * changed figure that is the main content of a short paragraph. The entry is the new paragraph with each real change inline.
 */
export function figureChange(before: string, after: string): ChangedEntry | undefined {
  const b = figuresOf(before), a = figuresOf(after);
  if (b.slots.length !== a.slots.length) return undefined;
  const fold = (t: string) => t.replace(/\s+/g, " ").trim();
  const cue = TIMESTAMP_CUE.test(after) || WRITTEN.test(after), digits = plainDigits(after);
  const verdicts = a.slots.map((s, i) => (fold(s.text) === fold(b.slots[i].text) ? "same" : judge(b.slots[i], digits, s, cue)));
  const real = verdicts.map((v) => v === "real");
  if (!real.some(Boolean)) {
    const maybe = verdicts.flatMap((v, i) => (v === "maybe" ? [i] : []));
    const words = wordCount(after);
    if (maybe.length === 1 && words >= 1 && words <= SHORT_PARAGRAPH_WORDS) real[maybe[0]] = true;
  }
  if (!real.some(Boolean)) return undefined;
  const parts: (string | FigureSwap)[] = [];
  let pos = 0;
  a.slots.forEach((s, i) => {
    if (!real[i]) return;
    const [na, nb] = narrow(s, b.slots[i]);
    const wa = widen(after, na), wb = widen(before, nb);
    const start = Math.max(wa.start, pos);
    if (start > pos) parts.push(after.slice(pos, start));
    parts.push({ from: before.slice(wb.start, wb.end), to: after.slice(start, wa.end) });
    pos = wa.end;
  });
  if (pos < after.length) parts.push(after.slice(pos));
  return { kind: "changed", text: after, before, parts };
}

/** The changed figures of an entry, as "€22 → €24". */
export function swapText(entry: ChangedEntry): string {
  return entry.parts.filter((p): p is FigureSwap => typeof p !== "string").map((p) => `${p.from} → ${p.to}`).join(", ");
}

export interface Meaningful { entries: DiffEntry[]; added: number; removed: number; changed: number }

/**
 * The changes worth showing between two texts, in reading order. Dropped as noise: whitespace (the folded texts are equal), a
 * paragraph that only moved, a removed and an added paragraph that differ only in figures that are noise (figureChange), and
 * added or removed paragraphs of fewer than MIN_PARAGRAPH_WORDS words. A pair that differs in a real figure (a price, a fare, a
 * percentage) is one "changed" entry at the new paragraph's place, whatever its length.
 */
export function meaningfulChanges(before: string, after: string): Meaningful {
  const fold = (t: string) => t.replace(/\s+/g, " ").trim();
  if (fold(before) === fold(after)) return { entries: [], added: 0, removed: 0, changed: 0 };
  const steps = diffParagraphs(paragraphsOf(before), paragraphsOf(after)).filter((e) => e.kind !== "same") as { kind: "added" | "removed"; text: string }[];
  const removedByKey = new Map<string, { list: number[]; head: number }>();
  for (let i = 0; i < steps.length; i++) {
    const e = steps[i];
    if (!e) continue;
    if (e.kind !== "removed") continue;
    const k = noiseKey(e.text);
    const bucket = removedByKey.get(k);
    if (bucket) bucket.list.push(i);
    else removedByKey.set(k, { list: [i], head: 0 });
  }
  const drop = new Set<number>();
  const swapped = new Map<number, ChangedEntry>();
  for (let i = 0; i < steps.length; i++) {
    const e = steps[i];
    if (!e) continue;
    if (e.kind !== "added") continue;
    const twin = removedByKey.get(noiseKey(e.text));
    if (!twin || twin.head >= twin.list.length) continue;
    const j = twin.list[twin.head++];
    const gone = j === undefined ? undefined : steps[j];
    if (j === undefined || !gone) continue;
    drop.add(j);
    const c = figureChange(gone.text, e.text);
    if (c) swapped.set(i, c); else drop.add(i);
  }
  const entries: DiffEntry[] = [];
  let added = 0, removed = 0, changed = 0;
  for (let i = 0; i < steps.length; i++) {
    const e = steps[i];
    if (!e) continue;
    const c = swapped.get(i);
    if (c) {
      entries.push(c);
      changed++;
    } else if (!drop.has(i) && wordCount(e.text) >= MIN_PARAGRAPH_WORDS) {
      entries.push({ kind: e.kind, text: e.text });
      if (e.kind === "added") added++; else removed++;
    }
  }
  return { entries, added, removed, changed };
}

/** Whether two texts differ by more than noise. */
export function worthShowing(before: string, after: string): boolean {
  return meaningfulChanges(before, after).entries.length > 0;
}

export interface PendingChanges extends Meaningful {
  /** When the person last saw the baseline text. */
  since: number;
  /** `latest.at` of the version the diff leads to: what `acknowledge` moves the baseline to. */
  at: number;
  /** Ids of the changes among `entries` already seen (core/lookAgainSeen.ts). */
  seen: string[];
  /** How many of `entries` have not been seen yet (at least 1). */
  unseen: number;
  /** The person left the marks up on this page with changes unseen (Snapshot.marksKept). */
  marksKept?: true;
}

/** The unseen changes of a snapshot (baseline → latest), or undefined when there is nothing worth a chip or every change was seen. */
export function pendingChanges(s: Snapshot | undefined): PendingChanges | undefined {
  if (!s?.pending || !s.prev || (s.streak ?? 0) >= CHURN_VISITS) return undefined;
  const c = meaningfulChanges(s.prev.text, s.latest.text);
  if (!c.entries.length) return undefined;
  const seen = seenAmong(c.entries, s.seen ?? []);
  const unseen = unseenCount(c.entries, seen);
  return unseen ? { ...c, since: s.prev.seen, at: s.latest.at, seen, unseen, ...(s.marksKept ? { marksKept: true as const } : {}) } : undefined;
}

/** When, relative to now: a time today ("09:41"), "yesterday", a weekday within the week ("Tue"), else a date ("3 Nov"). */
export function sinceWord(since: number, now: number, locale?: string): string {
  const d = new Date(since), n = new Date(now);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(n) - day(d)) / 86_400_000);
  if (days <= 0) return d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  if (days === 1) return "yesterday";
  if (days < 7) return d.toLocaleDateString(locale, { weekday: "short" });
  return d.toLocaleDateString(locale, { day: "numeric", month: "short" });
}

/**
 * The chip's label: "Changed since Tue: 2 paragraphs added, 1 removed", "Changed since Tue: 1 paragraph changed"; while some but
 * not all changes have been seen (`unseen`), "… (1 not seen yet)".
 */
export function changeLabel(c: { added: number; removed: number; changed?: number; since: number; unseen?: number }, now: number, locale?: string): string {
  return `Changed since ${sinceWord(c.since, now, locale)}: ${countsText(c.added, c.removed, c.changed ?? 0)}${unseenSuffix(c)}`;
}

// ---------------------------------------------------------------- the store

/** The part of `mini.kv` the store uses. */
export interface SnapshotKv {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string, expectedWorkspace?: string): Promise<void>;
  list(prefix?: string, expectedWorkspace?: string): Promise<string[]>;
  deleteMany?(keys: string[]): Promise<void>;
  compareExchange?(key: string, expected: unknown, replacement: unknown): Promise<boolean | undefined>;
}

export interface Capture {
  url: string;
  profile?: string;
  text: string;
  /** 2: a composed reading (see Snapshot.format). */
  format?: 2;
  /** The composed reading took text from inside a shadow root or a same-origin frame. */
  shadow?: boolean;
  /** When the person's visit that this reading came from was (IndexRow.v); absent keeps the one the page had. */
  visit?: number;
}

export interface SnapshotStore {
  /** Keep a reading of a page. Does nothing (and answers false) while `enabled()` is false or the address may not be kept. */
  record(cap: Capture): Promise<boolean>;
  /**
   * A reading of the same visit taken as the person leaves the page (`applyLeave`): it takes the place of the one this visit kept
   * (first seen at `expectAt`). Does nothing while `enabled()` is false, the address may not be kept, the page has no kept reading
   * or its changes are pending. Answers the kept reading's `latest.at` now, or null when nothing was written.
   */
  refresh(cap: Capture, expectAt: number): Promise<number | null>;
  /** The page's snapshot, without versions older than 30 days. */
  read(url: string, profile?: string): Promise<Snapshot | undefined>;
  /**
   * The person has seen the changes that lead to the version first seen at `at` (they opened the diff): the baseline moves
   * forward to it. Does nothing when the page has moved on since (its newer changes stay unseen). Answers whether it moved.
   */
  acknowledge(url: string, profile: string | undefined, at: number): Promise<boolean>;
  /**
   * The person has seen some of the changes that lead to the version first seen at `at` (`ids`, core/lookAgainSeen.ts). Once every
   * change has been seen the baseline moves forward, as `acknowledge` does. Answers the ids seen so far and whether it moved, or
   * null when the page has moved on since, has nothing pending, or the switch is off.
   */
  markSeen(url: string, profile: string | undefined, at: number, ids: readonly string[]): Promise<{ seen: string[]; moved: boolean } | null>;
  /**
   * Remember (`on`) or stop remembering that the person left a page's marks up with changes unseen, so they are drawn again on a
   * later look, after a restart too. Setting needs the changes that lead to the version first seen at `at` to be still pending;
   * clearing works whatever the version. Writes nothing when there is nothing to change or the switch is off. Answers whether the
   * page now has its marks kept.
   */
  keepMarks(url: string, profile: string | undefined, at: number | null, on: boolean): Promise<boolean>;
  /** How many pages are kept. */
  count(): Promise<number>;
  /**
   * The keys (`snapshotKey`) of the pages kept now, from the index alone: one read, so a caller with many addresses (the links on
   * a page) reads only those Mini kept. A page the index lost is not in it.
   */
  keptKeys(): Promise<Set<string>>;
  /** Delete one page's snapshot. */
  forgetPage(url: string, profile?: string): Promise<void>;
  /** Delete a batch of pages' snapshots in one index write and one deleteMany. */
  forgetPages(pages: readonly { url: string; profile?: string }[]): Promise<void>;
  /** Delete every page kept from a site (`siteOf`: the host and its subdomains), in every profile. Answers how many went. */
  forgetSite(host: string): Promise<number>;
  /**
   * Delete the kept pages whose index rows `drop` picks (core/lookAgainHistoryTie.ts: pages whose visit is gone from History).
   * Only the index is read. Answers the snapshot keys that went.
   */
  forgetRows(drop: (row: IndexRow) => boolean): Promise<string[]>;
  /** Delete every page kept in one profile (`project-<key>`; "" for the personal one), the index lost included. Answers how many went. */
  forgetProfile(profile: string): Promise<number>;
  /** "Forget what Mini saw": delete every snapshot. Can't be undone. */
  forgetAll(expectedWorkspace?: string): Promise<void>;
  /**
   * Delete what is older than 30 days from storage (whole pages not seen for 30 days, an older version of a page that is still
   * kept), including pages the index lost. Reads already hide such text; this is what removes it from the device, for a device
   * that was not opened (or browsed) for a while. Answers how many pages went.
   */
  expireStored(): Promise<number>;
}

export function createSnapshotStore(opts: { kv: SnapshotKv; enabled: () => boolean; now?: () => number; limits?: Partial<Limits>; never?: () => readonly string[] }): SnapshotStore {
  const { kv, enabled } = opts;
  const never = opts.never ?? (() => []);
  const now = opts.now ?? Date.now;
  const limits: Limits = { ...DEFAULT_LIMITS, ...opts.limits };
  // One write at a time from this view, so a Forget never interleaves with a write that started before it.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

  const removeKeys = async (keys: string[], expectedWorkspace?: string) => {
    if (!keys.length) return;
    // The SDK batch delete does not take a workspace guard.
    if (expectedWorkspace === undefined && kv.deleteMany) await kv.deleteMany(keys);
    else for (const k of keys) await kv.delete(k, expectedWorkspace);
  };

  /** Run bounded-concurrency lookups for legacy/unindexed snapshot keys only. */
  async function mapConcurrent<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
    const out = new Array<R>(items.length);
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    };
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, worker);
    await Promise.all(workers);
    return out;
  }

  type MetaEntry = [string, string, number]; // [site, profile, oldestSeen]
  type MetaMap = Record<string, MetaEntry>;
  const oldestSeenOf = (snap: Snapshot) => snap.prev ? Math.min(snap.prev.seen, snap.latest.seen) : snap.latest.seen;
  const readMeta = (raw: unknown): MetaMap => {
    const out: MetaMap = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (Array.isArray(v) && typeof v[0] === "string" && typeof v[1] === "string" && typeof v[2] === "number" && Number.isFinite(v[2])) {
        out[k] = [v[0], v[1], v[2]];
      }
    }
    return out;
  };
  let metaCache: MetaMap | null = null;
  async function loadMeta(): Promise<MetaMap> {
    if (metaCache) return metaCache;
    metaCache = readMeta(await kv.get<unknown>(LOOK_KV.meta));
    return metaCache;
  }
  async function saveMeta(mutate: (m: MetaMap) => boolean): Promise<void> {
    const m = await loadMeta();
    if (!mutate(m)) return;
    await kv.set(LOOK_KV.meta, m);
  }

  /** Change the index; a compare-and-swap where the host has one, so two Browser views do not lose each other's rows. */
  async function mutateIndex(fn: (rows: IndexRow[]) => IndexRow[]): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const raw = await kv.get<unknown>(LOOK_KV.index);
      const next: Index = { v: 1, rows: fn(readIndex(raw).rows) };
      if (!kv.compareExchange) { await kv.set(LOOK_KV.index, next); return; }
      const swapped = await kv.compareExchange(LOOK_KV.index, raw, next);
      if (swapped === undefined) { await kv.set(LOOK_KV.index, next); return; }
      if (swapped) return;
    }
    throw new Error("The Look again index kept changing while saving.");
  }

  return {
    record: (cap) => serial(async () => {
      if (!enabled()) return false;
      const url = normalisePageUrl(cap.url);
      if (!url || looksSignedIn(url) || onNeverList(url, never())) return false;
      const k = snapshotKey(url, cap.profile);
      const t = now();
      const existing = readSnapshot(await kv.get<unknown>(LOOK_KV.page(k)));
      const snap = applyCapture(existing, { url, profile: cap.profile, text: cap.text, ...(cap.format ? { format: cap.format } : {}), ...(cap.shadow ? { shadow: true } : {}) }, t, limits);
      if (!enabled()) return false;
      await kv.set(LOOK_KV.page(k), snap);
      let drop: string[] = [];
      const visit = typeof cap.visit === "number" && Number.isFinite(cap.visit) ? cap.visit : undefined;
      await mutateIndex((rows) => {
        // The visit this reading came from; a reading with none found (a reload History did not record) keeps the page's earlier one.
        const had = rows.find((r) => r.k === k)?.v;
        const v = visit === undefined ? had : had === undefined ? visit : Math.max(had, visit);
        const r = pruneIndex(upsertRow(rows, { k, seen: t, size: sizeOf(snap), ...(v !== undefined ? { v } : {}) }), t, limits);
        drop = r.drop;
        return r.keep;
      });
      const s = siteOf(url) ?? "";
      const p = cap.profile ?? "";
      const o = oldestSeenOf(snap);
      const kept = !drop.includes(k);
      await saveMeta((m) => {
        if (kept) m[k] = [s, p, o];
        else delete m[k];
        for (const d of drop) delete m[d];
        return true;
      });
      await removeKeys(drop.map(LOOK_KV.page));
      return kept;
    }),
    refresh: (cap, expectAt) => serial(async () => {
      if (!enabled()) return null;
      const url = normalisePageUrl(cap.url);
      if (!url || looksSignedIn(url) || onNeverList(url, never())) return null;
      const k = snapshotKey(url, cap.profile);
      // Only a page the index still lists: one that History, Forget or the never-store list took is not brought back.
      if (!readIndex(await kv.get<unknown>(LOOK_KV.index)).rows.some((r) => r.k === k)) return null;
      const t = now();
      const snap = applyLeave(readSnapshot(await kv.get<unknown>(LOOK_KV.page(k))), { url, profile: cap.profile, text: cap.text, ...(cap.format ? { format: cap.format } : {}) }, expectAt, t, limits);
      if (!snap || !enabled()) return null;
      await kv.set(LOOK_KV.page(k), snap);
      let drop: string[] = [];
      await mutateIndex((rows) => {
        const had = rows.find((r) => r.k === k);
        // Forgotten from another view while this was written: what was written goes too.
        if (!had) { drop = [k]; return rows; }
        const r = pruneIndex(upsertRow(rows, { ...had, seen: t, size: sizeOf(snap) }), t, limits);
        drop = r.drop;
        return r.keep;
      });
      const s = siteOf(url) ?? "";
      const p = cap.profile ?? "";
      const o = oldestSeenOf(snap);
      const dropped = drop.includes(k);
      await saveMeta((m) => {
        if (!dropped) m[k] = [s, p, o];
        else delete m[k];
        for (const d of drop) delete m[d];
        return true;
      });
      await removeKeys(drop.map(LOOK_KV.page));
      return dropped ? null : snap.latest.at;
    }),
    async read(url, profile) {
      const u = normalisePageUrl(url);
      if (!u) return undefined;
      const s = readSnapshot(await kv.get<unknown>(LOOK_KV.page(snapshotKey(u, profile))));
      if (!s || s.url !== u || (s.profile ?? "") !== (profile ?? "")) return undefined;
      return expire(s, now(), limits.keepMs);
    },
    acknowledge: (url, profile, at) => serial(async () => {
      if (!enabled()) return false;
      const u = normalisePageUrl(url);
      if (!u) return false;
      const key = LOOK_KV.page(snapshotKey(u, profile));
      const s = readSnapshot(await kv.get<unknown>(key));
      if (!s || s.url !== u || (s.profile ?? "") !== (profile ?? "") || !s.pending || s.latest.at !== at) return false;
      if (!enabled()) return false; // the switch went off while the page was read: write nothing
      const { pending: _p, seen: _s, marksKept: _m, ...rest } = s;
      await kv.set(key, rest);
      return true;
    }),
    markSeen: (url, profile, at, ids) => serial(async () => {
      if (!enabled()) return null;
      const u = normalisePageUrl(url);
      if (!u) return null;
      const key = LOOK_KV.page(snapshotKey(u, profile));
      const s = readSnapshot(await kv.get<unknown>(key));
      if (!s || s.url !== u || (s.profile ?? "") !== (profile ?? "") || !s.pending || !s.prev || s.latest.at !== at) return null;
      const entries = meaningfulChanges(s.prev.text, s.latest.text).entries;
      const seen = addSeen(entries, s.seen ?? [], ids);
      if (!enabled()) return null; // the switch went off while the page was read: write nothing
      if (allSeen(entries, seen)) {
        const { pending: _p, seen: _s, marksKept: _m, ...rest } = s;
        await kv.set(key, rest);
        return { seen, moved: true };
      }
      if (seen.join() !== (s.seen ?? []).join()) await kv.set(key, { ...s, seen });
      return { seen, moved: false };
    }),
    keepMarks: (url, profile, at, on) => serial(async () => {
      if (!enabled()) return false;
      const u = normalisePageUrl(url);
      if (!u) return false;
      const key = LOOK_KV.page(snapshotKey(u, profile));
      const s = readSnapshot(await kv.get<unknown>(key));
      if (!s || s.url !== u || (s.profile ?? "") !== (profile ?? "")) return false;
      if (!on) {
        if (!s.marksKept) return false;
        const { marksKept: _m, ...rest } = s;
        if (enabled()) await kv.set(key, rest);
        return false;
      }
      if (!s.pending || !s.prev || (at !== null && s.latest.at !== at)) return false;
      if (s.marksKept) return true;
      if (!enabled()) return false; // the switch went off while the page was read: write nothing
      await kv.set(key, { ...s, marksKept: true });
      return true;
    }),
    async count() {
      const t = now();
      return readIndex(await kv.get<unknown>(LOOK_KV.index)).rows.filter((r) => t - r.seen <= limits.keepMs).length;
    },
    async keptKeys() {
      const t = now();
      return new Set(readIndex(await kv.get<unknown>(LOOK_KV.index)).rows.filter((r) => t - r.seen <= limits.keepMs).map((r) => r.k));
    },
    forgetPage: (url, profile) => serial(async () => {
      const u = normalisePageUrl(url);
      if (!u) return;
      const k = snapshotKey(u, profile);
      await kv.delete(LOOK_KV.page(k));
      await mutateIndex((rows) => rows.filter((r) => r.k !== k));
      await saveMeta((m) => { if (!(k in m)) return false; delete m[k]; return true; });
    }),
    forgetPages: (pages) => serial(async () => {
      const ks = new Set<string>();
      for (const p of pages) {
        const u = normalisePageUrl(p.url);
        if (u) ks.add(snapshotKey(u, p.profile));
      }
      if (!ks.size) return;
      await removeKeys([...ks].map(LOOK_KV.page));
      await mutateIndex((rows) => rows.filter((r) => !ks.has(r.k)));
      await saveMeta((m) => {
        let dirty = false;
        for (const k of ks) if (k in m) { delete m[k]; dirty = true; }
        return dirty;
      });
    }),
    forgetSite: (host) => serial(async () => {
      const site = host.toLowerCase().replace(/^www\./, "");
      if (!site) return 0;
      const pagePrefix = LOOK_KV.page("");
      const [metaRaw, keys] = await Promise.all([kv.get<unknown>(LOOK_KV.meta), kv.list(pagePrefix)]);
      const meta = readMeta(metaRaw);
      metaCache = meta;
      const gone: string[] = [];
      const fallback: string[] = [];
      for (const key of keys) {
        const entry = meta[key.slice(pagePrefix.length)];
        if (entry) {
          if (entry[0] && hostMatches(entry[0], site)) gone.push(key);
        } else {
          fallback.push(key);
        }
      }
      if (fallback.length) {
        await mapConcurrent(fallback, 16, async (key) => {
          const s = readSnapshot(await kv.get<unknown>(key));
          const h = s ? siteOf(s.url) : null;
          if (!s || (h && hostMatches(h, site))) gone.push(key);
        });
      }
      await removeKeys(gone);
      const ks = new Set(gone.map((key) => key.slice(pagePrefix.length)));
      if (ks.size) {
        await mutateIndex((rows) => rows.filter((r) => !ks.has(r.k)));
        await saveMeta((m) => {
          let dirty = false;
          for (const k of ks) if (k in m) { delete m[k]; dirty = true; }
          return dirty;
        });
      }
      return gone.length;
    }),
    forgetRows: (drop) => serial(async () => {
      // The rows are judged again inside the index write, so a page read again meanwhile in another Browser view is judged as it is now.
      let gone: string[] = [];
      if (!readIndex(await kv.get<unknown>(LOOK_KV.index)).rows.some(drop)) return [];
      await mutateIndex((rows) => { const ks = new Set(rows.filter(drop).map((r) => r.k)); gone = [...ks]; return rows.filter((r) => !ks.has(r.k)); });
      await removeKeys(gone.map(LOOK_KV.page));
      if (gone.length) {
        await saveMeta((m) => {
          let dirty = false;
          for (const k of gone) if (k in m) { delete m[k]; dirty = true; }
          return dirty;
        });
      }
      return gone;
    }),
    forgetProfile: (profile) => serial(async () => {
      const pagePrefix = LOOK_KV.page("");
      const [metaRaw, keys] = await Promise.all([kv.get<unknown>(LOOK_KV.meta), kv.list(pagePrefix)]);
      const meta = readMeta(metaRaw);
      metaCache = meta;
      const gone: string[] = [];
      const fallback: string[] = [];
      for (const key of keys) {
        const entry = meta[key.slice(pagePrefix.length)];
        if (entry) {
          if (entry[1] === profile) gone.push(key);
        } else {
          fallback.push(key);
        }
      }
      if (fallback.length) {
        await mapConcurrent(fallback, 16, async (key) => {
          const s = readSnapshot(await kv.get<unknown>(key));
          if (s && (s.profile ?? "") === profile) gone.push(key);
        });
      }
      await removeKeys(gone);
      const ks = new Set(gone.map((key) => key.slice(pagePrefix.length)));
      if (ks.size) {
        await mutateIndex((rows) => rows.filter((r) => !ks.has(r.k)));
        await saveMeta((m) => {
          let dirty = false;
          for (const k of ks) if (k in m) { delete m[k]; dirty = true; }
          return dirty;
        });
      }
      return gone.length;
    }),
    expireStored: () => serial(async () => {
      const t = now();
      const pagePrefix = LOOK_KV.page("");
      const [indexRaw, metaRaw, keys] = await Promise.all([
        kv.get<unknown>(LOOK_KV.index),
        kv.get<unknown>(LOOK_KV.meta),
        kv.list(pagePrefix),
      ]);
      const indexRows = readIndex(indexRaw).rows;
      const byKey = new Map<string, IndexRow>();
      for (const row of indexRows) byKey.set(row.k, row);
      const meta = readMeta(metaRaw);
      metaCache = meta;
      const gone: string[] = [];
      const check: string[] = [];
      const updatedOldest = new Map<string, { o: number; size: number; s: string; p: string }>();
      for (const key of keys) {
        const k = key.slice(pagePrefix.length);
        const row = byKey.get(k);
        const entry = meta[k];
        if (row && entry) {
          if (t - row.seen > limits.keepMs) {
            gone.push(key);
          } else if (t - entry[2] > limits.keepMs) {
            check.push(key);
          }
          // Otherwise neither latest nor prev is expired: skip KV read completely.
        } else {
          check.push(key);
        }
      }
      if (check.length) {
        await mapConcurrent(check, 16, async (key) => {
          const s = readSnapshot(await kv.get<unknown>(key));
          const kept = expire(s, t, limits.keepMs);
          if (!kept) gone.push(key);
          else if (s && kept !== s) {
            await kv.set(key, kept);
            updatedOldest.set(key.slice(pagePrefix.length), {
              o: oldestSeenOf(kept),
              size: sizeOf(kept),
              s: siteOf(kept.url) ?? "",
              p: kept.profile ?? "",
            });
          }
        });
      }
      await removeKeys(gone);
      const ks = new Set(gone.map((key) => key.slice(pagePrefix.length)));
      if (!gone.length && indexRaw === undefined) return 0;
      const preview = pruneIndex(indexRows.filter((row) => !ks.has(row.k)), t, limits);
      if (!gone.length && !updatedOldest.size && !preview.drop.length) return 0;
      let over: string[] = [];
      await mutateIndex((rows) => {
        const nextRows = rows
          .filter((row) => !ks.has(row.k))
          .map((row) => {
            const u = updatedOldest.get(row.k);
            return u ? { ...row, size: u.size } : row;
          });
        const r = pruneIndex(nextRows, t, limits);
        over = r.drop;
        return r.keep;
      });
      await saveMeta((m) => {
        let dirty = false;
        for (const k of ks) if (k in m) { delete m[k]; dirty = true; }
        for (const k of over) if (k in m) { delete m[k]; dirty = true; }
        for (const [k, u] of updatedOldest) { m[k] = [u.s, u.p, u.o]; dirty = true; }
        return dirty;
      });
      await removeKeys(over.map(LOOK_KV.page));
      return gone.length + over.length;
    }),
    forgetAll: (expectedWorkspace) => serial(async () => {
      // Every key under the prefix, not only the indexed ones: a page whose index write failed is gone too.
      metaCache = null;
      const keys = await kv.list(LOOK_KV.prefix, expectedWorkspace);
      await removeKeys(keys.filter((k) => k !== LOOK_KV.index), expectedWorkspace);
      if (keys.includes(LOOK_KV.index)) await kv.delete(LOOK_KV.index, expectedWorkspace);
    }),
  };
}
