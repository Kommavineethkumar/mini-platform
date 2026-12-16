// Kept in Notes (`kept.items` v1, provider side): the PDFs a person has been reading in the Reader, for Notes, through
// `reader.kept.list.v1` and `reader.kept.about.v1` (worker.ts). Notes shows the rows and opens each one here, in the
// Reader's own view at the page the person stopped on.
//
// What the Reader keeps of its own: the library (the recent PDFs of this workspace, each with its title, the page reached and
// when), on this device. That is what is listed. Not listed: the PDFs the person pinned and the spots kept in them (place.ts:
// only the view reads or writes them, never an action), reading preferences, and anything of a document review (the notes and
// replies live in the Portal, which the Reader only reads). A document's text is never read here: the worker has no PDF engine.
//
// Who gets rows. Only the Notes app acting for the person: the host-verified actor `{ kind: "app", appId: "dev.mini.notes" }`
// with no agent run attached. What someone reads is private (the "Continue reading" widget marks every title private), so the
// source is marked private and no agent, other app or the person's shell gets it through these actions; every other caller
// hears that the Reader keeps nothing here. `reader.library.list.v1` (the Reader's own recents) answers the Reader itself, the
// person and Mini (`listsLibrary`), never another app or an agent run: they hear an empty library, so it does not hand out
// what these actions keep to Notes alone.
//
// Pure: no SDK, no DOM.
import { isBlockedPath, isPdfPath } from "./policy";

export const KEPT_LIST = "reader.kept.list.v1";
export const KEPT_ABOUT = "reader.kept.about.v1";
export const NOTES_APP = "dev.mini.notes";
export const READER_APP = "dev.mini.reader";

export const KEPT_LIMITS = { id: 128, title: 200, snippet: 300, badge: 24, scope: 60, list: 100, about: 50, params: 1024 } as const;
const LIST_DEFAULT = 50;
const ABOUT_DEFAULT = 10;
const MAX_QUERY = 200;
const MAX_WORDS = 8;

export interface KeptSource { id: string; label: string; icon?: string; count?: number; private?: boolean }
export interface KeptItem {
  id: string; source: string; title: string; snippet?: string; badge?: string; scope?: string; updatedAt?: number; pinned?: boolean;
  open: { view: string; params?: Record<string, unknown> };
}
export interface KeptList { sources: KeptSource[]; items: KeptItem[]; total: number; nextCursor?: string }
export interface KeptSection { id: string; label: string; total: number; items: KeptItem[] }

export const RECENT_SOURCE: KeptSource = { id: "recent", label: "Recent PDFs", icon: "reader", private: true };
export const EMPTY_LIST: KeptList = { sources: [], items: [], total: 0 };

type Actor = { kind?: string; appId?: string } | undefined;

/**
 * May this caller list the library through `reader.library.list.v1`? The Reader itself (its own view, as the host verified
 * its token), the person (the shell, the CLI) and Mini (`system`), with no agent run behind the call. Another app or an
 * agent gets an empty list: what someone reads is private, and Notes reads it only through the kept actions.
 */
export function listsLibrary(actor: Actor, task: unknown): boolean {
  if (typeof task === "string" && task) return false;
  return actor?.kind === "user" || actor?.kind === "system" || (actor?.kind === "app" && actor.appId === READER_APP);
}

/** May this caller read the library? Only the Notes app itself, as the host verified its token, with no run behind the call. */
export function readsLibrary(actor: Actor, task: unknown): boolean {
  return actor?.kind === "app" && actor.appId === NOTES_APP && !(typeof task === "string" && task);
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const invalid = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });

/** One line of plain text within `max`: control and direction characters out, white space folded, a cut ends in "…". */
export function plain(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  const t = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, " ").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  let cut = t.slice(0, max - 1);
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

/** A library path as the Reader stores it: workspace-relative, a PDF, no `..`, not in a blocked folder. Else null. */
function libraryPath(v: unknown): string | null {
  if (typeof v !== "string" || !v || v.length > 900 || v.startsWith("/") || /^[a-z]:/i.test(v)) return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  if (/[\u0000-\u001f\u007f-\u009f\\]/.test(v) || v.split("/").some((p) => !p || p === "." || p === "..")) return null;
  return isPdfPath(v) && !isBlockedPath(v) ? v : null;
}

const whole = (v: unknown, min: number): number | undefined => (typeof v === "number" && Number.isSafeInteger(v) && v >= min ? v : undefined);

/** A library record as a row: its title, the page reached, the path as the place it is, and the way back to that page. */
export function recordRow(r: unknown, id: (path: string) => string): KeptItem | undefined {
  if (!isRecord(r)) return undefined;
  const path = libraryPath(r.path);
  if (!path) return undefined;
  const pages = whole(r.pages, 1);
  const page = whole(r.page, 1);
  const at = pages && page && page <= pages ? page : undefined;
  const params = { path, ...(at ? { page: at } : {}) };
  if (utf8Length(JSON.stringify(params)) > KEPT_LIMITS.params) return undefined;
  const base = path.slice(path.lastIndexOf("/") + 1);
  const title = plain(r.title, KEPT_LIMITS.title) || plain(base, KEPT_LIMITS.title);
  const updatedAt = typeof r.updatedAt === "number" && Number.isFinite(r.updatedAt) && r.updatedAt > 0 ? r.updatedAt : undefined;
  return {
    id: id(path), source: RECENT_SOURCE.id, title,
    snippet: plain(path, KEPT_LIMITS.snippet),
    ...(at && pages ? { badge: plain(`Page ${at} of ${pages}`, KEPT_LIMITS.badge) } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    open: { view: "main", params },
  };
}

const byNewest = (a: KeptItem, b: KeptItem) => (b.updatedAt ?? -Infinity) - (a.updatedAt ?? -Infinity) || a.title.localeCompare(b.title);

function limitOf(v: unknown, max: number, dflt: number): number {
  if (v === undefined || v === null) return dflt;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > max) throw invalid(`limit must be a whole number from 1 to ${max}.`);
  return v;
}
const CURSOR = /^[1-9][0-9]{0,5}$/;

/** `reader.kept.list.v1` for Notes: the recent PDFs, newest first; `query` words over title and path. */
export function keptList(input: unknown, records: unknown[], id: (path: string) => string): KeptList {
  const p = isRecord(input) ? input : {};
  if (p.source !== undefined && p.source !== null && typeof p.source !== "string") throw invalid("source must be text.");
  if (p.query !== undefined && p.query !== null && typeof p.query !== "string") throw invalid("query must be text.");
  const limit = limitOf(p.limit, KEPT_LIMITS.list, LIST_DEFAULT);
  if (p.cursor !== undefined && p.cursor !== null && (typeof p.cursor !== "string" || !CURSOR.test(p.cursor))) throw invalid("cursor is not one this action gave.");
  const offset = typeof p.cursor === "string" ? Number(p.cursor) : 0;
  const words = (typeof p.query === "string" ? p.query.slice(0, MAX_QUERY).toLowerCase().split(/\s+/).filter(Boolean) : []).slice(0, MAX_WORDS);
  const rows: KeptItem[] = [];
  for (const r of records) {
    const row = recordRow(r, id);
    if (row && !rows.some((x) => x.id === row.id)) rows.push(row);
  }
  rows.sort(byNewest);
  const source = typeof p.source === "string" && p.source ? p.source : undefined;
  const hits = rows.filter((r) => (source === undefined || r.source === source) && words.every((w) => `${r.title} ${r.snippet ?? ""}`.toLowerCase().includes(w)));
  const items = hits.slice(offset, offset + limit);
  const next = offset + limit;
  return { sources: [{ ...RECENT_SOURCE, count: rows.length }], items, total: hits.length, ...(next < hits.length ? { nextCursor: String(next) } : {}) };
}

/** One recent PDF as Mini's search shows it: the path the Reader opens, the title, and where the person stopped. */
export interface LibraryHit { path: string; title: string; where: string }
/** Most rows `reader.library.search.v1` answers with. */
export const SEARCH_MAX = 20;
const SEARCH_DEFAULT = 8;

/**
 * `reader.library.search.v1` for Mini's search (the manifest's `search` provider): the recent PDFs whose title or path has
 * every word of `query`, newest first. Only what the library already keeps (title, path, page reached), never document
 * text. No words, no rows; the query is cut to `MAX_QUERY` characters and the answer to `SEARCH_MAX` rows.
 */
export function librarySearch(input: unknown, records: unknown[], id: (path: string) => string): { results: LibraryHit[] } {
  const p = isRecord(input) ? input : {};
  const words = (typeof p.query === "string" ? p.query.slice(0, MAX_QUERY).toLowerCase().split(/\s+/).filter(Boolean) : []).slice(0, MAX_WORDS);
  if (!words.length) return { results: [] };
  const limit = typeof p.limit === "number" && Number.isFinite(p.limit) ? Math.min(SEARCH_MAX, Math.max(1, Math.floor(p.limit))) : SEARCH_DEFAULT;
  const rows: KeptItem[] = [];
  for (const r of records) {
    const row = recordRow(r, id);
    if (row && !rows.some((x) => x.id === row.id)) rows.push(row);
  }
  rows.sort(byNewest);
  const results: LibraryHit[] = [];
  for (const r of rows) {
    if (results.length >= limit) break;
    const path = String(r.open.params?.path ?? "");
    if (!words.every((w) => `${r.title} ${path}`.toLowerCase().includes(w))) continue;
    const cut = path.lastIndexOf("/");
    results.push({ path, title: r.title, where: [r.badge, cut > 0 ? plain(path.slice(0, cut), 80) : ""].filter(Boolean).join(" · ") });
  }
  return { results };
}

/**
 * `reader.kept.about.v1` for Notes: a document is where the person stopped reading it, when it is in the library. The path
 * is compared as the Reader stores it (workspace-relative); a leading `./` or the workspace prefix is not guessed at.
 */
export function keptAbout(input: unknown, subject: { kind: string; path?: string } | null, records: unknown[], id: (path: string) => string): { sections: KeptSection[] } {
  const p = isRecord(input) ? input : {};
  const limit = limitOf(p.limit, KEPT_LIMITS.about, ABOUT_DEFAULT);
  if (subject?.kind !== "document") return { sections: [] };
  const path = libraryPath(subject.path);
  if (!path) return { sections: [] };
  const rows = records.filter((r) => isRecord(r) && r.path === path).map((r) => recordRow(r, id)).filter((r): r is KeptItem => !!r).slice(0, 1);
  return rows.length ? { sections: [{ id: "reading", label: "Where you stopped reading", total: rows.length, items: rows.slice(0, limit) }] } : { sections: [] };
}
