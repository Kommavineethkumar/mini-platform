// The lines that hold exactly what was typed, in the workspace's files and in notes: "terrace" in quotes, "lines with terrace",
// "in files terrace", "TODO in src/". Read-only: Files names the files that have the words (`files.search.v1`), each is read
// through Files too (`files.read.v1`), so what Files hides or never opens (dot names, keys, credentials) is not looked in either,
// and Notes answers with its notes' own words. No UI here; frame/palette/useLines.ts asks and frame/palette/lines.ts draws.
//
// Files answers for a whole folder at once and cannot be stopped half-way, so each folder at the top is asked for by itself:
// lines come as their folder is done, and nothing more is asked once the person types on (`live`) or the time is up.
import * as MINI from "@mini/types/appIds";
import type { ActionInfo, Context, InvokeRequest, InvokeResponse } from "@mini/types";
import type { CrossHit } from "./crossSearch";

/** What was asked for. */
export interface LinesAsk {
  /** The words, exactly as they stand in a line (in any case). */
  phrase: string;
  /** The folder to look in, as typed; empty for all of the workspace. */
  folder: string;
  files: boolean;
  notes: boolean;
  /** The words were in quotes, so everything else that is found must have them too. */
  quoted: boolean;
  /** Nothing but lines can be meant. Otherwise ("this in that/") a folder that is not there says nothing. */
  sure: boolean;
}

const MIN = 2, MAX = 200;
const OPEN = "[\"“”„«]", CLOSE = "[\"“”»]", INSIDE = "[^\"“”„«»\\n]";
/** In quotes. The closing one may still be on its way, and so may where to look. */
const QUOTED = new RegExp(`^\\s*${OPEN}(${INSIDE}+)(?:${CLOSE}(?:\\s+(?:i|in(?:\\s+(\\S[^\\n]*?)?)?))?)?\\s*$`, "u");
const LEAD = /^\s*(?:lines\s+(?:with|containing|that\s+(?:have|say))|text(?=\s.*\sin\s+\S*\/))\s+(\S[^\n]*?)\s*$/iu;
const IN_FOLDER = /^(\S[^\n]*?)\s+in\s+(\S*\/\S*)$/iu;
const bare = (s: string): string => new RegExp(`^${OPEN}(${INSIDE}+)${CLOSE}$`, "u").exec(s.trim())?.[1]?.trim() ?? s.trim();

/** A folder inside the workspace as typed, without its slashes at the ends; null for what cannot be one (a way out, a hidden folder, a date, an address). */
function folderOf(typed: string): string | null {
  const names = typed.replace(/^\.?\//, "").replace(/\/+$/, "").split("/");
  if (names.some((n) => !n.trim() || n.startsWith(".")) || /[:\\\p{Cc}]/u.test(typed) || !/\p{L}/u.test(typed)) return null;
  return names.join("/");
}

/** What was typed, as lines to look for; null for an ordinary search. `place`: the one place that is looked in ("in files", typedPlace.ts). */
export function readLines(typed: string, place?: string): LinesAsk | null {
  if (place && place !== "files" && place !== "notes") return null;
  const make = (words: string, folder: string, o: Pick<LinesAsk, "quoted" | "sure"> & Partial<Pick<LinesAsk, "files" | "notes">>): LinesAsk | null => {
    const phrase = words.trim();
    if (phrase.length < MIN || phrase.length > MAX) return null;
    return { phrase, folder, files: place !== "notes", notes: place !== "files" && !folder, ...o };
  };
  const quoted = QUOTED.exec(typed);
  if (quoted) {
    const where = quoted[2]?.trim() ?? "", low = where.toLowerCase();
    if (!place && (low === "files" || low === "notes")) return make(quoted[1] ?? "", "", { quoted: true, sure: true, files: low === "files", notes: low === "notes" });
    const folder = where && place !== "notes" ? folderOf(where) : "";
    return folder === null ? null : make(quoted[1] ?? "", folder, { quoted: true, sure: true });
  }
  if (place === "notes") return null;
  const lead = LEAD.exec(typed)?.[1], words = lead ?? typed.trim(), at = IN_FOLDER.exec(words), folder = at ? folderOf(at[2] ?? "") : null;
  if (at && folder) return make(bare(at[1] ?? ""), folder, { quoted: false, sure: !!lead || !!place });
  return lead || place === "files" ? make(bare(words), "", { quoted: false, sure: true }) : null;
}

/** Does this found thing have the phrase, in what its app gave of it? */
export function holdsPhrase(h: Pick<CrossHit, "title" | "sub" | "hay" | "url">, phrase: string): boolean {
  const p = plain(phrase);
  return [h.title, h.sub, h.hay, h.url].some((t) => !!t && plain(t).includes(p));
}
const plain = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------- lines of a text

/** One matching line: `text` is as much of it as a row shows, `marks` where the phrase stands in that, `whole` the line itself. */
export interface FoundLine { n: number; text: string; marks: [start: number, end: number][]; whole: string }
export interface LineGroup { of: "file" | "note"; ref: string; name: string; lines: FoundLine[]; /** It has more than are listed. */ more: boolean }

/** A row's text begins this far before the match, when the match would else be out of sight. */
const SIGHT = 44, BEFORE = 18, SHOWN = 220, WHOLE = 4000;

/** `at`, or the place before it when it stands inside one letter that takes two (a picture letter). */
const between = (s: string, at: number): number => (/[\uD800-\uDBFF]/.test(s.charAt(at - 1)) && /[\uDC00-\uDFFF]/.test(s.charAt(at)) ? at - 1 : at);

/** `line` as a row shows it, its match in sight. */
export function shownLine(line: string, matches: readonly [number, number][]): Pick<FoundLine, "text" | "marks"> {
  const indent = line.length - line.trimStart().length, first = matches[0] ?? [indent, indent];
  const from = Math.max(indent, first[1] - indent > SIGHT ? between(line, first[0] - BEFORE) : indent), lead = from > indent ? "…" : "";
  const end = between(line, Math.min(line.trimEnd().length, from + SHOWN));
  return {
    text: `${lead}${line.slice(from, end)}${end < line.trimEnd().length ? "…" : ""}`,
    marks: matches.filter(([s, e]) => s >= from && e <= end).map(([s, e]) => [s - from + lead.length, e - from + lead.length]),
  };
}

/** The lines of `text` that hold `phrase`, `max` at most. */
export function linesIn(text: string, phrase: string, max: number): { lines: FoundLine[]; more: boolean } {
  const re = new RegExp(phrase.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"), "giu"), lines: FoundLine[] = [];
  if (text.includes("\0")) return { lines, more: false };
  const all = text.split(/\r\n?|\n/);
  for (const [i, line] of all.entries()) {
    const at = [...line.matchAll(re)].map((m): [number, number] => [m.index, m.index + m[0].length]);
    if (!at.length) continue;
    if (lines.length >= max) return { lines, more: true };
    lines.push({ n: i + 1, whole: line.trim().slice(0, WHOLE), ...shownLine(line, at) });
  }
  return { lines, more: false };
}

// ---------------------------------------------------------------- looking

const LIST = "files.list.v1", SEARCH = "files.search.v1", READ = "files.read.v1", NOTES = "notes.search.v1";
export const LINES_FILES_APP = MINI.files;
/** Never worth looking in: what tools make or fetch. The Editor leaves the same folders out of its file list. Named by hand, one is looked in. */
const MADE: ReadonlySet<string> = new Set(["node_modules", "target", "dist", "build", "__pycache__"]);
/** How long one search may take in all. */
export const LINES_MS = 8000;
/** Files looks for words in files up to this size. */
const FILE_MAX = 100_000;
const FOLDERS_AT_ONCE = 2, READS_AT_ONCE = 6, NOTES_ASKED = 50;

/** How much is listed: at first, and once more is asked for. */
export interface Limits { perFile: number; all: number }
export const FIRST: Limits = { perFile: 5, all: 40 }, MORE: Limits = { perFile: 50, all: 200 };

/** What was not looked through, for the one line that says so. */
export interface LeftOut {
  /** The time was up before these folders were done. */
  late: string[];
  /** These could not be read. */
  failed: string[];
  /** Files passed over some files in these: too big, not text, or too many. */
  some: string[];
  /** The typed folder is not there. */
  missing?: string;
  /** This workspace has no folder on this computer, so there are no files. */
  noFolder?: true;
}
export interface LinesFound { workspace: string; groups: LineGroup[]; /** More lines than are listed. */ more: boolean; done: boolean; left: LeftOut }

export interface LinesDeps {
  actions: readonly ActionInfo[];
  invoke: (r: InvokeRequest) => Promise<InvokeResponse>;
  context?: Context;
  limits: Limits;
  /** False once the person has typed on: nothing more is asked. */
  live: () => boolean;
  onFound: (f: LinesFound) => void;
  ms?: number;
}

type Row = Record<string, unknown>;
const obj = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object") : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const leaf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The file's own text from its preview, or null for one that has none. A table comes as cells, one line for each row. */
export function textOf(out: unknown): string | null {
  const o = obj(out), p = obj(o.preview);
  if (o.private === true || p.private === true) return null;
  if (p.kind === "csv") return Array.isArray(p.rows) ? p.rows.map((r) => (Array.isArray(r) ? r.map(str).join(" | ").replace(/[\r\n]+/g, " ") : "")).join("\n") : null;
  // JSON and web pages come reworked in `content`; the file's own lines are in `source`.
  return typeof p.source === "string" ? p.source : typeof p.content === "string" ? p.content : null;
}

const canAsk = (actions: readonly ActionInfo[], id: string, appId?: string): ActionInfo | undefined => actions.find((a) => a.id === id && a.sideEffect === "none" && (!appId || a.appId === appId));
/** Is there anything to look in for `ask` here? */
export const canLook = (ask: LinesAsk, actions: readonly ActionInfo[]): boolean =>
  (ask.files && [LIST, SEARCH, READ].every((id) => canAsk(actions, id, LINES_FILES_APP))) || (ask.notes && !!canAsk(actions, NOTES));

/** The host's word for a workspace that has no folder, however deep the app that asked passed it on. */
const saysNoFolder = (e: unknown): boolean => { try { return (JSON.stringify([obj(e).detail, obj(e).error]) ?? "").includes('"no_workspace_folder"'); } catch { return false; } };

/** Looks, telling what is found as it comes. Never rejects. */
export async function findLines(ask: LinesAsk, d: LinesDeps): Promise<void> {
  const until = Date.now() + (d.ms ?? LINES_MS), left: LeftOut = { late: [], failed: [], some: [] };
  const files = new Map<string, LineGroup>();
  let notes: LineGroup[] = [], done = false, timeUp = false;
  const late = () => timeUp || Date.now() >= until, on = () => d.live() && !late();
  const all = () => [...[...files.values()].sort((a, b) => byName.compare(a.ref, b.ref)), ...notes];
  const count = () => [...files.values(), ...notes].reduce((n, g) => n + g.lines.length, 0);
  const tell = () => { if (d.live()) d.onFound({ workspace: d.context?.workspace ?? "", ...listed(all(), d.limits), done, left }); };
  /** An answer, or null when it failed or the time ran out first. */
  const call = async (id: string, input: Row, appId?: string): Promise<unknown> => {
    if (!on() || !canAsk(d.actions, id, appId)) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const over = new Promise<null>((ok) => { timer = setTimeout(() => { timeUp = true; ok(null); }, Math.max(0, until - Date.now())); });
      const r = await Promise.race([d.invoke({ action: id, input, ...(d.context ? { context: d.context } : {}) }), over]);
      if (r?.status === "ok") return r.output ?? null;
      if (saysNoFolder(r)) left.noFolder = true;
      return null;
    } catch (e) { if (saysNoFolder(e)) left.noFolder = true; return null; } finally { clearTimeout(timer); }
  };
  /** Enough is listed: the rest waits for "Show more". */
  const full = () => count() > d.limits.all;
  const read = async (paths: readonly string[]): Promise<void> => {
    for (let i = 0; i < paths.length && on() && !full(); i += READS_AT_ONCE) {
      const some = await Promise.all(paths.slice(i, i + READS_AT_ONCE).map(async (path) => ({ path, out: await call(READ, { path, maxBytes: FILE_MAX, trackRecent: false }, LINES_FILES_APP) })));
      let any = false;
      for (const { path, out } of some) {
        const text = textOf(out), got = text === null ? null : linesIn(text, ask.phrase, d.limits.perFile);
        if (got?.lines.length) { files.set(path, { of: "file", ref: path, name: leaf(path), ...got }); any = true; }
      }
      if (any) tell();
    }
  };
  const inFolder = async (path: string): Promise<void> => {
    if (full()) return;
    const out = await call(SEARCH, { query: ask.phrase, path, maxDepth: 8, byteBudget: 5_000_000 }, LINES_FILES_APP);
    if (!d.live()) return;
    if (!out) { (late() ? left.late : left.failed).push(path); return; }
    const inside = (p: string) => p.slice(path.length + 1).split("/");
    await read(rows(obj(out).results).filter((r) => r.kind === "file" && r.private !== true).map((r) => str(r.path)).filter((p) => p && !inside(p).some((n) => MADE.has(n) || n.startsWith("."))).sort(byName.compare));
    if (late()) left.late.push(path);
    else if (obj(out).truncated === true) left.some.push(path);
  };
  /** What Files lists of a folder and lets be opened. */
  const list = async (path: string): Promise<Row[] | null> => {
    const out = await call(LIST, path ? { path } : {}, LINES_FILES_APP);
    return out ? rows(obj(out).entries).filter((e) => e.hidden !== true && e.blocked !== true && e.private !== true && str(e.name) && !str(e.name).startsWith(".")) : null;
  };
  const inFiles = async (): Promise<void> => {
    let at = "", here = await list("");
    // The typed folder is walked to by name from the top, so one that Files hides cannot be reached by typing it.
    for (const name of ask.folder ? ask.folder.split("/") : []) {
      const dirs = (here ?? []).filter((e) => e.kind === "dir"), low = name.toLowerCase();
      const next = dirs.find((e) => e.name === name) ?? dirs.find((e) => str(e.name).toLowerCase() === low);
      if (!here || !next) { if (here) left.missing = ask.folder; break; }
      at = str(next.path);
      here = await list(at);
    }
    if (left.missing || left.noFolder || !d.live()) return;
    if (!here) { (late() ? left.late : left.failed).push(at || "your files"); return; }
    const files = here.filter((e) => e.kind === "file"), small = files.filter((e) => typeof e.size !== "number" || e.size <= FILE_MAX);
    if (small.length < files.length) left.some.push(at);
    const todo = here.filter((e) => e.kind === "dir" && !MADE.has(str(e.name))).map((e) => str(e.path)).sort(byName.compare);
    await read(small.map((e) => str(e.path)).sort(byName.compare));
    const next = async (): Promise<void> => { for (let p = todo.shift(); p !== undefined && d.live(); p = todo.shift()) { if (late()) left.late.push(p); else await inFolder(p); } };
    await Promise.all(Array.from({ length: FOLDERS_AT_ONCE }, next));
  };
  const inNotes = async (): Promise<void> => {
    if (!canAsk(d.actions, NOTES)) return;
    const out = await call(NOTES, { query: ask.phrase, limit: NOTES_ASKED });
    if (!out) { (late() ? left.late : left.failed).push("Notes"); return; }
    notes = rows(obj(out).notes).filter((n) => str(n.id) && n.private !== true).flatMap((n): LineGroup[] => {
      const got = linesIn(str(n.text), ask.phrase, d.limits.perFile);
      const title = str(n.title).trim() || str(n.text).split("\n").find((l) => l.trim())?.trim() || "Untitled note";
      return got.lines.length ? [{ of: "note", ref: str(n.id), name: title.replace(/^#{1,6}\s+/, "").slice(0, 80), ...got }] : [];
    });
    if (notes.length) tell();
  };
  const canFiles = ask.files && [LIST, SEARCH, READ].every((id) => canAsk(d.actions, id, LINES_FILES_APP));
  await Promise.all([canFiles ? inFiles() : undefined, ask.notes ? inNotes() : undefined]);
  done = true;
  tell();
}

/** Room kept for lines of notes, which would else stand behind a folder full of files. */
const NOTES_ROOM = 10;
/** The groups within the limits. */
export function listed(groups: readonly LineGroup[], limits: Limits): { groups: LineGroup[]; more: boolean } {
  const inNotes = groups.reduce((n, g) => n + (g.of === "note" ? g.lines.length : 0), 0);
  let room = limits.all, more = false;
  const out: LineGroup[] = [];
  for (const g of groups) {
    const lines = g.lines.slice(0, Math.max(0, Math.min(limits.perFile, room - (g.of === "file" ? Math.min(NOTES_ROOM, inNotes) : 0))));
    if (g.more || lines.length < g.lines.length) more = true;
    room -= lines.length;
    if (lines.length) out.push({ ...g, lines });
  }
  return { groups: out, more };
}

// ---------------------------------------------------------------- what is said

const few = (names: readonly string[]): string => names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] ?? "";
const sorted = (l: readonly string[]): string[] => [...new Set(l)].sort(byName.compare);

/** One plain line on what was not looked through; null when all of it was. */
export function leftOutWords(f: Pick<LinesFound, "left" | "done">, ms = LINES_MS): string | null {
  if (!f.done) return null;
  const { late, failed, some } = f.left;
  if (late.length) return `Mini stopped looking after ${Math.round(ms / 1000)} seconds. Not all looked through: ${few(sorted(late))}.`;
  if (failed.length) return `Mini couldn't look through ${few(sorted(failed))}.`;
  if (!some.length) return null;
  const named = sorted(some.filter(Boolean));
  return `Not everything${named.length ? ` in ${few(named)}` : ""} was looked through: big files and files that are not text are left out.`;
}
