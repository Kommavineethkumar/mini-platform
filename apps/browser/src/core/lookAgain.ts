// Look again (Labs, browse.html#look-again), first step: the page-text snapshot store.
//
// With the Browser's Labs switch `labsLookAgain` on, the Browser keeps the Reader-extracted text of the pages you visit on this
// device for 30 days: per page (normalised address, per profile) the latest text and the one before it, so the next step can
// show what changed. Private tabs, agent tabs, pages that are not http(s) and pages that look like a sign-in are never kept.
// "Forget what Mini saw" deletes every snapshot. This file is the pure logic plus the store over `storage.kv`; the Browser's
// wiring (the switch, when a page is read) is src/lookAgain.ts.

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

/** storage.kv keys: one index, one value per page. */
export const LOOK_KV = {
  prefix: "browser.lookAgain.",
  index: "browser.lookAgain.index",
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
  /** The text before `latest`, when the page changed between two visits. */
  prev?: Version;
}
export interface IndexRow { k: string; seen: number; size: number }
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
const ACCOUNT_PATH = /(^|\/)(login|log-in|signin|sign-in|signup|sign-up|logout|auth|oauth2?|sso|saml|account|accounts|my-account|profile|settings|preferences|billing|checkout|cart|wallet|payment|payments|inbox|messages|admin|dashboard|2fa|mfa|password|reset-password)(\.[a-z0-9]+)?(\/|$)/i;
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

/** Whether a tab's page may be kept at all, before anything is read from it. */
export function mayKeep(tab: { url: string; private?: boolean; agent?: boolean }, on: boolean): boolean {
  if (!on || tab.private || tab.agent) return false;
  const url = normalisePageUrl(tab.url);
  return !!url && !looksSignedIn(url);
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
  if (s.prev && now - s.prev.seen > keepMs) { const { prev: _old, ...rest } = s; return rest; }
  return s;
}

/**
 * A new reading of a page: the same text moves `latest.seen` forward and keeps the earlier version; a different text becomes
 * `latest` and the old latest becomes `prev`. A snapshot for another address (a key collision) is replaced.
 */
export function applyCapture(existing: Snapshot | undefined, cap: { url: string; profile?: string; text: string }, now: number, limits: Limits = DEFAULT_LIMITS): Snapshot {
  const text = cap.text.length > limits.maxTextChars ? cap.text.slice(0, limits.maxTextChars) : cap.text;
  const base = existing && existing.url === cap.url && (existing.profile ?? "") === (cap.profile ?? "") ? expire(existing, now, limits.keepMs) : undefined;
  const who = cap.profile ? { url: cap.url, profile: cap.profile } : { url: cap.url };
  if (!base) return { ...who, latest: { text, at: now, seen: now } };
  if (base.latest.text === text) return { ...who, latest: { ...base.latest, seen: now }, ...(base.prev ? { prev: base.prev } : {}) };
  return { ...who, latest: { text, at: now, seen: now }, prev: base.latest };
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
    if (r && typeof r.k === "string" && typeof r.seen === "number" && typeof r.size === "number") rows.push({ k: r.k, seen: r.seen, size: r.size });
  }
  return { v: 1, rows };
}

function readSnapshot(raw: unknown): Snapshot | undefined {
  const s = raw as Snapshot | null | undefined;
  const ok = (v: Version | undefined) => !!v && typeof v.text === "string" && typeof v.at === "number" && typeof v.seen === "number";
  if (!s || typeof s !== "object" || typeof s.url !== "string" || !ok(s.latest)) return undefined;
  return { url: s.url, ...(typeof s.profile === "string" ? { profile: s.profile } : {}), latest: s.latest, ...(ok(s.prev) ? { prev: s.prev } : {}) };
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
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const summary = !added && !removed ? "No changes"
    : [added ? `${plural(added, "paragraph")} added` : "", removed ? (added ? `${removed} removed` : `${plural(removed, "paragraph")} removed`) : ""].filter(Boolean).join(", ");
  return { added, removed, unchanged, summary };
}

// ---------------------------------------------------------------- the store

/** The part of `mini.kv` the store uses. */
export interface SnapshotKv {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  list(prefix?: string): Promise<string[]>;
  deleteMany?(keys: string[]): Promise<void>;
  compareExchange?(key: string, expected: unknown, replacement: unknown): Promise<boolean | undefined>;
}

export interface Capture { url: string; profile?: string; text: string }

export interface SnapshotStore {
  /** Keep a reading of a page. Does nothing (and answers false) while `enabled()` is false or the address may not be kept. */
  record(cap: Capture): Promise<boolean>;
  /** The page's snapshot, without versions older than 30 days. */
  read(url: string, profile?: string): Promise<Snapshot | undefined>;
  /** How many pages are kept. */
  count(): Promise<number>;
  /** Delete one page's snapshot. */
  forgetPage(url: string, profile?: string): Promise<void>;
  /** "Forget what Mini saw": delete every snapshot. Can't be undone. */
  forgetAll(): Promise<void>;
}

export function createSnapshotStore(opts: { kv: SnapshotKv; enabled: () => boolean; now?: () => number; limits?: Partial<Limits> }): SnapshotStore {
  const { kv, enabled } = opts;
  const now = opts.now ?? Date.now;
  const limits: Limits = { ...DEFAULT_LIMITS, ...opts.limits };
  // One write at a time from this view, so a Forget never interleaves with a write that started before it.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

  const removeKeys = async (keys: string[]) => {
    if (!keys.length) return;
    if (kv.deleteMany) await kv.deleteMany(keys);
    else for (const k of keys) await kv.delete(k);
  };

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
      if (!url || looksSignedIn(url)) return false;
      const k = snapshotKey(url, cap.profile);
      const t = now();
      const existing = readSnapshot(await kv.get<unknown>(LOOK_KV.page(k)));
      const snap = applyCapture(existing, { url, profile: cap.profile, text: cap.text }, t, limits);
      if (!enabled()) return false;
      await kv.set(LOOK_KV.page(k), snap);
      let drop: string[] = [];
      await mutateIndex((rows) => { const r = pruneIndex(upsertRow(rows, { k, seen: t, size: sizeOf(snap) }), t, limits); drop = r.drop; return r.keep; });
      await removeKeys(drop.map(LOOK_KV.page));
      return !drop.includes(k);
    }),
    async read(url, profile) {
      const u = normalisePageUrl(url);
      if (!u) return undefined;
      const s = readSnapshot(await kv.get<unknown>(LOOK_KV.page(snapshotKey(u, profile))));
      if (!s || s.url !== u || (s.profile ?? "") !== (profile ?? "")) return undefined;
      return expire(s, now(), limits.keepMs);
    },
    async count() {
      const t = now();
      return readIndex(await kv.get<unknown>(LOOK_KV.index)).rows.filter((r) => t - r.seen <= limits.keepMs).length;
    },
    forgetPage: (url, profile) => serial(async () => {
      const u = normalisePageUrl(url);
      if (!u) return;
      const k = snapshotKey(u, profile);
      await kv.delete(LOOK_KV.page(k));
      await mutateIndex((rows) => rows.filter((r) => r.k !== k));
    }),
    forgetAll: () => serial(async () => {
      // Every key under the prefix, not only the indexed ones: a page whose index write failed is gone too.
      const keys = await kv.list(LOOK_KV.prefix);
      await removeKeys(keys.filter((k) => k !== LOOK_KV.index));
      if (keys.includes(LOOK_KV.index)) await kv.delete(LOOK_KV.index);
    }),
  };
}
