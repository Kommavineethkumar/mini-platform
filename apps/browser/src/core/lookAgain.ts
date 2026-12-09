// Look again (Labs, browse.html#look-again): the page-text snapshot store (first step) and the diff (second step).
//
// With the Browser's Labs switch `labsLookAgain` on, the Browser keeps the Reader-extracted text of the pages you visit on this
// device for 30 days: per page (normalised address, per profile) the latest text and the one before it, so the next step can
// show what changed. Private tabs, agent tabs, pages that are not http(s) and pages that look like a sign-in are never kept.
// "Forget what Mini saw" deletes every snapshot. This file is the pure logic plus the store over `storage.kv`; the Browser's
// wiring (the switch, when a page is read) is src/lookAgain.ts.
//
// The diff. The baseline is the text the person last looked at: when a page comes back changed, the old text is kept as `prev`
// with `pending` set, and further visits (a reload included) keep comparing against it until the person opens the diff
// (`acknowledge`). Only changes worth showing count: a paragraph that changed only in numbers, dates or times, a paragraph that
// only moved, whitespace, and paragraphs under MIN_PARAGRAPH_WORDS words are noise. A page whose text changed (beyond noise) on
// each of the last CHURN_VISITS visits gets no chip, and its baseline simply follows the latest text.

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
  /** The text before `latest`, when the page changed between two visits; while `pending`, the baseline. */
  prev?: Version;
  /** `prev` is the text the person last looked at and the changes since have not been seen: the diff is prev → latest. */
  pending?: true;
  /** Visits in a row whose text changed beyond noise; at CHURN_VISITS or more the page gets no chip. Absent = 0. */
  streak?: number;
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
  if (s.prev && now - s.prev.seen > keepMs) { const { prev: _old, pending: _p, ...rest } = s; return rest; }
  return s;
}

/**
 * A new reading of a page: the same text moves `latest.seen` forward and keeps the earlier version; a different text becomes
 * `latest`. The old latest becomes `prev`, unless the person has not yet seen the changes since an older baseline: then that
 * baseline stays as `prev` (still `pending`), so a reload does not erase the change. A change that is only noise, a page back to
 * the text the person saw, or a page that churns (CHURN_VISITS changed visits in a row) leaves nothing pending.
 * A snapshot for another address (a key collision) is replaced.
 */
export function applyCapture(existing: Snapshot | undefined, cap: { url: string; profile?: string; text: string }, now: number, limits: Limits = DEFAULT_LIMITS): Snapshot {
  const text = cap.text.length > limits.maxTextChars ? cap.text.slice(0, limits.maxTextChars) : cap.text;
  const base = existing && existing.url === cap.url && (existing.profile ?? "") === (cap.profile ?? "") ? expire(existing, now, limits.keepMs) : undefined;
  const who = cap.profile ? { url: cap.url, profile: cap.profile } : { url: cap.url };
  if (!base) return { ...who, latest: { text, at: now, seen: now } };
  if (base.latest.text === text) {
    return { ...who, latest: { ...base.latest, seen: now }, ...(base.prev ? { prev: base.prev } : {}), ...(base.pending && base.prev ? { pending: true as const } : {}) };
  }
  const changed = worthShowing(base.latest.text, text);
  const streak = changed ? (base.streak ?? 0) + 1 : 0;
  const baseline = base.pending && base.prev ? base.prev : base.latest;
  const pending = streak < CHURN_VISITS && baseline.text !== text && (baseline === base.latest ? changed : worthShowing(baseline.text, text));
  return { ...who, latest: { text, at: now, seen: now }, prev: pending ? baseline : base.latest, ...(pending ? { pending: true as const } : {}), ...(streak ? { streak } : {}) };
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
  const prev = ok(s.prev);
  return {
    url: s.url, ...(typeof s.profile === "string" ? { profile: s.profile } : {}), latest: s.latest, ...(prev ? { prev: s.prev } : {}),
    ...(prev && s.pending === true ? { pending: true as const } : {}), ...(typeof s.streak === "number" && s.streak > 0 ? { streak: s.streak } : {}),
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

/** "2 paragraphs added, 1 removed", "1 paragraph removed", "No changes". */
export function countsText(added: number, removed: number): string {
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return !added && !removed ? "No changes"
    : [added ? `${plural(added, "paragraph")} added` : "", removed ? (added ? `${removed} removed` : `${plural(removed, "paragraph")} removed`) : ""].filter(Boolean).join(", ");
}

// ---------------------------------------------------------------- the diff and its noise filter

export interface DiffEntry { kind: "added" | "removed"; text: string }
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

const MONTHS = "jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december";
const WEEKDAYS = "mon|monday|tue|tues|tuesday|wed|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday|sun|sunday";
const RELATIVE = "today|yesterday|tomorrow|now|ago|am|pm|utc|gmt|sec|secs|second|seconds|min|mins|minute|minutes|hr|hrs|hour|hours|day|days|week|weeks|month|months|year|years|yr|yrs";
const TIME_WORD = new RegExp(`(?<![\\p{L}\\p{N}])(?:${MONTHS}|${WEEKDAYS}|${RELATIVE})\\.?(?![\\p{L}\\p{N}])`, "giu");
const NUMBER = /\d+(?:[.,:/-]\d+)*(?:st|nd|rd|th)?/g;

/**
 * A paragraph with every number, date, time and relative-time word replaced by one placeholder: two paragraphs with the same key
 * differ only in figures and timestamps ("Updated 5 minutes ago" and "Updated 2 hours ago"; "06:20" and "06:40"; "€22" and "€24").
 */
export function noiseKey(paragraph: string): string {
  return paragraph.toLowerCase().replace(NUMBER, "#").replace(TIME_WORD, "#").replace(/#(?:[\s.,:/\-–—+]*#)*/g, "#").replace(/\s+/g, " ").trim();
}

/** Words in a paragraph: tokens with a letter, plus one per two characters of a script written without spaces. */
export function wordCount(paragraph: string): number {
  const dense = (paragraph.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/gu) ?? []).length;
  return paragraph.split(/\s+/).filter((w) => /\p{L}/u.test(w) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(w)).length + Math.floor(dense / 2);
}

export interface Meaningful { entries: DiffEntry[]; added: number; removed: number }

/**
 * The changes worth showing between two texts, in reading order. Dropped as noise: whitespace (the folded texts are equal), a
 * removed and an added paragraph that differ only in numbers, dates and times or that only moved (same noiseKey), and paragraphs
 * of fewer than MIN_PARAGRAPH_WORDS words.
 */
export function meaningfulChanges(before: string, after: string): Meaningful {
  const fold = (t: string) => t.replace(/\s+/g, " ").trim();
  if (fold(before) === fold(after)) return { entries: [], added: 0, removed: 0 };
  const steps = diffParagraphs(paragraphsOf(before), paragraphsOf(after)).filter((e) => e.kind !== "same") as DiffEntry[];
  const removedByKey = new Map<string, number[]>();
  steps.forEach((e, i) => {
    if (e.kind !== "removed") return;
    const k = noiseKey(e.text);
    removedByKey.set(k, [...(removedByKey.get(k) ?? []), i]);
  });
  const drop = new Set<number>();
  steps.forEach((e, i) => {
    if (e.kind !== "added") return;
    const twin = removedByKey.get(noiseKey(e.text));
    if (twin?.length) { drop.add(i); drop.add(twin.shift()!); }
  });
  const entries = steps.filter((e, i) => !drop.has(i) && wordCount(e.text) >= MIN_PARAGRAPH_WORDS).map((e) => ({ kind: e.kind, text: e.text }));
  return { entries, added: entries.filter((e) => e.kind === "added").length, removed: entries.filter((e) => e.kind === "removed").length };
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
}

/** The unseen changes of a snapshot (baseline → latest), or undefined when there is nothing worth a chip. */
export function pendingChanges(s: Snapshot | undefined): PendingChanges | undefined {
  if (!s?.pending || !s.prev || (s.streak ?? 0) >= CHURN_VISITS) return undefined;
  const c = meaningfulChanges(s.prev.text, s.latest.text);
  return c.entries.length ? { ...c, since: s.prev.seen, at: s.latest.at } : undefined;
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

/** The chip's label: "Changed since Tue: 2 paragraphs added, 1 removed". */
export function changeLabel(c: { added: number; removed: number; since: number }, now: number, locale?: string): string {
  return `Changed since ${sinceWord(c.since, now, locale)}: ${countsText(c.added, c.removed)}`;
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
  /**
   * The person has seen the changes that lead to the version first seen at `at` (they opened the diff): the baseline moves
   * forward to it. Does nothing when the page has moved on since (its newer changes stay unseen). Answers whether it moved.
   */
  acknowledge(url: string, profile: string | undefined, at: number): Promise<boolean>;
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
    acknowledge: (url, profile, at) => serial(async () => {
      if (!enabled()) return false;
      const u = normalisePageUrl(url);
      if (!u) return false;
      const key = LOOK_KV.page(snapshotKey(u, profile));
      const s = readSnapshot(await kv.get<unknown>(key));
      if (!s || s.url !== u || (s.profile ?? "") !== (profile ?? "") || !s.pending || s.latest.at !== at) return false;
      const { pending: _seen, ...rest } = s;
      await kv.set(key, rest);
      return true;
    }),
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
