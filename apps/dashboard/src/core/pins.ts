// Pin to Dashboard: a page, some text or a file another app sent here (`share.url`, `share.text`, `share.file`) as a tile. Pure: what is read from the
// sender's data and from the stored tile (never trusted, both ways), what a note's lines are, and which tile already holds it.
//
// A pinned file is only its path in the workspace: what it shows is read from Files each time (core/livePins.ts), never kept.
//
// A pinned tile is a built-in (`page`, `note`, `file`) whose `input` holds what was sent. It is a copy: ticking a line on the tile changes
// the tile, never the note it came from. `from` is the app Mini named as the sender, never one named in the data, and `back` the
// sender's own view params that open the thing again in that app.
import type { Doc, Instance, Size } from "./types";

/** What the tile keeps of a text at most; the rest stays where it came from, and the person is told. */
export const NOTE_MAX = 6_000;
const TITLE_MAX = 160, EXCERPT_MAX = 600, URL_MAX = 4_096, BACK_MAX_BYTES = 4_096;

export interface Back { view: string; params: Record<string, unknown> }
export interface Origin { /** The sending app's id, as Mini told it. */ from?: string; back?: Back; /** When it was pinned, in ms. Absent on a tile from before this was kept. */ at?: number }
export interface NotePin extends Origin { kind: "note"; text: string; title?: string; /** The text was longer than the tile keeps. */ cut?: boolean; /** Only some of the words of the thing it came from: it stays a copy. */ part?: boolean }
export interface PagePin extends Origin { kind: "page"; url: string; title?: string; excerpt?: string }
/** A file of the workspace, by its path as Files names it. */
export interface FilePin extends Origin { kind: "file"; path: string; title?: string }
export type Pin = NotePin | PagePin | FilePin;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const line = (v: unknown, max: number): string | undefined => {
  if (typeof v !== "string") return undefined;
  const t = v.replace(/\s+/g, " ").trim();
  return t ? (t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t) : undefined;
};
const appId = (v: unknown): string | undefined => (typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(v) ? v : undefined);

/** The way back a sender gave: a view of its own and its params, as a plain copy, or nothing. */
export function readBack(v: unknown): Back | undefined {
  if (!isObj(v) || typeof v.view !== "string" || !/^[\w.-]{1,64}$/.test(v.view) || !isObj(v.params)) return undefined;
  try {
    const text = JSON.stringify({ view: v.view, params: v.params });
    return new TextEncoder().encode(text).length <= BACK_MAX_BYTES ? (JSON.parse(text) as Back) : undefined;
  } catch { return undefined; }
}

/** An http(s) address as the browser reads it, or nothing. One with a user name or password in it is not kept on a tile. */
export function webUrl(v: unknown): string | undefined {
  if (typeof v !== "string" || v.length > URL_MAX) return undefined;
  try {
    const u = new URL(v.trim());
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password ? u.href : undefined;
  } catch { return undefined; }
}
export const siteOf = (url: string): string => { try { return new URL(url).host.replace(/^www\./, ""); } catch { return url; } };

const origin = (from: unknown, back: unknown): Origin => {
  const f = appId(from), b = f ? readBack(back) : undefined;
  return { ...(f ? { from: f } : {}), ...(b ? { back: b } : {}) };
};
const taken = (at: unknown): { at?: number } => (typeof at === "number" && Number.isFinite(at) && at > 0 ? { at } : {});

function noteOf(v: Record<string, unknown>, from: unknown): NotePin | null {
  if (typeof v.text !== "string") return null;
  const whole = v.text.replace(/\r\n?/g, "\n").replace(/^\s*\n/, "").trimEnd();
  if (!whole.trim()) return null;
  const text = whole.length > NOTE_MAX ? cutAtLine(whole, NOTE_MAX) : whole;
  const title = line(v.title, TITLE_MAX);
  return { kind: "note", text, ...(title ? { title } : {}), ...(text !== whole || v.cut === true ? { cut: true } : {}), ...(v.part === true ? { part: true } : {}), ...origin(from, v.back) };
}
function pageOf(v: Record<string, unknown>, from: unknown): PagePin | null {
  const url = webUrl(v.url);
  if (!url) return null;
  const title = line(v.title, TITLE_MAX), excerpt = line(v.excerpt, EXCERPT_MAX);
  return { kind: "page", url, ...(title ? { title } : {}), ...(excerpt && excerpt !== title ? { excerpt } : {}), ...origin(from, v.back) };
}
const PATH_MAX = 1_024;
/** A path inside the workspace as Files writes one, or nothing: no way out of it, and nothing that is not a plain name. */
export function filePath(v: unknown): string | undefined {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: a path with control characters is refused
  if (typeof v !== "string" || !v || v.length > PATH_MAX || /[\u0000-\u001f\\]/.test(v)) return undefined;
  const parts = v.split("/");
  return parts.some((p) => p === "" || p === "." || p === "..") ? undefined : v;
}
export const nameOfPath = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
function fileOf(v: Record<string, unknown>, from: unknown): FilePin | null {
  const path = filePath(v.path);
  return path && appId(from) ? { kind: "file", path, ...origin(from, { view: "main", params: { path } }) } : null;
}
/** Files sends an open file's words, or a picture by its path, with the way back to it: on the Dashboard both are the file itself. */
const sentFile = (d: { data: unknown; from?: string }): FilePin | null => {
  const way = d.from === FILES_APP && isObj(d.data) ? readBack(d.data.back) : undefined;
  return way ? fileOf({ path: way.params.path }, d.from) : null;
};
/** The end of the last whole line within `max`, so a list is never cut through a row. */
export function cutAtLine(text: string, max: number): string {
  const at = text.lastIndexOf("\n", max);
  return text.slice(0, at > max / 2 ? at : max).trimEnd();
}

/** What another app sent, as something to pin; null when there is nothing here the Dashboard can keep. */
export function pinFromIntent(d: { intent: string; data: unknown; from?: string }): Pin | null {
  if (!isObj(d.data)) return null;
  if (d.intent === "share.text") return sentFile(d) ?? noteOf(d.data, d.from);
  if (d.intent === "share.file") return sentFile(d);
  if (d.intent === "share.url") return pageOf(d.data, d.from);
  return null;
}

/** The built-ins that hold a pin. They come from other apps, so the widget lists never offer them. */
export const isPin = (ref: Instance["ref"]): boolean => ref.t === "builtin" && (ref.id === "note" || ref.id === "page" || ref.id === "file");

/** The pin a stored tile holds, read again from scratch, or null for another tile or a broken one. */
export function pinOf(inst: Pick<Instance, "ref" | "input">): Pin | null {
  if (!isPin(inst.ref) || !inst.input) return null;
  const id = (inst.ref as { id: string }).id, pin = (id === "note" ? noteOf : id === "file" ? fileOf : pageOf)(inst.input, inst.input.from);
  return pin && { ...pin, ...taken(inst.input.at) };
}

/** A tile for a pin: its size follows how much there is to read. */
export function pinTile(p: Pin): Omit<Instance, "id"> {
  const { kind, ...input } = p;
  return { ref: { t: "builtin", id: kind }, size: pinSize(p), input: { ...input } };
}
function pinSize(p: Pin): Size {
  if (p.kind !== "note") return p.kind === "file" ? "l" : "m";
  const rows = noteLines(noteBody(p)).flatMap((b) => b.text.split("\n")).reduce((n, t) => n + (t.trim() ? Math.ceil(t.length / 48) : 0), 0);
  return rows > 3 ? "l" : "m";
}

/** What the tile is called: the title it came with, else the page's site or the note's first words. */
export function pinTitle(p: Pin): string {
  if (p.title) return p.title;
  if (p.kind === "page") return siteOf(p.url);
  if (p.kind === "file") return nameOfPath(p.path);
  const first = noteLines(p.text).find((b) => b.text)?.text ?? "";
  return line(plain(first), 60) ?? "Note";
}
/** The note under its title: a first line that only repeats the title is left out. */
export function noteBody(p: NotePin): string {
  if (!p.title) return p.text;
  const nl = p.text.indexOf("\n"), first = nl < 0 ? p.text : p.text.slice(0, nl);
  if (plain(first.replace(/^#{1,6}\s+/, "")) !== plain(p.title)) return p.text;
  const rest = nl < 0 ? "" : p.text.slice(nl + 1).replace(/^\s*\n/, "");
  return rest.trim() ? rest : p.text;
}
const plain = (s: string): string => s.replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------- what a pin is about
export const BOARD_APP = "dev.mini.teamboard", SCHEDULE_APP = "dev.mini.schedule", NOTES_APP = "dev.mini.notes", AGENT_APP = "dev.mini.agent", FILES_APP = "dev.mini.files";
export const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const idOf = (v: unknown): string | undefined => (typeof v === "string" && v !== "" && v.length <= 200 ? v : undefined);
export type LiveRef = { k: "task"; id: string } | { k: "event"; id: string; day: string } | { k: "note"; id: string } | { k: "chat"; id: string } | { k: "file"; id: string };
/** The thing a pin is about, by the way back its own app gave; null for a plain copy (a page, a selection, words from any other app). */
export function liveRef(pin: Pin | null): LiveRef | null {
  if (pin?.kind === "file") return { k: "file", id: pin.path };
  return pin?.kind === "note" && !pin.part && pin.back ? aboutRef(pin.from, pin.back) : null;
}
/** What an app's own view params are about, where the Dashboard can ask that app about it. */
export function aboutRef(app: string | undefined, way: Back): LiveRef | null {
  const p = way.params;
  switch (app) {
    case BOARD_APP: { const t = idOf(p.task); return t ? { k: "task", id: t } : null; }
    case SCHEDULE_APP: { const e = idOf(p.eventId); return e && isDay(p.day) ? { k: "event", id: e, day: p.day } : null; }
    case NOTES_APP: { const n = idOf(p.noteId); return n ? { k: "note", id: n } : null; }
    case AGENT_APP: { const c = idOf(p.conversationId); return c ? { k: "chat", id: c } : null; }
    default: return null;
  }
}

/** The tile that already holds this: the same page, the same task, event or note, or the same words from the same app. Ticks do not make it another note. */
export function samePin(doc: Pick<Doc, "items">, p: Pin): Instance | undefined {
  const words = (t: string) => t.replace(/\[[xX]\]/g, "[ ]");
  const about = (q: Pin) => { const r = liveRef(q); return r && r.k !== "chat" ? `${r.k} ${r.id}` : ""; }, mine = about(p);
  return doc.items.find((i) => {
    const q = pinOf(i);
    if (!q || q.kind !== p.kind) return false;
    if (mine && about(q) === mine) return true;
    if (p.kind === "file") return false; // told by its path, above
    return p.kind === "page" ? (q as PagePin).url === p.url : words((q as NotePin).text) === words(p.text) && q.from === p.from;
  });
}

// ---------------------------------------------------------------- a note's lines
/** A list row, or a run of ordinary Markdown between lists. `at`: the number of its (first) line in the text that was read. */
export type NoteLine =
  | { t: "check"; at: number; depth: number; done: boolean; text: string }
  | { t: "item"; at: number; depth: number; mark: string; text: string }
  | { t: "md"; at: number; text: string };

const CHECK = /^(\s*)(?:[-*+]|\d{1,3}[.)])\s+\[([ xX])\]\s+(.*)$/;
const ITEM = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(.*)$/;
const depthOf = (space: string): number => Math.min(3, Math.floor(space.replace(/\t/g, "  ").length / 2));

/** A note as rows to draw: list rows keep their depth and their box, everything else stays Markdown. */
export function noteLines(text: string): NoteLine[] {
  const out: NoteLine[] = [];
  let fence = false;
  text.split("\n").forEach((raw, at) => {
    const code = fence || raw.trimStart().startsWith("```");
    if (raw.trimStart().startsWith("```")) fence = !fence;
    const c = code ? null : CHECK.exec(raw), i = code || c ? null : ITEM.exec(raw);
    if (c) { out.push({ t: "check", at, depth: depthOf(c[1]), done: c[2] !== " ", text: c[3].trim() }); return; }
    if (i) { out.push({ t: "item", at, depth: depthOf(i[1]), mark: /\d/.test(i[2]) ? i[2] : "•", text: i[3].trim() }); return; }
    const last = out[out.length - 1];
    if (last?.t === "md") last.text += `\n${raw}`;
    else if (raw.trim()) out.push({ t: "md", at, text: raw });
  });
  return out;
}

/** The text with the box of the `nth` check row (counted from 0) set; the same text when there is no such row. */
export function setCheck(text: string, nth: number, done: boolean): string {
  const checks = noteLines(text).filter((l) => l.t === "check");
  const row = checks[nth];
  if (!row) return text;
  const lines = text.split("\n");
  lines[row.at] = lines[row.at].replace(/\[[ xX]\]/, done ? "[x]" : "[ ]");
  return lines.join("\n");
}
/** "2 of 5 done", or nothing for a note without boxes. */
export function progressOf(text: string): { done: number; all: number } | undefined {
  const checks = noteLines(text).filter((l) => l.t === "check");
  return checks.length ? { done: checks.filter((l) => l.t === "check" && l.done).length, all: checks.length } : undefined;
}

/** Tells a hand-off from the same one given again (a pane keeps its params, and hands them to its page each time it starts). */
export function arrivalMark(d: { intent: string; data: unknown; from?: string }, pane: string): string {
  const s = JSON.stringify([pane, d.intent, d.from ?? "", d.data ?? null]);
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
