// The sources of a run: which pages, PDFs and notes its answer rests on, and how the run met each one. A page lists dozens of
// links, and a search a page of results, so an address on its own says nothing about whether anybody opened it. Each source is
// recorded with how it was met (`SourceHow`); the answer shows what was read, and the rest waits behind "+N more".
//
// A web page is its address. Anything else (a PDF, a note, a chat) is the `SourceRef` Mini's apps share, so its chip opens it
// again at the page (docs/design/sources.md). Everything here is pure; nothing opens or reads anything.
import { parseSource, placedSource, sourceKey, sourceLabel, sourceUrl, type SourceRef } from "@mini/sdk";
import type { ContextAttachment, Run, Source, SourceHow, Step, TableSource } from "./types";
import { outcomeUnknown } from "./unresolved";

/** Most sources one result may add: a page's first links, a search's first hits. */
const MAX_PER_RESULT = 12;
const RANK: Record<SourceHow, number> = { linked: 0, found: 1, opened: 2, read: 3 };
const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const words = (v: unknown): boolean => typeof v === "string" && !!v.trim();
const isWeb = (url: unknown): url is string => typeof url === "string" && /^https?:\/\//i.test(url);
const titleOf = (v: unknown): { title?: string } => (words(v) ? { title: (v as string).trim().slice(0, 120) } : {});

/** The same source, for listing it once: a page by its exact address, a PDF whatever its page, a note or a chat by its id, a table by what was asked of it. */
export const sourceId = (s: Source): string => (s.ref ? sourceKey(s.ref) : s.table ? `table:${JSON.stringify([s.table.path, s.table.sheet, s.table.ask])}` : (s.url ?? ""));

/** Two records of one source: the closer look wins; a page number, a quote and a title are kept from whichever has them. */
function merged(a: Source, b: Source): Source {
  // A record with no `how` comes from an older run: it is never lowered to "only linked".
  const up = b.how && a.how && RANK[b.how] > RANK[a.how];
  const top = up ? b : a, other = up ? a : b;
  const title = top.title ?? other.title;
  let ref = top.ref;
  const from = other.ref;
  // Of one PDF's pages, the one a passage was quoted from is the one to go back to; else the first one known.
  if (ref?.kind === "document" && from?.kind === "document" && from.page && (!ref.page || (from.quote && !ref.quote))) {
    ref = { ...ref, page: from.page, ...(from.quote ? { quote: from.quote } : {}) };
  }
  return { ...top, ...(title ? { title } : {}), ...(ref ? { ref } : {}), ...(a.attached || b.attached ? { attached: true as const } : {}) };
}

/** Add what a step met to the run's list, each source once. A page first seen as a link and then read becomes read. */
export function addSources(into: Source[], add: readonly Source[]): void {
  for (const s of add) {
    const id = sourceId(s);
    if (!id) continue;
    const at = into.findIndex((x) => sourceId(x) === id);
    const had = into[at];
    if (had) into[at] = merged(had, s);
    else into.push(s);
  }
}

const READER = /^reader\.(text|search|selection|cite|outline)\.v\d+$/;
const pageNo = (v: unknown): number | undefined => (Number.isSafeInteger(v) && (v as number) >= 1 ? (v as number) : undefined);

/** The PDF a Reader action answered from, with the page it points at when it points at one. */
function documentSource(kind: string, output: unknown, input: unknown): Source[] {
  const o = rec(output);
  if (!o) return [];
  const asked = rec(input);
  const rows = (v: unknown) => (Array.isArray(v) ? v.map(rec).filter((r): r is Record<string, unknown> => !!r) : []);
  let page: number | undefined;
  let quote: unknown;
  let how: SourceHow = "read";
  if (kind === "text") {
    const pages = rows(o.pages).filter((p) => words(p.text));
    if (!pages.length) how = "opened";
    // A whole document has no one page; a part of it, asked for by its pages, starts somewhere worth going back to.
    else if (pages.length === 1 || (pageNo(asked?.fromPage) ?? 1) > 1) page = pageNo(pages[0]?.page);
  } else if (kind === "search") {
    const hits = rows(o.hits);
    if (hits.length) page = pageNo(hits[0]?.page);
    else how = "opened";
  } else if (kind === "selection" || kind === "cite") {
    page = pageNo(o.page) ?? pageNo(asked?.page);
    quote = kind === "cite" ? asked?.quote : o.selection;
  }
  else how = "opened"; // a table of contents, not the words
  const ref = parseSource({ kind: "document", path: words(o.path) ? o.path : asked?.path, title: o.title, quote, ...(page ? { page } : {}) });
  return ref?.kind === "document" ? [{ ref, ...titleOf(ref.title), how }] : [];
}

/** The files whose words a folder reading gave (`files.folder.read.v1`): a PDF opens in the Reader, any other file in Files. */
function folderSources(output: unknown): Source[] {
  const files = rec(output)?.files;
  return (Array.isArray(files) ? files : []).flatMap((f): Source[] => {
    const o = rec(f), ref = words(o?.text) ? parseSource({ kind: o?.kind === "pdf" ? "document" : "file", path: o?.path }) : null;
    return ref && ref.kind !== "page" ? [{ ref, how: "read" }] : [];
  });
}

const TABLES = /^tables\.(look|answer)\.v\d+$/;
/** The table an answer was counted from, with the question, so its chip opens Tables at that answer. A look at its columns alone is no answer. */
function tableSource(kind: string, output: unknown): Source[] {
  const o = rec(output), at = kind === "answer" ? rec(o?.open) : o, path = at?.path;
  if (!o || !at || typeof path !== "string" || !path || path.length > 1024 || (kind === "answer" && o.clear !== true)) return [];
  const ask = kind === "answer" ? rec(at.ask) : undefined;
  const table: TableSource = { path, ...(words(at.sheet) ? { sheet: at.sheet as string } : {}), ...(ask ? { ask } : {}), ...(ask && words(o.say) ? { say: (o.say as string).slice(0, 300) } : {}) };
  return [{ table, ...titleOf(path.slice(path.lastIndexOf("/") + 1)), how: kind === "answer" ? "read" : "opened" }];
}

/** How the page a Browser result is about was met: its words came back, or it was only opened. */
function metAt(action: string, o: Record<string, unknown>): SourceHow {
  // The page of a search is the search site's list, not a source of the answer.
  if (/(^|\.)search\b/.test(action)) return "linked";
  if (!/^browser\./.test(action)) return "read";
  if (outcomeUnknown(o)) return "opened";
  return words(o.text) || words(o.outline) || words(o.content) ? "read" : "opened";
}

/** What one step's result says the run met: the page it read, what a search found, what a page links to, or a PDF. */
export function extractSources(action: string, output: unknown, input?: unknown): Source[] {
  const reader = READER.exec(action)?.[1];
  if (reader) return documentSource(reader, output, input);
  if (action === "files.folder.read.v1") return folderSources(output);
  const table = TABLES.exec(action)?.[1];
  if (table) return tableSource(table, output);
  const out: Source[] = [];
  const push = (url: unknown, title: unknown, how: SourceHow) => {
    if (isWeb(url) && !out.some((s) => s.url === url)) out.push({ url, ...titleOf(title), how });
  };
  const visit = (v: unknown, depth: number, how: SourceHow | undefined) => {
    if (!v || typeof v !== "object" || depth > 2 || out.length >= MAX_PER_RESULT) return;
    if (Array.isArray(v)) {
      for (const x of v.slice(0, MAX_PER_RESULT)) visit(x, depth + 1, how);
      return;
    }
    const o = v as Record<string, unknown>;
    // A link has no title of its own: its words on the page are what a person knows it by.
    push(o.url ?? o.href ?? o.link, o.title ?? o.name ?? (how === "linked" ? o.text : undefined), how ?? metAt(action, o));
    for (const k of ["results", "items", "sources", "pages", "links"]) if (Array.isArray(o[k])) visit(o[k], depth + 1, k === "links" || how === "linked" ? "linked" : "found");
  };
  if (/^(browser|web|search|net|research)\./.test(action) || (output && typeof output === "object" && "url" in (output as object))) visit(output, 0, undefined);
  return out;
}

/** A kit icon for what is not a web page. */
export const REF_ICON: Record<Exclude<SourceRef["kind"], "page">, string> = {
  document: "book", note: "note", chat: "chat", task: "kanban", event: "cal", file: "file", board: "grid", session: "users", app: "box",
};
/** The app each kind is kept in, by the name a person knows it by. */
export const REF_APP: Record<SourceRef["kind"], string> = {
  page: "Browser", document: "Reader", note: "Notes", chat: "Agent", task: "Board", event: "Schedule", file: "Files", board: "Canvas", session: "Creative", app: "Builder",
};

/** The run's sources with the workspace and project they were read in, so each opens there later, wherever the person is then. */
export const sourcesPlaced = (list: readonly Source[], context: unknown): Source[] => list.map((s) => (s.ref ? { ...s, ref: placedSource(s.ref, context) } : s));
/** What a message carries, the same way. The same list when there is nothing to say. */
export const attachmentsPlaced = (list: readonly ContextAttachment[], context: unknown): ContextAttachment[] => list.map((a) => (a.from ? { ...a, from: placedSource(a.from, context) } : a));

// ---------------------------------------------------------------- what a message carries

/** Where a page another app answered about is, or nothing when it says the page is private. */
export function pageFrom(output: unknown, title?: string): SourceRef | undefined {
  const o = rec(output);
  if (!o || o.private === true || o.incognito === true) return undefined;
  return parseSource({ kind: "page", url: o.url, title: words(o.title) ? o.title : title }) ?? undefined;
}

/** Where a PDF the Reader answered about is: its own path, else the one it was asked for. */
export function pdfFrom(output: unknown, path?: string): SourceRef | undefined {
  const o = rec(output);
  return parseSource({ kind: "document", path: words(o?.path) ? o?.path : path, title: o?.title }) ?? undefined;
}

/** The line that names an attachment's place to the model, or nothing when its text already does. It is data like the text. */
export function placeLine(a: Pick<ContextAttachment, "from" | "url" | "text">): string {
  const line = a.from?.kind === "page" ? `URL: ${a.from.url}` : a.from?.kind === "document" ? `PDF: ${a.from.path}${a.from.page ? `, page ${a.from.page}` : ""}`
    : a.from?.kind === "file" ? `File: ${a.from.path}${a.from.line ? `, line ${a.from.line}` : ""}` : "";
  if (!line || a.text.includes(line) || (a.from?.kind === "file" && a.text.startsWith(`File: ${a.from.path}\n`)) || (a.url && a.text.includes(`URL: ${a.url}`))) return "";
  return `${line}\n\n`;
}

/** The sources a message brings with it: each attachment that says where its words came from. The person chose them, so they count as read. */
export function attachmentSources(attachments: readonly ContextAttachment[] | undefined): Source[] {
  const out: Source[] = [];
  for (const a of attachments ?? []) {
    if (!a.from || !(a.text.trim() || a.data)) continue;
    const title = titleOf(a.from.title ?? a.label);
    addSources(out, [a.from.kind === "page" ? { url: a.from.url, ...title, how: "read", attached: true } : { ref: a.from, ...title, how: "read", attached: true }]);
  }
  return out;
}

// ---------------------------------------------------------------- which of them were read

/** The top-level `url` of a result kept only as its first characters (`storable`), when some of its page text is among them. */
function readInPreview(preview: string): string | undefined {
  const field = /\s*[{,]\s*"([A-Za-z_]+)"\s*:\s*("(?:[^"\\]|\\.)*"|-?\d[\d.eE+-]*|true|false|null)/y;
  let url: string | undefined;
  for (;;) {
    const at = field.lastIndex;
    const m = field.exec(preview);
    if (!m) {
      // The text runs past the cut: it was read when a word of it is here.
      return url && /^\s*,\s*"text"\s*:\s*"(?:\\[nrt]|\s)*[^"\s\\]/.test(preview.slice(at)) ? url : undefined;
    }
    if (m[1] === "url" && m[2]?.startsWith("\"")) try { url = JSON.parse(m[2]) as string; } catch { return undefined; }
    if (m[1] === "text") return url && /^"(?:\\[nrt]|\s)*[^"\s\\]/.test(m[2] ?? "") ? url : undefined;
  }
}

/** Pages by address: `whole` when a step still holds all their words, `cut` when only the start was kept. */
export interface PagesRead { whole: ReadonlySet<string>; cut: ReadonlySet<string> }

/** The pages whose words a run's own steps got back. */
export function pagesRead(steps: readonly Step[]): PagesRead {
  const whole = new Set<string>(), cut = new Set<string>();
  for (const step of steps) {
    if (step.kind !== "tool" || step.action !== "browser.read.v1" || step.status !== "ok" || !Number.isFinite(step.endedAt) ||
      step.virtual || step.simulated || step.blocked || step.unsettled || step.error) continue;
    const o = rec(step.output);
    if (!o || outcomeUnknown(o)) continue;
    const long = o._truncated === true;
    const url = long ? (typeof o.preview === "string" ? readInPreview(o.preview) : undefined) : words(o.text) ? o.url : undefined;
    // A Browser read also records links found on the page. Only its top-level URL owns its text.
    if (typeof url === "string" && step.sources?.some((s) => s?.url === url)) (long ? cut : whole).add(url);
  }
  return { whole, cut };
}

/** How each address was met, worked out from the steps of a run saved before sources said so themselves. */
function howFromSteps(steps: readonly Step[]): Map<string, SourceHow> {
  const { whole, cut } = pagesRead(steps);
  const out = new Map<string, SourceHow>();
  for (const step of steps) {
    if (step.kind !== "tool" || step.status !== "ok" || step.simulated || !step.action) continue;
    for (const s of step.sources ?? []) {
      if (!s?.url) continue;
      const how = s.how ?? (whole.has(s.url) || cut.has(s.url) ? "read" : step.action.startsWith("browser.search.") ? "found" : undefined);
      const had = out.get(s.url);
      if (how && (!had || RANK[how] > RANK[had])) out.set(s.url, how);
    }
  }
  return out;
}

export interface ShownSources {
  /** What the answer rests on: read by the run, or attached by the person. A source of an older run that cannot say counts here, as it always did. */
  read: Source[];
  /** Opened without its words, found in a search, or only linked from a page: the closest looks first. */
  other: Source[];
}

/** A run's sources as a person sees them: usable addresses only, each once, what was read first, in the order they were met. */
export function shownSources(run: { sources?: readonly Source[]; steps?: readonly Step[] }): ShownSources {
  const all: Source[] = [];
  const known = howFromSteps(run.steps ?? []);
  for (const s of run.sources ?? []) {
    if (!s || (!s.ref && !s.table && !isWeb(s.url))) continue;
    const how = s.how ?? (s.url ? known.get(s.url) : undefined);
    addSources(all, [how && !s.how ? { ...s, how } : s]);
  }
  const read = all.filter((s) => !s.how || s.how === "read");
  // A page links to itself with a fragment, and a search finds it with a trailing slash: it is not listed again under the rest.
  const place = (s: Source) => { if (s.table) return `table:${s.table.path}`; const url = s.url ? sourceUrl(s.url) : null; return url ? sourceKey({ kind: "page", url }) : sourceId(s); };
  const seen = new Set(read.map(place));
  const other = all.filter((s) => {
    if (read.includes(s)) return false;
    const key = place(s);
    return seen.has(key) ? false : !!seen.add(key);
  });
  return { read, other: other.sort((a, b) => RANK[b.how ?? "linked"] - RANK[a.how ?? "linked"]) };
}

export const siteOf = (url: string | undefined): string => {
  try { return new URL(url ?? "").hostname.replace(/^www\./, ""); } catch { return url ?? ""; }
};

/** A source in a few words: "Title, p. 12" for a PDF, the title for a note, the title or the site for a page. */
export const sourceName = (s: Source): string => (s.table ? [s.title, s.table.say].filter(Boolean).join(" · ") : s.ref ? sourceLabel(s.ref.title || !s.title ? s.ref : { ...s.ref, title: s.title }) : (s.title?.trim() || siteOf(s.url)));

// ---------------------------------------------------------------- as Markdown

/** Most sources written under a saved or copied answer. */
export const MAX_WRITTEN_SOURCES = 20;
/** Text inside a Markdown link or line, from a page that may hold anything: no brackets that end the link early, no code or tags. */
const plain = (s: string) => s.replace(/\[/g, "(").replace(/\]/g, ")").replace(/[`<>|\\*]/g, " ").replace(/\s+/g, " ").trim();
const linkUrl = (url: string) => url.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/[<>\s]/g, encodeURIComponent);

/** One source as Notes keeps it: a page is a link, a PDF its path and page in words, a note a link to it. Null when it names no place. */
export function sourceMarkdown(s: Source): string | null {
  const ref = s.ref ?? parseSource({ kind: "page", url: s.url, title: s.title });
  if (!ref) return null;
  const title = plain(ref.title ?? s.title ?? "");
  switch (ref.kind) {
    case "page": return `[${title || siteOf(ref.url)}](${linkUrl(ref.url)})`;
    case "document": return [title && title !== ref.path ? title : "", `${plain(ref.path)}${ref.page ? `, page ${ref.page}` : ""}`].filter(Boolean).join(" · ");
    case "note": return title ? `[[${title}]]` : "A note";
    case "chat": return title ? `${title} · a chat` : "A chat";
    case "file": return [title && title !== ref.path ? title : "", `${plain(ref.path)}${ref.line ? `, line ${ref.line}` : ""}`].filter(Boolean).join(" · ");
    case "event": return `${title || "An event"} · ${ref.day}`;
    case "task": return title ? `${title} · a task` : "A task";
    case "board": return title ? `${title} · a board` : "A board";
    case "session": return title ? `${title} · a session` : "A session";
    case "app": return title ? `${title} · an app` : "An app";
  }
}

/** "## Sources" and a numbered list, or "" when there are none. `room` is the most characters it may take: whole lines are left out to fit. */
export function sourcesMarkdown(sources: readonly Source[], room = Number.POSITIVE_INFINITY): string {
  const lines = sources.map(sourceMarkdown).filter((l): l is string => !!l);
  for (let n = Math.min(lines.length, MAX_WRITTEN_SOURCES); n > 0; n--) {
    const left = lines.length - n;
    const text = `## Sources\n\n${lines.slice(0, n).map((l, i) => `${i + 1}. ${l}`).join("\n")}${left ? `\n\n${left} more in the chat.` : ""}`;
    if (text.length <= room) return text;
  }
  return "";
}

/** The sources that may leave the Agent with an answer: the ones that were read, and none from a run that was private. */
export function keptSources(run: Pick<Run, "sources" | "steps" | "context" | "private">, wasPrivate: (run: Pick<Run, "context" | "steps" | "private">) => boolean): Source[] {
  return wasPrivate(run) ? [] : shownSources(run).read;
}
