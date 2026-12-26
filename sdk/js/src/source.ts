// Where something came from, and the way back to it (docs/design/sources.md). Browser, Reader, Notes, Canvas and the Agent
// all keep words that started somewhere else: a page, a PDF's page, a note, a chat, a task, an event, a file, a board, a session,
// an app being built. This is the one shape they hand each other for that place, so it can always be opened again, at the
// passage when its words are known, and in the workspace and project it is in.
//
//   const from = parseSource(raw);                       // null: say nothing about where it came from
//   if (from) mini.ui.openView(sourceView(from, mini.context));   // in its own app, at the passage, where it lives
//
// Everything here is pure, so a worker, a view and the tests share one copy. `parseSource` is the boundary: it never throws,
// keeps only the fields below, cuts them to size, and drops from an address what can carry a session or a password.
// A private tab has no source: the app that reads the tab refuses before it builds one (docs/design/cross-app-flow.md).

import * as MINI from "@mini/types/appIds";

export const SOURCE_LIMITS = { url: 2048, path: 1024, id: 200, title: 200, quote: 600, page: 100_000, line: 10_000_000, /** How far on the last line may be. */ lines: 2_000 } as const;

/**
 * The workspace and project a thing is in: ids as Mini's context has them, never a name. A thing opened from somewhere else opens
 * there (`sourceView`). Left out by a sender that means "here", and never kept where other people can read it.
 */
export interface SourcePlace { workspace: string; project?: string }
/** A passage's own words, or none when only the page is known. */
interface SourceWords { title?: string; quote?: string; place?: SourcePlace }
export interface PageSource extends SourceWords { kind: "page"; url: string }
/** A PDF as the Reader names it (its path in the workspace), and the page counted from 1. */
export interface DocumentSource extends SourceWords { kind: "document"; path: string; page?: number }
export interface NoteSource extends SourceWords { kind: "note"; id: string }
export interface ChatSource extends SourceWords { kind: "chat"; id: string }
/** A task on the board of its project (or the person's own). */
export interface TaskSource extends SourceWords { kind: "task"; id: string }
/** An event, and the local day it starts on (`YYYY-MM-DD`): Schedule opens a repeating one at that day. */
export interface EventSource extends SourceWords { kind: "event"; id: string; day: string }
/** A file as Files names it (its path in the workspace): a picture, a table, plain text; at a line counted from 1 when one is meant, or the lines `line` up to and with `to`. A PDF is a `document`. */
export interface FileSource extends SourceWords { kind: "file"; path: string; line?: number; to?: number }
/** Lines of a file. The code itself is no `quote`; `title` is the part's name ("priceOf"). */
export type CodeSource = FileSource & { line: number };
/** A place on a board: `go` is the shapes to show, as a Canvas link names them, `id` a copy board of this device. */
export interface BoardSource extends SourceWords { kind: "board"; id?: string; go?: string }
/** A live session in Creative. */
export interface SessionSource extends SourceWords { kind: "session"; id: string }
/** An app being made in Builder, by its project there. */
export interface AppSource extends SourceWords { kind: "app"; id: string }
export type SourceRef = PageSource | DocumentSource | NoteSource | ChatSource | TaskSource | EventSource | FileSource | BoardSource | SessionSource | AppSource;

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is being looked for
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is being looked for
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
/** Query fields that can carry a session, a password or a key. The rest of the query stays: a video or a search needs it. */
const SECRET_FIELD = /^(access[_-]?token|id[_-]?token|refresh[_-]?token|token|api[_-]?key|apikey|key|secret|client[_-]?secret|password|passwd|pwd|auth|authorization|session|sessionid|sid|sig|signature|code|x-amz-.*|x-goog-.*)$/i;
/** Fields that say who sent the person there, not which page it is. */
const TRACKING_FIELD = /^(utm_[a-z_]+|fbclid|gclid|dclid|msclkid|mc_[ce]id|igshid)$/i;

const text = (v: unknown, max: number): string => {
  if (typeof v !== "string") return "";
  const one = v.slice(0, max * 8).replace(HIDDEN, " ").replace(/\s+/g, " ").trim();
  if (one.length <= max) return one;
  const cut = one.slice(0, max), at = cut.lastIndexOf(" ");
  return (at > max / 2 ? cut.slice(0, at) : cut).trim();
};

/**
 * An address fit to keep beside a quote: http or https, with no user name or password, no part after `#`, and without the
 * query fields that can carry a session or say which advert led there. Null when nothing usable is left.
 */
export function sourceUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 8192) return null;
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname) return null;
  u.username = ""; u.password = ""; u.hash = "";
  for (const k of [...u.searchParams.keys()]) if (SECRET_FIELD.test(k) || TRACKING_FIELD.test(k)) u.searchParams.delete(k);
  const out = u.toString();
  return out.length <= SOURCE_LIMITS.url ? out : null;
}

const id = (v: unknown): string | null => (typeof v === "string" && v.length >= 1 && v.length <= SOURCE_LIMITS.id && !CONTROL.test(v) ? v : null);

/** A path inside the workspace folder, or "" for anything else. */
const pathIn = (v: unknown): string => {
  const path = typeof v === "string" ? v.trim() : "";
  return path && path.length <= SOURCE_LIMITS.path && !CONTROL.test(path) && !path.split(/[\\/]/).includes("..") ? path : "";
};
const count = (v: unknown, max: number): number | undefined => (Number.isSafeInteger(v) && (v as number) >= 1 && (v as number) <= max ? (v as number) : undefined);

// The shapes the shell takes in a link (`LINK_PARAMS`, ui/shell/src/state/openLink.ts), so a place is one it can go to.
const WORKSPACE = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,95}$/;
const PROJECT = /^[A-Za-z0-9][A-Za-z0-9_./-]{0,63}$/;
const DAY = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
/** Shapes of a board, a board of this device, a session: the shapes Canvas (links.ts) and Creative (model.ts) read. */
const SHAPES = /^[a-z0-9]{1,16}:\d{1,9}(?:,[a-z0-9]{1,16}:\d{1,9}){0,23}$/;
const BOARD = /^[A-Za-z0-9._-]{1,64}$/;

/** The workspace and project of a context, or undefined when they cannot be named. What the sender puts in `place`. */
export function sourcePlace(context: unknown): SourcePlace | undefined {
  if (!context || typeof context !== "object") return undefined;
  const { workspace, project } = context as Record<string, unknown>;
  if (typeof workspace !== "string" || !WORKSPACE.test(workspace)) return undefined;
  if (project === undefined || project === null || project === "") return { workspace };
  // A project that cannot be read is not "no project": the workspace's own board or notes would be the wrong place.
  return typeof project === "string" && PROJECT.test(project) ? { workspace, project } : undefined;
}

const bare = (project: unknown): string => (typeof project === "string" ? project.slice(project.lastIndexOf("/") + 1) : "");

/** These are the workspace's, whichever of its projects the person is in: its folder's files, and each person's own chats and apps. */
const WORKSPACE_WIDE: ReadonlySet<SourceRef["kind"]> = new Set(["document", "file", "chat", "app"]);

/** The place to open `s` in, or undefined when it can be opened where the person is (`here`) or it names no place. */
export function placeElsewhere(s: Pick<SourceRef, "kind" | "place">, here?: { workspace?: string; project?: string } | null): SourcePlace | undefined {
  const at = s.place;
  if (!at) return undefined;
  const same = at.workspace === here?.workspace && (WORKSPACE_WIDE.has(s.kind) || bare(at.project) === bare(here?.project));
  return same ? undefined : at;
}

/** `s` with the place it is in, when its sender named none: `context` is where it was read. A web page is the same everywhere. */
export function placedSource<S extends SourceRef>(s: S, context: unknown): S {
  const place = s.kind === "page" || s.place ? undefined : sourcePlace(context);
  return place ? { ...s, place } : s;
}

/** A source as another app sent it, or null when it does not name a place. */
export function parseSource(raw: unknown): SourceRef | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const title = text(r.title, SOURCE_LIMITS.title), quote = text(r.quote, SOURCE_LIMITS.quote);
  // A web page is the same page everywhere.
  const place = r.kind === "page" ? undefined : sourcePlace(r.place);
  const words: SourceWords = { ...(title ? { title } : {}), ...(quote ? { quote } : {}), ...(place ? { place } : {}) };
  if (r.kind === "page") {
    const url = sourceUrl(r.url);
    return url ? { kind: "page", url, ...words } : null;
  }
  if (r.kind === "document") {
    const path = pathIn(r.path), page = count(r.page, SOURCE_LIMITS.page);
    return path ? { kind: "document", path, ...(page ? { page } : {}), ...words } : null;
  }
  if (r.kind === "file") {
    const path = pathIn(r.path), line = count(r.line, SOURCE_LIMITS.line), last = line ? count(r.to, line + SOURCE_LIMITS.lines) : undefined;
    return path ? { kind: "file", path, ...(line ? { line } : {}), ...(line && last && last >= line ? { to: last } : {}), ...words } : null;
  }
  if (r.kind === "event") {
    const key = id(r.id);
    return key && typeof r.day === "string" && DAY.test(r.day) ? { kind: "event", id: key, day: r.day, ...words } : null;
  }
  if (r.kind === "board") {
    const board = typeof r.id === "string" && BOARD.test(r.id) ? r.id : undefined, go = typeof r.go === "string" && SHAPES.test(r.go) ? r.go : undefined;
    // An id or a spot that does not read would open another board, or the wrong end of this one.
    if ((r.id !== undefined && !board) || (r.go !== undefined && !go)) return null;
    return { kind: "board", ...(board ? { id: board } : {}), ...(go ? { go } : {}), ...words };
  }
  if (r.kind === "note" || r.kind === "chat" || r.kind === "task" || r.kind === "session" || r.kind === "app") {
    const key = id(r.id);
    return key ? { kind: r.kind, id: key, ...words } : null;
  }
  return null;
}

/** The app and view params that show a source again. */
function shownIn(s: SourceRef): { app: string; params: Record<string, unknown> } {
  const quote = s.quote ? { quote: s.quote } : {};
  switch (s.kind) {
    case "page": return { app: MINI.browser, params: { url: s.url, ...quote } };
    case "document": return { app: MINI.reader, params: { path: s.path, ...(s.page ? { page: s.page } : {}), ...quote } };
    case "note": return { app: MINI.notes, params: { noteId: s.id } };
    case "chat": return { app: MINI.agent, params: { conversationId: s.id } };
    case "task": return { app: MINI.teamboard, params: { task: s.id } };
    case "event": return { app: MINI.schedule, params: { eventId: s.id, day: s.day } };
    case "file": return s.line ? { app: MINI.editor, params: { path: s.path, line: s.line, ...(s.to ? { to: s.to } : {}) } } : { app: MINI.files, params: { path: s.path } };
    case "board": return { app: MINI.canvas, params: { ...(s.id ? { board: s.id } : {}), ...(s.go ? { go: s.go } : {}) } };
    case "session": return { app: MINI.creative, params: { session: s.id, ...(s.title ? { title: s.title } : {}) } };
    case "app": return { app: MINI.builder, params: { project: s.id } };
  }
}

/**
 * The source a view of `app` shows, read from its params: the way `sourceView` goes, backwards. For a hand-off that says how to open
 * the thing again in the sending app (`parseIntentBack`): it then has a name and an icon like any other source. Null for a view
 * that shows no one thing. `words` are the thing's title and the workspace it is in, when the sender gave them.
 */
export function sourceOfView(app: unknown, params: unknown, words: { title?: unknown; place?: unknown } = {}): SourceRef | null {
  if (!params || typeof params !== "object") return null;
  const p = params as Record<string, unknown>, of = (r: Record<string, unknown>) => parseSource({ ...r, title: words.title, place: words.place });
  switch (app) {
    case MINI.browser: return of({ kind: "page", url: p.url, quote: p.quote });
    case MINI.reader: return of({ kind: "document", path: p.path, page: p.page, quote: p.quote });
    case MINI.notes: return of({ kind: "note", id: p.noteId });
    case MINI.agent: return of({ kind: "chat", id: p.conversationId });
    case MINI.teamboard: return of({ kind: "task", id: p.task ?? p.taskId });
    case MINI.schedule: return of({ kind: "event", id: p.eventId, day: p.day });
    case MINI.editor: case MINI.files: return of({ kind: "file", path: p.path, line: p.line, to: p.to });
    case MINI.canvas: return p.board === undefined && p.go === undefined ? null : of({ kind: "board", id: p.board, go: p.go });
    case MINI.creative: return of({ kind: "session", id: p.session });
    case MINI.builder: return of({ kind: "app", id: p.project });
    default: return null;
  }
}

/** What `mini.ui.openView` takes. `context` is there only for a thing in another workspace or project: Mini goes there first. */
export interface SourceView { app: string; view: string; slot: "pane"; params: Record<string, unknown>; context?: SourcePlace }

/**
 * The view that shows a source again: the page or PDF at the passage, the note, the chat, the task… For `mini.ui.openView`. Give
 * `here` (`mini.context`), so a thing that is in another workspace or project is opened there and one that is here just opens.
 */
export function sourceView(s: SourceRef, here?: { workspace?: string; project?: string } | null): SourceView {
  const { app, params } = shownIn(s), context = placeElsewhere(s, here);
  return { app, view: "main", slot: "pane", params, ...(context ? { context } : {}) };
}

const hostOf = (url: string): string => url.replace(/^https?:\/\/(www\.)?/i, "").split(/[/?#]/)[0] ?? "";
const fileOf = (path: string): string => path.split(/[\\/]/).pop() || path;

/** Whether a source is lines of a file. */
export const isCodeSource = (s: SourceRef | null | undefined): s is CodeSource => s?.kind === "file" && s.line !== undefined;
const linesOf = ({ line, to = line }: Pick<CodeSource, "line" | "to">): string => (to > line ? `lines ${line}–${to}` : `line ${line}`);
/** Where the lines are, for a sentence: "src/prices.ts, lines 12–18". */
export const codePlace = (s: Pick<CodeSource, "path" | "line" | "to">): string => `${s.path}, ${linesOf(s)}`;

/** A source in a few words: its title and, for a page, its site; for a PDF, the page. Never an id. */
export function sourceLabel(s: SourceRef): string {
  switch (s.kind) {
    case "page": return s.title ? `${s.title} · ${hostOf(s.url)}` : hostOf(s.url);
    case "document": return `${s.title || fileOf(s.path)}${s.page ? `, p. ${s.page}` : ""}`;
    case "note": return s.title || "A note";
    case "chat": return s.title || "A chat";
    case "file": return `${s.title || fileOf(s.path)}${s.line ? `, ${linesOf(s as CodeSource)}` : ""}`;
    case "task": return s.title || "A task";
    case "event": return s.title || "An event";
    case "board": return s.title || "A board";
    case "session": return s.title || "A session";
    case "app": return s.title || "An app";
  }
}

/** The button that opens it, in words. */
export function sourceOpenLabel(s: SourceRef): string {
  switch (s.kind) {
    case "page": return `Open ${hostOf(s.url)}`;
    case "document": return s.page ? `Open in Reader · p. ${s.page}` : "Open in Reader";
    case "note": return "Open the note";
    case "chat": return "Open the chat";
    case "file": return s.line ? `Open in Editor · ${linesOf(s as CodeSource)}` : "Open in Files";
    case "task": return "Open the task";
    case "event": return "Open the event";
    case "board": return "Open the board";
    case "session": return "Open the session";
    case "app": return "Open in Builder";
  }
}

/** The same thing, whatever the words: one page, one PDF (any of its pages), one note, one task. For listing each source once. */
export function sourceKey(s: SourceRef): string {
  switch (s.kind) {
    case "page": return `page:${s.url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")}`;
    case "document": case "file": return `${s.kind}:${s.path}`;
    case "event": return `event:${s.id}:${s.day}`;
    case "board": return `board:${s.id ?? ""}:${s.go ?? ""}`;
    default: return `${s.kind}:${s.id}`;
  }
}
