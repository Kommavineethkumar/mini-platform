// "Save to Notes": what another app handed over, and what the sheet makes of it. Pure: no SDK calls, no DOM.
//
// The capture view (manifest view `capture`) opens with one of two shapes in its view params:
//
//   Intent (CONTRACT § 3.8, the host fills in `from`):
//     { intent: "share.url",  data: { url, title?, excerpt? }, from }
//     { intent: "share.text", data: { text, title?, url?, sourceTitle?, app?, path?, page?, back?, into? }, from }
//   (Words from a page or a PDF are a passage and kept as a quote. Any other text is the sender's own thing, a task, an answer or
//   the person's words, and is kept as the text it is. `back` is the way to open that thing again in the app that sent it.)
//   Direct (`mini.ui.openView({ app: "dev.mini.notes", view: "capture", params })`, the Browser's "Save page to Notes"):
//     { capture: { url?, title?, selection?, text?, textCut?, app?, prefer?, quoted?, kind?, into?, path?, page?, picture? }, kinFrom?, kinPage? }
//   (`text` is the page's text; `textCut: true` says the sender read only the start of a longer page; `quoted: true` says
//   the selection is already Markdown quotes (the Browser's highlights) and is kept as it is; `kind` asks for a kind of note
//   Notes would not guess, one of `SENDER_KINDS`.)
//   (`picture: { path, title? }`, in either shape: a picture the sender has already kept in this workspace with
//   `files.picture.keep.v1`, by the path that answered. The saved note shows it above the text.)
//   (`source` and `lang`, in either shape: the selection is code, the lines of a file a `SourceRef` of kind `code` names (the
//   Editor's "Save to Notes"). It is kept as a block of code with that place under it, see code/block.ts.)
//   A sender's own entry in `kinFrom` (an Agent chat, by its sidebar id, as Mini's shell stamped it) is cited by the note,
//   the way a note jotted in "Kept about this" cites it, so that panel finds it under "Notes that cite it".
//   (`path` and `page`: a document with no web address, e.g. the Reader's workspace PDF; see `docOf` at the end.)
//
// Everything here is untrusted text from another app: only the fields named above are read, each is cut to a length,
// control characters are dropped and anything malformed is left out rather than thrown. Nothing is saved by reading it:
// the sheet shows what arrived and the person presses Save.
import { codePlace, isCodeSource, parseSource, type CodeSource } from "@mini/sdk";
import { kinCitedPage, kinSourceOf } from "@mini/types";
import { codeMarkdown } from "../code/block";
import { APP_ID, MAX_TEXT, provenanceLine, safeUrl, type NoteKind, type NoteSource, type UndoHint } from "../core";
import { pictureLink, pictureName, picturePath, type NotePicture } from "../pictures/model";

export const MAX_TITLE = 300;
export const MAX_SELECTION = 20_000;
export const MAX_PAGE_TEXT = 100_000;
/** "Add a line of your own" is one line. */
export const MAX_LINE = 280;
const MAX_APP = 40;

/** The one app whose capture may name the tab it came from (Kin `cites`), as in the worker's `captureSource`. */
export const CAPTURE_SOURCE_APP = "dev.mini.browser";

/** The kinds a sender may ask for (`capture.kind`): what Notes cannot tell from the payload. Anything else is ignored. */
export const SENDER_KINDS: readonly NoteKind[] = ["clip", "transcript"];

/** What can be kept: the chosen text as a quote, the title and address only, or the page's text. */
export type CaptureMode = "clip" | "bookmark" | "page";
export const CAPTURE_MODES: readonly CaptureMode[] = ["clip", "bookmark", "page"];

export interface Capture {
  /** An http(s) address, or nothing. */
  url?: string;
  /** The page's or document's title, one line. May be empty. */
  title: string;
  /** The text the person chose (a selection, a highlight, shared text). May be empty. */
  selection: string;
  /** The page's text, when the sender read it. May be empty. */
  pageText: string;
  /** The sender said it read only the start of a longer page (or this file's own limit cut it). */
  pageCut?: true;
  /** What the sender calls itself ("Browser"): a label for the citation, never an identity. */
  app?: string;
  /** The sending app's id as Mini stamped it (an intent's `from`, or the caller of `openView` that named a tab). */
  fromApp?: string;
  /** Kin: the Browser tab this came from, only when Mini said the Browser sent it. */
  kin?: NoteSource;
  /** The mode the sender suggests, when the payload supports it. */
  prefer?: CaptureMode;
  /** A document with no web address it came from (a workspace path and the page), cited in the note so "Kept about this" finds it. */
  doc?: CaptureDoc;
  /** The selection is these lines of a file, kept as code. `source.to` always fits the text. `lang`: the code block's language tag. */
  code?: { source: CodeSource; lang?: string };
  /** A picture of this workspace that goes above the text: its path there, and what it is called. */
  picture?: NotePicture;
  /** The selection is already Markdown quotes (with thoughts between them): kept as it is, not quoted again. */
  quoted?: true;
  /** The kind the sender asked for, one of `SENDER_KINDS`. */
  kind?: NoteKind;
  /** `into: "existing"`: the sheet opens on the choice of a note to add it to. */
  into?: "existing";
  /** The sender's own entry it came from (an Agent chat), as Mini stamped it: the new note cites it. Never the Browser's. */
  cites?: NoteSource;
  /** The view params that open it again in `fromApp`, when it gave them. Used on the sheet, never kept in the note. */
  back?: CaptureBack;
}
export interface CaptureBack { view: string; params: Record<string, unknown> }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** Text as it may be kept: a string, line ends made `\n`, control characters (but tab and newline) dropped, cut to `max`. */
const text = (v: unknown, max: number): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f\u2028\u2029]/g, "").slice(0, max) : "";
const oneLine = (v: unknown, max: number): string => text(v, max * 4).replace(/\s+/g, " ").trim().slice(0, max);
const webUrl = (v: unknown): string | undefined => {
  const u = safeUrl(v);
  return u && /^https?:\/\//i.test(u) ? u : undefined;
};
const appId = (v: unknown): string | undefined => (typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(v) ? v : undefined);

export const hostOf = (url: string | undefined): string => (url ? (url.replace(/^[a-z]+:\/\//i, "").split(/[/?#]/)[0] ?? "").replace(/^www\./i, "") : "");

/** The apps whose words are always a part of something they show: a page, a PDF. */
const READERS: ReadonlySet<string> = new Set([CAPTURE_SOURCE_APP, "dev.mini.reader", "dev.mini.articles"]);
/** Whether a shared text is a passage of a page or a PDF, which is kept as a quote. Any other is kept as the text it is. */
const isPassage = (data: Record<string, unknown>, from: string | undefined, url: string | undefined): boolean =>
  !!url || (!!from && READERS.has(from)) || (typeof data.path === "string" && /\.pdf$/i.test(data.path.trim()));

const CODE = /\.([a-z0-9]{1,10})$/i;
const PROSE: ReadonlySet<string> = new Set(["md", "markdown", "mdx", "txt", "text"]);
/**
 * A text as a note reads it: what a terminal printed, and code out of a file, keep their lines and columns in a code block. Markdown
 * (an answer, a list, a task) is left as it is, and so is a text that brings its own code block. `file`: the path or name it is out of.
 */
export function readable(words: string, from: string | undefined, file: unknown): string {
  const body = words.replace(/^(?:[ \t]*\n)+|\s+$/g, "");
  if (!body || /^\s*(?:`{3}|~{3})/m.test(body)) return words;
  const ext = typeof file === "string" ? CODE.exec(file.trim())?.[1]?.toLowerCase() : undefined;
  if (from !== "dev.mini.terminal" && !(from === "dev.mini.editor" && ext && !PROSE.has(ext))) return words;
  return `\`\`\`${from === "dev.mini.editor" && ext ? ext : ""}\n${body}\n\`\`\``;
}

/**
 * Read a capture from view params (or a later `view.params` command). Null when there is nothing to save. Never throws.
 * `readBack` is the SDK's `parseIntentBack`, handed in because the worker shares this file.
 */
export function parseCapture(params: unknown, readBack?: (value: unknown) => CaptureBack | null): Capture | null {
  const p = rec(params);
  if (!p) return null;
  let url: string | undefined, title = "", selection = "", pageText = "", pageCut = false, app = "", fromApp: string | undefined, prefer: unknown, page: unknown, quoted = false, asked: unknown, back: CaptureBack | null = null;
  const data = rec(p.data), flat = rec(p.capture);
  if (typeof p.intent === "string" && data) {
    url = webUrl(data.url);
    fromApp = appId(p.from);
    app = oneLine(data.app, MAX_APP);
    page = data.kinPage;
    asked = data.kind;
    if (p.intent === "share.url") {
      title = oneLine(data.title, MAX_TITLE);
      // A shared page's excerpt is a passage of it, not the page: it is offered as a clip.
      selection = text(data.excerpt, MAX_SELECTION);
    } else {
      // `share.text` (and anything else that carries `text`): the text is what the person chose.
      title = oneLine(data.sourceTitle, MAX_TITLE) || oneLine(data.title, MAX_TITLE);
      back = fromApp && !url ? readBack?.(data.back) ?? null : null;
      if (isPassage(data, fromApp, url)) selection = text(data.text, MAX_SELECTION);
      else {
        pageText = readable(text(data.text, MAX_PAGE_TEXT), fromApp, data.path ?? data.sourceTitle ?? data.title);
        pageCut = typeof data.text === "string" && data.text.length > MAX_PAGE_TEXT;
      }
    }
  } else if (flat) {
    url = webUrl(flat.url);
    title = oneLine(flat.title, MAX_TITLE);
    selection = text(flat.selection, MAX_SELECTION);
    pageText = text(flat.text, MAX_PAGE_TEXT);
    pageCut = flat.textCut === true || (typeof flat.text === "string" && flat.text.length > MAX_PAGE_TEXT);
    app = oneLine(flat.app, MAX_APP);
    prefer = flat.prefer;
    quoted = flat.quoted === true;
    asked = flat.kind;
    page = p.kinPage;
  } else return null;
  if (!selection.trim()) selection = "";
  if (!pageText.trim()) pageText = "";
  const code = url ? undefined : codeOf(data ?? flat);
  if (code) selection = code.text;
  const doc = url || code ? undefined : docOf(data ?? flat);
  const picture = pictureOf(data ?? flat);
  if (!url && !selection && !pageText && !doc && !picture) return null;
  // Kin: the shell (openView) or the host (an intent) says who sent it; the data never does.
  const link = kinSourceOf(p);
  let kin: NoteSource | undefined, cites: NoteSource | undefined;
  if (link?.appId === CAPTURE_SOURCE_APP) {
    const cited = kinCitedPage(page);
    kin = cited ? { appId: link.appId, id: link.id, page: cited } : { appId: link.appId, id: link.id };
    fromApp ??= link.appId;
  } else if (link?.appId && link.appId !== APP_ID) {
    // Another app's own entry (an Agent chat): ids only, and the app is the one Mini stamped, never the data.
    cites = { appId: link.appId, id: link.id };
    fromApp ??= link.appId;
  }
  const kind = SENDER_KINDS.includes(asked as NoteKind) ? (asked as NoteKind) : undefined;
  const c: Capture = {
    title, selection, pageText, ...(pageText && pageCut ? { pageCut: true as const } : {}), ...(url ? { url } : {}), ...(app ? { app } : {}), ...(fromApp ? { fromApp } : {}), ...(kin ? { kin } : {}), ...(doc ? { doc } : {}),
    ...(code ? { code: { source: code.source, ...(code.lang ? { lang: code.lang } : {}) } } : {}),
    ...(picture ? { picture } : {}), ...(cites ? { cites } : {}), ...(quoted && selection && !code ? { quoted: true as const } : {}), ...(kind ? { kind } : {}), ...((data ?? flat)?.into === "existing" ? { into: "existing" as const } : {}), ...(back ? { back } : {}),
  };
  const modes = captureModes(c);
  return modes.includes(prefer as CaptureMode) ? { ...c, prefer: prefer as CaptureMode } : c;
}

/**
 * The picture named in a hand-off, or undefined. Untrusted: only a relative path to a picture inside the workspace counts
 * (`picturePath`: no address, no way out, no hidden folder), as the note will hold it. Files checks it again when it is shown.
 */
export function pictureOf(raw: unknown): NotePicture | undefined {
  const r = rec(rec(raw)?.picture);
  // A path, not an address: a "%" in it is a "%" of the file's name.
  const path = typeof r?.path === "string" ? picturePath(r.path.replace(/%/g, "%25")) : null;
  return path ? { path, label: oneLine(r?.title, 120) || pictureName(path) } : undefined;
}

/** The "Save as" choices this capture supports, in the order they are shown. No selection: no Clip. No address: no Bookmark, unless a picture is all there is. */
export function captureModes(c: Capture): CaptureMode[] {
  return CAPTURE_MODES.filter((m) => (m === "clip" ? !!c.selection : m === "bookmark" ? !!c.url || !!c.doc || (!!c.picture && !c.selection && !c.pageText) : !!c.pageText));
}

/** The choice the sheet opens with: what the sender suggested, else the chosen text, else the page, else the bookmark. */
export function defaultMode(c: Capture): CaptureMode {
  const modes = captureModes(c);
  return c.prefer && modes.includes(c.prefer) ? c.prefer : (modes.find((m) => m === "clip") ?? modes.find((m) => m === "page") ?? modes[0] ?? "bookmark");
}

/**
 * What a choice is saved as: a bookmark is a bookmark (one with a picture is a clip); otherwise the kind the sender asked for (a transcript), else a clip
 * when it names a web address and a plain note when it does not.
 */
export function kindFor(c: Capture, mode: CaptureMode): NoteKind {
  // A page saved with a picture of it is more than its address.
  return mode === "bookmark" && !c.picture ? "bookmark" : c.kind ?? (c.url ? "clip" : "note");
}

const KNOWN_APPS: Record<string, string> = {
  "dev.mini.browser": "the Browser", "dev.mini.reader": "the Reader", "dev.mini.editor": "the Editor", "dev.mini.agent": "the Agent", "dev.mini.terminal": "the Terminal", "dev.mini.voice": "Voice",
  "dev.mini.canvas": "Canvas", "dev.mini.capital": "Capital", "dev.mini.checkin": "Check-ins", "dev.mini.creative": "Creative", "dev.mini.dashboard": "Dashboard", "dev.mini.files": "Files",
  "dev.mini.focus": "Focus", "dev.mini.moldable": "Moldable", "dev.mini.recipes": "Recipes", "dev.mini.schedule": "Schedule", "dev.mini.teamboard": "Board",
};
/** The app as the citation names it ("via Browser"). */
export const appLabel = (c: Pick<Capture, "app" | "fromApp">): string => c.app || (c.fromApp && KNOWN_APPS[c.fromApp]?.replace(/^the /, "")) || "";

/** The line under the title: "From the Browser · github.com". Empty when neither is known. */
export function sourceLine(c: Capture): string {
  const who = (c.fromApp && KNOWN_APPS[c.fromApp]) || c.app || "";
  const host = hostOf(c.url) || (c.doc ? docWhere(c.doc) : c.code ? codePlace(c.code.source) : "");
  return who ? `From ${who}${host ? ` · ${host}` : ""}` : host ? `From ${host}` : "";
}

export const cleanLine = (line: string): string => oneLine(line, MAX_LINE);
const quote = (s: string): string => s.trim().split("\n").map((l) => `> ${l}`.trimEnd()).join("\n");
/** What `provenanceLine` cites it by. */
export const citation = (c: Capture) => ({ url: c.url, title: c.title, app: appLabel(c) });

/** What is kept of the capture itself for a choice: its picture, then the quote, the page's text, or nothing more than its source. Code comes with its source, in one quote. */
export function kept(c: Capture, mode: CaptureMode): string {
  return [c.picture ? pictureLink(c.picture.label, c.picture.path) : "", keptText(c, mode)].filter(Boolean).join("\n\n");
}
function keptText(c: Capture, mode: CaptureMode): string {
  if (c.code) return codeMarkdown({ code: c.selection, ...c.code, via: appLabel(c) || undefined });
  return mode === "clip" ? (c.quoted ? c.selection.trim() : quote(c.selection)) : mode === "page" ? c.pageText.trim() : "";
}

/** The first line of a new note: the page's title, else its site, else the document, else what the text is or starts with. */
export const captureTitle = (c: Capture): string =>
  c.title || hostOf(c.url) || (c.doc ? docWhere(c.doc) : "") || listOrCode(c) || startOf(c.selection || c.pageText) || c.picture?.label || "Capture";
/** A list's first item, or a line of code, is no name for the whole. */
const listOrCode = (c: Capture): string => {
  const first = c.selection ? "" : c.pageText.trimStart().split("\n")[0] ?? "";
  if (/^(?:`{3}|~{3})/.test(first)) return c.fromApp === "dev.mini.terminal" ? "Terminal output" : "Code";
  return /^(?:[-*+]|\d{1,3}[.)])\s+\[[ xX]\]\s/.test(first) ? "Checklist" : /^(?:[-*+]|\d{1,3}[.)])\s/.test(first) ? "List" : "";
};
const plainLine = (l: string): string => l.replace(/^#{1,6}\s+/, "").replace(/\s+/g, " ").trim();
/** The first words of a text with no title (a selection from an app that names none): one line, at most 60 characters. */
const startOf = (s: string): string => {
  const line = s.replace(/^[>\s]+/, "").split("\n")[0]?.replace(/\s+/g, " ").trim() ?? "";
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
};

/**
 * The input of `notes.create.v1` for a new note: the title, the person's own line, then what was kept. The worker adds the
 * citation under it from `url`, `sourceTitle` and `app` (`captureText`), so the source is written by one rule.
 */
export function createInput(c: Capture, mode: CaptureMode, line: string, expectedWorkspace?: string) {
  const title = captureTitle(c), own = cleanLine(line), text = kept(c, mode);
  // A text that starts with its own name is not named twice.
  const named = mode === "page" && !own && plainLine(text.split("\n")[0] ?? "") === plainLine(title);
  const body = [named ? "" : title, own, text].filter(Boolean).join("\n\n");
  if (c.code) return { text: body, kind: kindFor(c, mode), ...(expectedWorkspace ? { expectedWorkspace } : {}) };
  // A document has no web address for the worker to cite: its citation, path and page included, is written here.
  if (c.doc) return { text: `${body}\n\n${docCitation(c)}`, kind: kindFor(c, mode), ...(expectedWorkspace ? { expectedWorkspace } : {}) };
  const app = appLabel(c);
  return {
    text: body, kind: kindFor(c, mode),
    ...(c.url ? { url: c.url } : {}), ...(c.title ? { sourceTitle: c.title } : {}), ...(app ? { app } : {}),
    ...(expectedWorkspace ? { expectedWorkspace } : {}),
    // Kin: Notes' own view passes on the tab Mini said the Browser sent; the worker keeps it only from Notes itself (relay.ts).
    ...(c.kin ? { kinSource: c.kin } : {}),
    // Another app's entry (an Agent chat) is cited the way "Kept about this" cites it: `aboutChat`, kept only from Notes itself.
    ...(c.cites && !c.kin ? { aboutChat: { id: c.cites.id, appId: c.cites.appId } } : {}),
  };
}

/** The block added at the end of an existing note: the person's own line, what was kept, and the citation. */
export function appendBlock(c: Capture, mode: CaptureMode, line: string): string {
  const body = [cleanLine(line), kept(c, mode)].filter(Boolean).join("\n\n");
  const cite = c.code ? "" : c.doc ? docCitation(c) : provenanceLine(citation(c));
  return [body, cite].filter(Boolean).join("\n\n") || captureTitle(c);
}

export const TOO_LONG = "That note would be too long with this added. Save it as a new note instead.";

/** A note's text with `block` added as a new block at its end. Throws `TOO_LONG` past the note size limit. */
export function appendedText(current: string, block: string): string {
  const head = current.replace(/\s+$/, "");
  const next = head ? `${head}\n\n${block}` : block;
  if (next.length > MAX_TEXT) throw new Error(TOO_LONG);
  return next;
}

/** A short preview of what a choice keeps, for the sheet. */
export function previewOf(c: Capture, mode: CaptureMode, max = 360): { text: string; cut: boolean; length: number } {
  // Code keeps the indent of its first line.
  const full = c.code ? c.selection : mode === "clip" ? c.selection.trim() : mode === "page" ? c.pageText.trim() : "";
  return { text: full.length > max ? `${full.slice(0, max).trimEnd()}…` : full, cut: full.length > max, length: full.length };
}

/**
 * The code named by `source` in a hand-off, with its text: whole lines, without empty ones at the ends, as many as a selection
 * may be long. Untrusted: only a `SourceRef` of kind `code` counts. The line numbers are made to fit the text that is kept.
 */
function codeOf(raw: unknown): { source: CodeSource; lang: string; text: string } | undefined {
  const r = rec(raw), from = rec(r?.source), given = r?.selection ?? r?.text, source = from && parseSource(from);
  if (!isCodeSource(source) || typeof given !== "string") return undefined;
  let lines = text(given, MAX_SELECTION + 1).split("\n");
  if (lines.join("\n").length > MAX_SELECTION) lines = lines.slice(0, -1);
  while (lines.length && !lines.at(-1)?.trim()) lines.pop();
  const first = lines.findIndex((l) => l.trim());
  if (first < 0) return undefined;
  lines = lines.slice(first);
  const { quote: _, ...place } = source, line = source.line + first;
  return { source: { ...place, line, to: line + lines.length - 1 }, lang: oneLine(r?.lang, 20), text: lines.map((l) => l.trimEnd()).join("\n") };
}

const UNDO_ACTIONS: ReadonlySet<string> = new Set(["notes.delete.v1", "notes.restore.v1", "notes.revisions.restore.v1"]);
/** An action's `undo` hint, only when it names one of Notes' own undo actions with an input. */
export function undoOf(v: unknown): UndoHint | null {
  const u = rec(v), input = rec(u?.input);
  if (!u || !input || typeof u.action !== "string" || !UNDO_ACTIONS.has(u.action)) return null;
  return { action: u.action, input, title: typeof u.title === "string" ? u.title : "" };
}

// ---------------------------------------------------------------- documents (a capture with no web address)

/** Notes' "Kept about this" reads a document path of at most this many characters (about/match.ts). */
const MAX_DOC_PATH = 1024;

/** A document a capture came from: its path as the sender names it (the Reader: workspace-relative) and the page. */
export interface CaptureDoc { path: string; page?: number; /** The address on the web it came from, when the sender knows it. */ web?: string }

/**
 * The document named by `path` and `page` in an intent's data or a direct capture, or undefined. Untrusted: `path` is one
 * line of at most 1024 characters with no control characters (the rule "Kept about this" reads a document by), `page` a
 * whole number from 1; anything else is as if it were not given.
 */
export function docOf(raw: unknown): CaptureDoc | undefined {
  const r = rec(raw);
  const path = typeof r?.path === "string" ? r.path.trim() : "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  if (!path || path.length > MAX_DOC_PATH || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(path)) return undefined;
  const page = typeof r?.page === "number" && Number.isSafeInteger(r.page) && r.page >= 1 ? r.page : undefined;
  const address = webUrl(r?.web), web = address && address.length <= 2048 && !/\s/.test(address) ? address : undefined;
  return { path, ...(page ? { page } : {}), ...(web ? { web } : {}) };
}

/** Where a document is, in words: "papers/a.pdf, page 3". */
export const docWhere = (d: CaptureDoc): string => (d.page ? `${d.path}, page ${d.page}` : d.path);

/**
 * The citation under a note captured from a document: "> — Source: Title · papers/a.pdf, page 3 · via Reader", the form a
 * note jotted in "Kept about this" uses (about/match.ts `jotInput`), so the panel finds the note for that document. A PDF
 * that came from the web has its address between the two, "Title · https://… · papers/a.pdf, page 3": still one source, the
 * file, and the note is also found from that page (sources/parse.ts, about/match.ts `sourceAddresses`).
 */
export function docCitation(c: Capture): string {
  if (!c.doc) return "";
  const where = docWhere(c.doc);
  const label = c.title.replace(/\[/g, "(").replace(/\]/g, ")");
  const app = appLabel(c);
  return `> — Source: ${[label && label !== c.doc.path ? label : "", c.doc.web ?? "", where, app ? `via ${app}` : ""].filter(Boolean).join(" · ")}`;
}
