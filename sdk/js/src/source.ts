// Where something came from, and the way back to it (docs/design/sources.md). Browser, Reader, Notes, Canvas and the Agent
// all keep words that started somewhere else: a page, a PDF's page, a note, a chat. This is the one shape they hand each
// other for that place, so a quote can always open it again, at the passage when its words are known.
//
//   const from = parseSource(raw);                       // null: say nothing about where it came from
//   if (from) mini.ui.openView(sourceView(from));        // the Browser, the Reader, Notes or the Agent, at the passage
//
// Everything here is pure, so a worker, a view and the tests share one copy. `parseSource` is the boundary: it never throws,
// keeps only the fields below, cuts them to size, and drops from an address what can carry a session or a password.
// A private tab has no source: the app that reads the tab refuses before it builds one (docs/design/cross-app-flow.md).

import { momentLabel, momentOf } from "./pageMoment";

export const SOURCE_LIMITS = { url: 2048, path: 1024, id: 200, title: 200, quote: 600, page: 100_000 } as const;

/** A passage's own words, or none when only the page is known. */
interface SourceWords { title?: string; quote?: string }
export interface PageSource extends SourceWords { kind: "page"; url: string }
/** A PDF as the Reader names it (its path in the workspace), and the page counted from 1. */
export interface DocumentSource extends SourceWords { kind: "document"; path: string; page?: number }
export interface NoteSource extends SourceWords { kind: "note"; id: string }
export interface ChatSource extends SourceWords { kind: "chat"; id: string }
/** A file as Files names it (its path in the workspace): a picture, a table, plain text. A PDF is a `document`. */
export interface FileSource extends SourceWords { kind: "file"; path: string }
export type SourceRef = PageSource | DocumentSource | NoteSource | ChatSource | FileSource;

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is being looked for
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is being looked for
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
/** Query fields that can carry a session, a password or a key. The rest of the query stays: a video or a search needs it. */
const SECRET_FIELD = /^(access[_-]?token|id[_-]?token|refresh[_-]?token|token|api[_-]?key|apikey|key|secret|client[_-]?secret|password|passwd|pwd|auth|authorization|session|sessionid|sid|sig|signature|code|x-amz-.*|x-goog-.*)$/i;
/** Fields that say who sent the person there, not which page it is. */
const TRACKING_FIELD = /^(utm_[a-z_]+|fbclid|gclid|dclid|msclkid|mc_[ce]id|igshid)$/i;

/** The one thing after `#` that is kept: whole seconds, at most six digits. A token, a route or a place on the page is not this. */
const MOMENT_HASH = /^#t=\d{1,6}s?$/;

const text = (v: unknown, max: number): string => {
  if (typeof v !== "string") return "";
  const one = v.slice(0, max * 8).replace(HIDDEN, " ").replace(/\s+/g, " ").trim();
  if (one.length <= max) return one;
  const cut = one.slice(0, max), at = cut.lastIndexOf(" ");
  return (at > max / 2 ? cut.slice(0, at) : cut).trim();
};

/**
 * An address fit to keep beside a quote: http or https, with no user name or password, without the query fields that can
 * carry a session or say which advert led there, and with no part after `#` unless that part is exactly a moment of a video
 * (`#t=754` or `#t=754s`, pageMoment.ts) and nothing else. Null when nothing usable is left.
 */
export function sourceUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 8192) return null;
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname) return null;
  u.username = ""; u.password = "";
  if (!MOMENT_HASH.test(u.hash)) u.hash = "";
  for (const k of [...u.searchParams.keys()]) if (SECRET_FIELD.test(k) || TRACKING_FIELD.test(k)) u.searchParams.delete(k);
  const out = u.toString();
  return out.length <= SOURCE_LIMITS.url ? out : null;
}

const id = (v: unknown): string | null => (typeof v === "string" && v.length >= 1 && v.length <= SOURCE_LIMITS.id && !CONTROL.test(v) ? v : null);

/** A source as another app sent it, or null when it does not name a place. */
export function parseSource(raw: unknown): SourceRef | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const title = text(r.title, SOURCE_LIMITS.title), quote = text(r.quote, SOURCE_LIMITS.quote);
  const words: SourceWords = { ...(title ? { title } : {}), ...(quote ? { quote } : {}) };
  if (r.kind === "page") {
    const url = sourceUrl(r.url);
    return url ? { kind: "page", url, ...words } : null;
  }
  if (r.kind === "document" || r.kind === "file") {
    const path = typeof r.path === "string" ? r.path.trim() : "";
    if (!path || path.length > SOURCE_LIMITS.path || CONTROL.test(path) || path.split(/[\\/]/).includes("..")) return null;
    if (r.kind === "file") return { kind: "file", path, ...words };
    const page = Number.isSafeInteger(r.page) && (r.page as number) >= 1 && (r.page as number) <= SOURCE_LIMITS.page ? (r.page as number) : undefined;
    return { kind: "document", path, ...(page ? { page } : {}), ...words };
  }
  if (r.kind === "note" || r.kind === "chat") {
    const key = id(r.id);
    return key ? { kind: r.kind, id: key, ...words } : null;
  }
  return null;
}

/** The view that shows a source again: the page or PDF at the passage, the note, or the chat. For `mini.ui.openView`. */
export function sourceView(s: SourceRef): { app: string; view: string; slot: "pane"; params: Record<string, unknown> } {
  const quote = s.quote ? { quote: s.quote } : {};
  switch (s.kind) {
    case "page": return { app: "dev.mini.browser", view: "main", slot: "pane", params: { url: s.url, ...quote } };
    case "document": return { app: "dev.mini.reader", view: "main", slot: "pane", params: { path: s.path, ...(s.page ? { page: s.page } : {}), ...quote } };
    case "file": return { app: "dev.mini.files", view: "main", slot: "pane", params: { path: s.path } };
    case "note": return { app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: s.id } };
    case "chat": return { app: "dev.mini.agent", view: "main", slot: "pane", params: { conversationId: s.id } };
  }
}

const hostOf = (url: string): string => url.replace(/^https?:\/\/(www\.)?/i, "").split(/[/?#]/)[0] ?? "";
const fileOf = (path: string): string => path.split(/[\\/]/).pop() || path;

/** The time a page's address names, in words of its own (", 12:34"), or nothing. */
const timeIn = (url: string, before: string): string => { const m = momentOf(url); return m ? `${before}${momentLabel(m.seconds)}` : ""; };

/** A source in a few words: its title and, for a page, its site and the moment of a video; for a PDF, the page. Never an id. */
export function sourceLabel(s: SourceRef): string {
  switch (s.kind) {
    case "page": return `${s.title ? `${s.title} · ` : ""}${hostOf(s.url)}${timeIn(s.url, ", ")}`;
    case "document": return `${s.title || fileOf(s.path)}${s.page ? `, p. ${s.page}` : ""}`;
    case "file": return s.title || fileOf(s.path);
    case "note": return s.title || "A note";
    case "chat": return s.title || "A chat";
  }
}

/** The button that opens it, in words. */
export function sourceOpenLabel(s: SourceRef): string {
  switch (s.kind) {
    case "page": return `Open ${hostOf(s.url)}${timeIn(s.url, " at ")}`;
    case "document": return s.page ? `Open in Reader · p. ${s.page}` : "Open in Reader";
    case "file": return "Open in Files";
    case "note": return "Open the note";
    case "chat": return "Open the chat";
  }
}

/** The same place, whatever the words: one page (any moment of its video), one PDF (any of its pages), one note, one chat. For listing each source once. */
export function sourceKey(s: SourceRef): string {
  switch (s.kind) {
    case "page": return `page:${(momentOf(s.url)?.url ?? s.url).replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")}`;
    case "document": case "file": return `${s.kind}:${s.path}`;
    default: return `${s.kind}:${s.id}`;
  }
}
