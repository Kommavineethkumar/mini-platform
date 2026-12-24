// Which pages belong to a project (Labs: Projects, docs/design/projects.md), so History, Bookmarks, Read later and Downloads can show
// one project's. The pure part: what a note holds, how it is read back, and every change to it. The store is ../projectTrail.ts.
//
// A page belongs when it is one of the project's own pages (the shell says those), or when it was visited, saved or downloaded in a tab
// of the project while the person worked in it. A note is that second half: the page's address as History compares addresses, and when
// that last happened. Never a title or text, and never a private or an agent's tab (the store refuses those).
//
// A note says nothing History, Bookmarks, Read later or Downloads does not: a row whose page is in none of them any more goes (`tie`).
import { historyUrlKey } from "./history";
import type { HistoryEntry, Tab } from "./types";
import { isWebUrl } from "./url";

/** The most pages kept for one project, and the most projects; the longest unused go first. */
export const TRAIL_ROWS_MAX = 1000;
export const TRAIL_PROJECTS_MAX = 60;
/** The most one project's note may weigh, well below the 1 MiB a stored value can hold. Long addresses reach it before the row count. */
export const TRAIL_CHARS_MAX = 400_000;
const KEY_MAX = 2048;

/** `saved`: it was saved or downloaded there, so the row does not need a visit in History to stay. */
export interface TrailRow { at: number; saved?: true }
export interface Trail { used: number; rows: ReadonlyMap<string, TrailRow> }
type StoredRow = [key: string, at: number, saved?: 1];
export interface StoredTrail { v: 1; used: number; rows: StoredRow[] }

export const emptyTrail = (): Trail => ({ used: 0, rows: new Map() });

// ---------------------------------------------------------------- a page's address

// The same two rules as `pageUrl` in ui/shell/src/state/projects.ts (projectTrail.test.ts holds them together).
const SECRET = /(?:^|[_.-])(?:access|auth|authorization|code|credentials?|id_token|jwt|key|nonce|otp|pass|passwd|password|pwd|saml\w*|secret|session|sessionid|sid|sig|signature|state|ticket|token)$/i;
const CAMEL_SECRET = /(?:Token|Secret|Password|Signature|Session|SessionId|Key)$/;

const known = new Map<string, string | null>();
/**
 * A page as the notes and the lists both name it: History's own way to tell two addresses apart, with every part of the query that
 * looks like a sign-in left out first. Null for what is not a web page, or is too long to keep.
 */
export function trailKey(url: string): string | null {
  const hit = known.get(url);
  if (hit !== undefined) return hit;
  let key: string | null = null;
  if (isWebUrl(url)) {
    let clean = url;
    if (url.includes("?")) {
      try {
        const u = new URL(url);
        const names = [...u.searchParams.keys()].filter((k) => SECRET.test(k) || CAMEL_SECRET.test(k));
        for (const k of names) u.searchParams.delete(k);
        if (names.length) clean = u.href;
      } catch { clean = ""; }
    }
    key = clean ? historyUrlKey(clean) : null;
    if (key && key.length > KEY_MAX) key = null;
  }
  // A long history is asked about on every draw, so an address is worked out once.
  if (known.size >= 20_000) known.clear();
  known.set(url, key);
  return key;
}

// ---------------------------------------------------------------- reading and storing

const time = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** A stored note, read back. Undefined when it is not one this Mini knows: it is then left as it is. */
export function readTrail(raw: unknown): Trail | undefined {
  if (raw === undefined || raw === null) return emptyTrail();
  if (typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const { v, used, rows } = raw as { v?: unknown; used?: unknown; rows?: unknown };
  if (v !== 1 || !Array.isArray(rows)) return undefined;
  const out = new Map<string, TrailRow>();
  for (const r of rows as unknown[]) {
    if (out.size >= TRAIL_ROWS_MAX) break;
    if (!Array.isArray(r) || typeof r[0] !== "string" || !r[0] || r[0].length > KEY_MAX || !time(r[1]) || out.has(r[0])) continue;
    out.set(r[0], r[2] === 1 ? { at: r[1], saved: true } : { at: r[1] });
  }
  return { used: time(used) ? used : 0, rows: out };
}

/** The note as it is stored, newest first and inside its limits; undefined when nothing is left to keep. */
export function storeTrail(t: Trail): StoredTrail | undefined {
  const rows: StoredRow[] = [];
  let chars = 0;
  for (const [key, r] of [...t.rows].sort((a, b) => b[1].at - a[1].at)) {
    // Quotes, commas and the time around each address. An address History can compare is plain ASCII but for a few hosts.
    chars += JSON.stringify(key).length + 24;
    if (rows.length >= TRAIL_ROWS_MAX || chars > TRAIL_CHARS_MAX) break;
    rows.push(r.saved ? [key, r.at, 1] : [key, r.at]);
  }
  return rows.length ? { v: 1, used: t.used, rows } : undefined;
}

// ---------------------------------------------------------------- adding

/** The later of two times a page was there; once saved, it stays so. */
const joined = (a: TrailRow | undefined, b: TrailRow): TrailRow => ({ at: Math.max(a?.at ?? 0, b.at), ...(a?.saved || b.saved ? { saved: true as const } : {}) });

export function addRows(t: Trail, add: ReadonlyMap<string, TrailRow>): Trail {
  if (!add.size) return t;
  const rows = new Map(t.rows);
  let used = t.used;
  for (const [key, r] of add) { rows.set(key, joined(rows.get(key), r)); used = Math.max(used, r.at); }
  return { used, rows };
}

/** What the shell said of the project, and which tabs were found to be opened from its own. */
export interface TabsHere { ids: ReadonlySet<string>; opened: ReadonlySet<string>; since: number }
type TabLike = Pick<Tab, "id" | "parentId" | "openedAt" | "private" | "agent">;
/**
 * Whether a tab is in the project: one the shell named, or one opened from such a tab since the person came in. A tab the person opened
 * by itself is not: the sidebar offers it ("Not in this project yet"), and nothing is taken for granted. Private and agent tabs never are.
 */
export function tabInProject(tab: TabLike, tabs: readonly TabLike[], here: TabsHere): boolean {
  let t: TabLike | undefined = tab;
  const seen = new Set<string>();
  while (t && !t.private && !t.agent && !seen.has(t.id)) {
    if (here.ids.has(t.id) || here.opened.has(t.id)) return true;
    seen.add(t.id);
    const from: string | null | undefined = t.parentId;
    if (!from || (t.openedAt ?? 0) < here.since) return false;
    // The tab it came from may be closed by now.
    if (here.ids.has(from) || here.opened.has(from)) return true;
    t = tabs.find((x) => x.id === from);
  }
  return false;
}

// ---------------------------------------------------------------- forgetting

export type Taken = Map<string, TrailRow>;
/** A change to a note, with the rows it took out or changed as they were, for Undo. */
export interface Cut { trail: Trail; taken: Taken }

const cut = (t: Trail, to: (key: string, r: TrailRow) => TrailRow | null): Cut => {
  const rows = new Map<string, TrailRow>(), taken: Taken = new Map();
  for (const [key, r] of t.rows) {
    const next = to(key, r);
    if (next) rows.set(key, next);
    if (next !== r) taken.set(key, r);
  }
  return taken.size ? { trail: { ...t, rows }, taken } : { trail: t, taken };
};

/** History deleted from a time on: every page last there since then goes. */
export const cutSince = (t: Trail, since: number): Cut => cut(t, (_, r) => (r.at >= since ? null : r));

/**
 * Some visits were deleted. `gone` are their pages, `left` the newest visit still kept to each page. A page with no visit left goes; one
 * with an older visit left keeps that visit's time, so a note never tells of a visit that was deleted.
 */
export const cutPages = (t: Trail, gone: ReadonlySet<string>, left: ReadonlyMap<string, number>): Cut => cut(t, (key, r) => {
  if (!gone.has(key)) return r;
  const newest = left.get(key);
  return newest === undefined ? null : newest < r.at ? { ...r, at: newest } : r;
});

/** The newest visit to each page of a list. */
export function newestVisits(...lists: readonly (readonly Pick<HistoryEntry, "url" | "visitedAt">[])[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const list of lists) for (const h of list) {
    const key = trailKey(h.url);
    if (key && !(h.visitedAt <= (out.get(key) ?? -Infinity))) out.set(key, h.visitedAt);
  }
  return out;
}

/** A visit this recent may still be on its way to History. */
export const TIE_GRACE_MS = 60_000;
/** What the lists hold now. `full`: History is at its cap, so visits before `oldest` may only have aged out of it. `saved`: null when a list could not be read. */
export interface TieBook { visits: ReadonlyMap<string, number>; full: boolean; oldest: number; saved: ReadonlySet<string> | null }
/**
 * Let go of what no list has any more. History is also deleted where the Browser is not asked: in Settings, by how long Mini keeps
 * things, in another workspace. A visited page goes when the visit it was noted at is gone; a saved one when it is saved nowhere too.
 */
export const tie = (t: Trail, book: TieBook, now: number): Trail => cut(t, (key, r) => {
  if (now - r.at < TIE_GRACE_MS) return r;
  const newest = book.visits.get(key);
  if (r.saved) return newest !== undefined || !book.saved || book.saved.has(key) ? r : null;
  if (newest !== undefined) return newest < r.at ? null : r;
  return book.full && r.at < book.oldest ? r : null;
}).trail;
