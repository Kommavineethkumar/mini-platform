// A project's Contents page (labs.projects; docs/design/projects.md, "Contents"), the pure part: its things as lines in chapters, the
// one plain fact at the end of a line, what is asked to know it, and the list as text. It draws only on what the shell has already and
// on what the apps answered a read-only ask (state/projectFacts.ts); never on what a thing says inside.
import * as MINI from "@mini/types/appIds";
import { dateWords } from "./dateWords";
import { dayWords } from "./crossSources";
import { EDITOR_APP, FILES_APP, heldBy, itemKey, maskedTitle, OPEN_PREFIX, pageUrl, READER_APP, type Held, type Project } from "./projects";
import { pathOf } from "./projectSearch";
import { domainOf, prettySite, type SbEntry } from "./sidebarModel";

const CHAPTERS = [
  ["documents", "Documents"], ["notes", "Notes"], ["boards", "Boards and drawings"], ["pages", "Pages"], ["chats", "Chats"],
  ["tasks", "Tasks"], ["apps", "Apps made here"], ["other", "Other"],
] as const;
export type ChapterId = (typeof CHAPTERS)[number][0];
const BY_APP: Readonly<Record<string, ChapterId>> = {
  [FILES_APP]: "documents", [EDITOR_APP]: "documents", [READER_APP]: "documents", [MINI.notes]: "notes", [MINI.canvas]: "boards",
  [MINI.creative]: "boards", [MINI.browser]: "pages", [MINI.agent]: "chats", [MINI.teamboard]: "tasks", [MINI.builder]: "apps",
};
const chapterOf = (i: Held["item"]): ChapterId => (i.kind === "tab" ? "pages" : i.kind === "chat" ? "chats" : i.kind === "task" ? "tasks" : BY_APP[i.appId] ?? "other");

/** One thing of the project, as it may be shown now. */
export interface Line extends Held { key: string; title: string; /** A page's site; "" while names are not shown. */ site: string; host: string; open: boolean }
export interface Chapter { id: ChapterId; title: string; lines: Line[] }

/** Open now, not only listed: a sidebar also lists closed notes, pinned PDFs and old chats. */
const isOpen = (e: SbEntry): boolean => e.kind === "tab" || e.kind === "session" || !!e.selected || e.id.startsWith(OPEN_PREFIX);

/** The project's things in its own order. `names` is false while someone else may be looking: then a thing says what the sidebar says of it. */
export function linesOf(p: Pick<Project, "items">, entries: readonly SbEntry[], names: boolean): Line[] {
  return heldBy(p, entries).map((h) => {
    const { item, live } = h;
    const url = names && item.kind === "tab" && !live?.redacted ? live?.url ?? item.url : undefined;
    const host = domainOf(url);
    return { ...h, key: itemKey(item), title: live?.title.trim() || (names ? item.title : maskedTitle(item)), host, site: prettySite(host), open: !!live && isOpen(live) };
  });
}

/** The lines by chapter, only chapters with something in them. `latest`: what was put in last comes first. */
export function chaptersOf(lines: readonly Line[], latest = false): Chapter[] {
  const list = latest ? [...lines].reverse().sort((a, b) => b.item.addedAt - a.item.addedAt) : lines;
  return CHAPTERS.flatMap(([id, title]) => {
    const here = list.filter((l) => chapterOf(l.item) === id);
    return here.length ? [{ id, title, lines: here }] : [];
  });
}

/** Things in a project before a filter is worth its place. */
export const FILTER_FROM = 12;
/** The lines that have every word typed, in what is shown of them or a page's address. */
export function narrow(lines: readonly Line[], q: string): readonly Line[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? lines.filter((l) => { const hay = `${l.title} ${l.site} ${l.host}`.toLowerCase(); return words.every((w) => hay.includes(w)); }) : lines;
}

// ---------------------------------------------------------------- facts

/** What the apps answered, by path or id. Empty until they do, and for good when they don't. */
export interface Facts { pages: ReadonlyMap<string, { page: number; pages: number }>; changed: ReadonlyMap<string, number>; tasks: ReadonlyMap<string, string> }
export const noFacts: Facts = { pages: new Map(), changed: new Map(), tasks: new Map() };

/** What to ask: the Reader for its pages, Files for these folders, the board for its tasks. */
export interface Wanted { reader: boolean; folders: string[]; tasks: boolean }
/** Folders asked of Files at most, those with most of the project's files first. */
export const MAX_FOLDERS = 8;
const isPdf = (path: string) => /\.pdf$/i.test(path);
const isFolder = (l: Pick<Line, "item">) => l.item.appId === FILES_APP && l.item.id.endsWith("/");
export function wantedFor(lines: readonly Line[]): Wanted {
  const n = new Map<string, number>();
  let reader = false, tasks = false;
  for (const l of lines) {
    if (l.item.kind === "task" && l.item.appId === MINI.teamboard) tasks = true;
    const path = isFolder(l) ? "" : pathOf(l.item);
    if (!path) continue;
    if (isPdf(path)) reader = true;
    const folder = path.slice(0, Math.max(0, path.lastIndexOf("/")));
    n.set(folder, (n.get(folder) ?? 0) + 1);
  }
  return { reader, tasks, folders: [...n].sort((a, b) => b[1] - a[1]).slice(0, MAX_FOLDERS).map(([f]) => f) };
}

type Row = Record<string, unknown>;
const rows = (out: unknown, key: string): Row[] => {
  const list = (out as Row | null | undefined)?.[key];
  return Array.isArray(list) ? list.filter((x): x is Row => !!x && typeof x === "object") : [];
};
const text = (v: unknown): string => (typeof v === "string" ? v.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, 40) : "");
const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 1;
/** `reader.library.list.v1`: the page of each PDF the Reader remembers. */
export const pagesFrom = (out: unknown): Facts["pages"] => new Map(rows(out, "documents").flatMap((d) => (typeof d.path === "string" && count(d.page) && count(d.pages) ? [[d.path, { page: Math.min(d.page, d.pages), pages: d.pages }] as const] : [])));
/** `files.list.v1`: when each file of a folder last changed. */
export const changedFrom = (out: unknown): Facts["changed"] => new Map(rows(out, "entries").flatMap((f) => (typeof f.path === "string" && f.kind !== "dir" && typeof f.mtime === "number" && f.mtime > 0 ? [[f.path, f.mtime] as const] : [])));
/** `teamboard.tasks.list.v1`: the column each task is in. */
export const tasksFrom = (out: unknown): Facts["tasks"] => new Map(rows(out, "tasks").flatMap((t) => (typeof t.id === "string" && text(t.column) ? [[t.id, text(t.column)] as const] : [])));

const DAY = 86_400_000, SAME_YEAR = 300 * DAY;
const dayMonth = dateWords({ day: "numeric", month: "short" }), dayYear = dateWords({ day: "numeric", month: "short", year: "numeric" });
export function changedWords(at: number, now: number): string {
  const near = dayWords(at, now);
  return `changed ${at <= now && (near === "Today" || near === "Yesterday") ? near.toLowerCase() : (Math.abs(now - at) < SAME_YEAR ? dayMonth : dayYear)(at)}`;
}

/** The one plain fact at the end of a line, "" when there is none, and how far a PDF was read (0 to 1). */
export function factOf(l: Line, f: Facts, now: number): { words: string; read?: number } {
  const path = pathOf(l.item), at = path ? f.pages.get(path) : undefined, read = at ? { read: at.page / at.pages } : {};
  if (l.open) return { words: "open", ...read };
  if (at) return { words: at.page >= at.pages ? "read" : `page ${at.page} of ${at.pages}`, ...read };
  if (isFolder(l)) return { words: "folder" };
  const changed = path ? f.changed.get(path) : undefined;
  if (changed) return { words: changedWords(changed, now) };
  return { words: l.item.kind === "task" ? f.tasks.get(l.item.id) ?? "" : l.site };
}

// ---------------------------------------------------------------- the list as text

const plain = (s: string) => s.replace(/\s+/g, " ").trim().replace(/[\\`*_[\]<>#|]/g, "\\$&");
/** The page as Markdown: names, and addresses for pages. What the sidebar hides, or an app marks private, is left out. */
export function listWords(p: Pick<Project, "name" | "about">, chapters: readonly Chapter[]): string {
  const line = (l: Line) => {
    const url = l.item.kind === "tab" ? pageUrl(l.live?.url) ?? l.item.url : undefined;
    return url ? `- [${plain(l.title)}](${url.replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"))})` : `- ${plain(l.title)}`;
  };
  const parts = chapters.flatMap((c) => { const seen = c.lines.filter((l) => !l.live?.redacted && !l.live?.private); return seen.length ? [`## ${c.title}\n\n${seen.map(line).join("\n")}`] : []; });
  return `${[`# ${plain(p.name)}`, ...(p.about ? [p.about.trim()] : []), ...parts].join("\n\n")}\n`;
}
