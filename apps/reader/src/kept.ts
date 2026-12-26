// Kept in Notes (`kept.items` v1, provider side): the PDFs a person has been reading in the Reader, for Notes, through
// `reader.kept.list.v1`, `reader.kept.about.v1` and `reader.kept.item.v1` (worker.ts). Notes shows the rows and opens each one here, in the
// Reader's own view at the page the person stopped on.
//
// What the Reader keeps of its own: the library (the recent PDFs of this workspace, each with its title, the page reached and
// when), on this device. That is what is listed, and with Labs' Study on, the excerpts too (keptExcerpts.ts). Not listed: the PDFs the person pinned and the spots kept in them (place.ts:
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
import {
  isNotesActor,
  keptInvalid as invalid,
  keptLimit as limitOf,
  keptPlain as plain,
  keptUtf8Length as utf8Length,
  NOTES_APP_ID as NOTES_APP,
  type KeptDetail,
  type KeptItem,
  type KeptSection,
  type KeptSource,
} from "@mini/sdk/kept";
import { KEPT_LIMITS } from "./keptLimits";
import { EXCERPT_SOURCE, excerptDetail, excerptRows, excerptSection } from "./keptExcerpts";
import { isBlockedPath, isPdfPath } from "./policy";
import type { PdfExcerpts } from "./study/library";

export { KEPT_LIMITS, NOTES_APP, plain, type KeptItem, type KeptSection, type KeptSource };

export const KEPT_LIST = "reader.kept.list.v1";
export const KEPT_ABOUT = "reader.kept.about.v1";
export const READER_APP = "dev.mini.reader";

const LIST_DEFAULT = 50;
const ABOUT_DEFAULT = 10;
const MAX_QUERY = 200;
const MAX_WORDS = 8;

export interface KeptList { sources: KeptSource[]; items: KeptItem[]; total: number; nextCursor?: string }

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
export const readsLibrary = (actor: Actor, task: unknown): boolean => isNotesActor(actor, task);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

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

const CURSOR = /^[1-9][0-9]{0,5}$/;

/**
 * `reader.kept.list.v1` for Notes: the recent PDFs and, when `studies` is given, the excerpts, newest first; `query` words over
 * title and path, or over all of an excerpt's words.
 */
export function keptList(input: unknown, records: unknown[], id: (path: string) => string, studies?: readonly PdfExcerpts[]): KeptList {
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
  const excerpts = studies ? excerptRows(studies, id) : [];
  const hay = new Map(excerpts.map((r) => [r.row, r]));
  const all = excerpts.length ? [...rows, ...excerpts.map((r) => r.row)].sort(byNewest) : rows;
  const hits = all.filter((r) => (source === undefined || r.source === source) && words.every((w) => (hay.get(r)?.hay ?? `${r.title} ${r.snippet ?? ""}`).toLowerCase().includes(w)));
  const items = hits.slice(offset, offset + limit).map((r) => (words.length ? hay.get(r)?.found(words) ?? r : r));
  const next = offset + limit;
  const sources = [{ ...RECENT_SOURCE, count: rows.length }, ...(excerpts.length ? [{ ...EXCERPT_SOURCE, count: excerpts.length }] : [])];
  return { sources, items, total: hits.length, ...(next < hits.length ? { nextCursor: String(next) } : {}) };
}

/**
 * `reader.kept.about.v1` for Notes: a document is where the person stopped reading it, when it is in the library. The path
 * is compared as the Reader stores it (workspace-relative); a leading `./` or the workspace prefix is not guessed at.
 * `study` is what the person excerpted from that document, when it may be shown.
 */
export function keptAbout(input: unknown, subject: { kind: string; path?: string } | null, records: unknown[], id: (path: string) => string, study?: PdfExcerpts): { sections: KeptSection[] } {
  const p = isRecord(input) ? input : {};
  const limit = limitOf(p.limit, KEPT_LIMITS.about, ABOUT_DEFAULT);
  if (subject?.kind !== "document") return { sections: [] };
  const path = libraryPath(subject.path);
  if (!path) return { sections: [] };
  const rows = records.filter((r) => isRecord(r) && r.path === path).map((r) => recordRow(r, id)).filter((r): r is KeptItem => !!r).slice(0, 1);
  const reading: KeptSection[] = rows.length ? [{ id: "reading", label: "Where you stopped reading", total: rows.length, items: rows.slice(0, limit) }] : [];
  return { sections: [...reading, ...excerptSection(study?.path === path ? study : undefined, limit, id)] };
}

/** `reader.kept.item.v1` for Notes: a row of the list again, and an excerpt's whole words. */
export function keptItem(asked: { source: string; id: string } | null, records: unknown[], id: (path: string) => string, studies: readonly PdfExcerpts[] = []): KeptDetail {
  if (asked?.source === EXCERPT_SOURCE.id) return excerptDetail(studies, asked.id, id) ?? { item: null };
  if (asked?.source !== RECENT_SOURCE.id) return { item: null };
  return { item: records.map((r) => recordRow(r, id)).find((r) => r?.id === asked.id) ?? null };
}
