// "The bar knows the pane", a dry run in the Reader pane (CONTRACT § 5, "A dry run in the pane"; hub command.html#bar:
// "Arrow through them: the result is previewed in the pane before you commit", and "Preview needs every app to render a dry
// run"). Notes, Terminal, Files, the Browser, the Editor, Focus and Recipes draw theirs; this is the Reader's. While the
// command bar is open over the Reader and the person arrows onto going to a page, opening a PDF, searching it, switching the
// view, forgetting a recent PDF or saving reading preferences, the shell asks the Reader to draw what it would do. None of
// these asks first: the bar runs them on Return, so the dry run is the look before that press. It matters most where the
// result is not what the words suggest: an out-of-range page is refused, opening another PDF puts this one away,
// forgetting the PDF that is open lasts only until you turn a page, and saved preferences do not change this pane.
//
// Pure: worked out only from what the view already holds (the open document and its reading model, the outline, the recent
// list as last read, the preferences and the view). Nothing is read, opened, searched on disk, written, stored or sent.
//
// What the Reader shows is private (the widgets mark titles and file names private), so the one sentence that goes to the
// shell's bar never names a document or a path: titles and paths are drawn only inside the Reader's own pane.
import { cleanPrefs, type DocRecord, type Prefs } from "./core";
import { basename, requirePdfPath } from "./policy";
import type { ReadingModel } from "./reading/model";
import { chapterAt, searchModel, type OutlineItem } from "./reading/queries";

/** A request as the SDK hands it over (`mini.bar.onPreview`). */
export interface DryAsk { action: string; input: Readonly<Record<string, string | number | boolean>> }

/** The document and view as the Reader holds them, read when the shell asks. */
export interface ReaderDryContext {
  status: "idle" | "loading" | "password" | "ready" | "error";
  /** Workspace-relative path of the open PDF, or "" for one picked from the computer. */
  path: string;
  /** Whether the session already knows its workspace folder is unavailable. */
  folderTaken?: boolean;
  name: string;
  title: string;
  pages: number;
  page: number;
  /** The full reading model, or null while it is being read or for a PDF with no selectable text. */
  model: ReadingModel | null;
  textless: boolean;
  /** Pages whose text has been read so far. */
  extracted: number;
  outline: readonly OutlineItem[];
  /** The view drawn now. */
  view: "page" | "reflow";
  /** The preferences the view holds. */
  prefs: Prefs;
  /** The recent list as the view last read it. */
  recent: readonly DocRecord[];
}

export type ReaderDryKind = "goto" | "open" | "search" | "view" | "forget" | "prefs";
/** A match to list in the strip. */
export interface DryHit { page: number; label: string; snippet: string }
export interface ReaderDryRun {
  kind: ReaderDryKind;
  /** The Reader would refuse this, or it would do nothing. */
  refused: boolean;
  /** What would happen, in a few words. */
  caption: string;
  /** Up to three more lines: where, what is kept, the catch. */
  detail: string[];
  /** For a search: the first matches. */
  hits: DryHit[];
  /** The page the dry run is about, to mark in the pane, or null. */
  page: number | null;
}

const ACTIONS: Record<string, ReaderDryKind> = {
  "reader.goto.v1": "goto",
  "reader.open.v1": "open",
  "reader.search.v1": "search",
  "reader.reflow.toggle.v1": "view",
  "reader.forget.v1": "forget",
  "reader.prefs.save.v1": "prefs",
};

const LABEL_MAX = 120;
const NAME_MAX = 60;
const HITS_SHOWN = 3;
const HIDDEN = /[\p{Cc}\p{Cf}]/gu;
/** One line as the pane shows it: invisible characters made visible, long ones cut. */
export const short = (s: string, n = NAME_MAX): string => {
  const t = s.replace(/\s+/g, " ").replace(HIDDEN, "�").trim();
  return t.length <= n ? t : `${t.slice(0, n - 1)}…`;
};
const fitLabel = (...tries: string[]): string => tries.find((t) => t.length <= LABEL_MAX) ?? `${(tries[tries.length - 1] ?? "").slice(0, LABEL_MAX - 1)}…`;
const n = (v: number) => v.toLocaleString("en-US");
const plural = (v: number, one: string, many: string) => `${n(v)} ${v === 1 ? one : many}`;
const quoted = (s: string) => `“${short(s)}”`;

const str = (v: unknown): string => (typeof v === "string" ? v : "");

type Out = { run: ReaderDryRun; label: string };
const make = (kind: ReaderDryKind, caption: string, detail: string[], label: string, extra: Partial<ReaderDryRun> = {}): Out => ({
  run: { kind, refused: false, caption, detail: detail.filter(Boolean).slice(0, 3), hits: [], page: null, ...extra },
  label: fitLabel(label),
});
const refuse = (kind: ReaderDryKind, caption: string, detail: string[], label: string): Out => make(kind, caption, detail, label, { refused: true });

/** "page 12" or "page 12 (xii)" when the PDF labels it otherwise. */
function pageWords(ctx: ReaderDryContext, page: number): string {
  const label = ctx.model?.pages[page - 1]?.label;
  return label && label !== String(page) ? `page ${n(page)} (${short(label, 12)})` : `page ${n(page)}`;
}
/** Where a page sits: its chapter, then the first words on it, from what the view has read. */
function placeLines(ctx: ReaderDryContext, page: number): string[] {
  const out: string[] = [];
  const chapter = chapterAt([...ctx.outline], page);
  if (chapter) out.push(`In ${quoted(chapter.title)}.`);
  const text = ctx.model?.pages[page - 1]?.text ?? "";
  if (text.trim()) out.push(`It starts: ${quoted(text)}`);
  return out;
}

/** A path the Reader would open, or why it would refuse it; null when no path was given. */
function pathOf(raw: unknown): { path: string } | { problem: string } | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try { return { path: requirePdfPath(raw) }; } catch (e) { return { problem: e instanceof Error ? e.message : "The Reader can't open that path." }; }
}
const isOpenDoc = (ctx: ReaderDryContext, path: string) => ctx.path === path && (ctx.status === "ready" || ctx.status === "loading");
/** The recent record for a path, as last read. */
const recentOf = (ctx: ReaderDryContext, path: string) => ctx.recent.find((d) => d.path === path) ?? null;
/** How the pane names another PDF: its remembered title, or its file name. */
const nameOf = (ctx: ReaderDryContext, path: string) => recentOf(ctx, path)?.title || basename(path);

/** Opening another PDF first: what the pane says about it and the PDF it puts away. */
function otherDocLines(ctx: ReaderDryContext, path: string): string[] {
  const rec = recentOf(ctx, path);
  const lines = [rec ? `You were on page ${n(rec.page)} of ${n(rec.pages)} there.` : "The Reader has not opened it before, or it is not in your recent PDFs."];
  if (ctx.status === "ready") lines.push(`${quoted(ctx.title || ctx.name)} would be put away. Your place in it is kept.`);
  return lines;
}

function gotoRun(ask: DryAsk, ctx: ReaderDryContext, kind: "goto" | "open"): Out {
  const p = pathOf(ask.input.path);
  if (p && "problem" in p) return refuse(kind, "The Reader would refuse this", [p.problem], "The Reader would refuse this path");
  const rawPage = ask.input.page;
  const wantPage = typeof rawPage === "number" && Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : null;
  const badPage = (detail: string) => refuse(kind, "The Reader would refuse this page", [detail], "The Reader would refuse this page");
  if (rawPage !== undefined && wantPage === null) return badPage("Give a whole page number starting at 1.");
  // Like the open handler, only a named path that needs opening depends on the workspace folder here.
  if (kind === "open" && ctx.folderTaken && p && (p.path !== ctx.path || ctx.status === "idle" || ctx.status === "error")) {
    return refuse(kind, "Workspace folder unavailable", ["The Reader can’t open another PDF from this workspace right now."], "The Reader can’t open this PDF while the workspace folder is unavailable");
  }
  if (kind === "goto") {
    const blockId = str(ask.input.blockId);
    if (!blockId && !wantPage) return refuse(kind, "Nothing to go to yet", ["Give a page number, or a passage id from a search."], "Give a page or a passage to go to");
    if (p && !isOpenDoc(ctx, p.path)) {
      const where = blockId ? "find that passage" : `go to page ${n(wantPage ?? 1)}`;
      return make(kind, `Would open ${quoted(nameOf(ctx, p.path))}, then ${where}`, otherDocLines(ctx, p.path), `Would open another PDF, then ${where}`);
    }
  } else if (p && !isOpenDoc(ctx, p.path)) {
    const rec = recentOf(ctx, p.path);
    const at = wantPage ? `at page ${n(wantPage)}` : rec ? `where you left off, page ${n(rec.page)}` : "at the first page";
    return make(kind, `Would open ${quoted(nameOf(ctx, p.path))} ${at}`, otherDocLines(ctx, p.path), `Would open another PDF ${at}`);
  }
  if (ctx.status === "loading") return refuse(kind, "The PDF is still opening", ["The Reader can't tell yet where this would land."], "The PDF is still opening, so the Reader can't tell yet");
  if (ctx.status !== "ready") {
    return refuse(kind, kind === "open" ? "No PDF to open" : "No PDF is open", [kind === "open" ? "Give the path of a PDF in this workspace." : "Open a PDF first, or give its path."], kind === "open" ? "Give the path of a PDF to open" : "No PDF is open, so there is nowhere to go");
  }
  // The action checks any explicit page before resolving a passage, even when both are given.
  if (wantPage !== null && wantPage > ctx.pages) {
    return badPage(`This PDF has ${plural(ctx.pages, "page", "pages")}. Give a page from 1 to ${n(ctx.pages)}.`);
  }
  let page = wantPage;
  const blockId = kind === "goto" ? str(ask.input.blockId) : "";
  if (blockId) {
    if (!ctx.model) {
      return refuse(kind, ctx.textless ? "This PDF has no passages" : "The Reader is still reading the text", [ctx.textless ? "It has no selectable text, so a passage id can't point into it." : `It has read ${n(ctx.extracted)} of ${n(ctx.pages)} pages, so it can't tell where that passage is yet.`],
        ctx.textless ? "This PDF has no selectable text, so there are no passages" : "The Reader is still reading the text, so it can't place that passage");
    }
    const block = ctx.model.blocks.find((b) => b.id === blockId);
    if (!block) return refuse(kind, "The Reader would refuse this", ["That passage id is not in this PDF. Use one from a search."], "That passage id is not in this PDF");
    page = block.page;
  }
  if (kind === "open" && !page) {
    return make(kind, `${quoted(ctx.title || ctx.name)} is already open`, [`It would stay on ${pageWords(ctx, ctx.page)} of ${n(ctx.pages)}.`], `This PDF is already open, on page ${n(ctx.page)}`, { refused: true });
  }
  const to = page ?? 1;
  if (to === ctx.page) {
    return make(kind, `You are already on ${pageWords(ctx, to)}`, [...(blockId ? ["It would scroll to the passage on it."] : []), ...placeLines(ctx, to)], `You are already on page ${n(to)} of ${n(ctx.pages)}`, { page: to });
  }
  const label = `Would go to page ${n(to)} of ${n(ctx.pages)}, from page ${n(ctx.page)}`;
  return make(kind, `Would go to ${pageWords(ctx, to)} of ${n(ctx.pages)}`, [`From ${pageWords(ctx, ctx.page)}. Your place moves with it.`, ...placeLines(ctx, to)], label, { page: to });
}

/** A search's count, kept for the last model and words asked, so arrowing back and forth does not search the book again. */
let lastSearch: { model: ReadingModel; q: string; out: ReturnType<typeof searchModel> } | null = null;
function searchOnce(model: ReadingModel, q: string) {
  if (lastSearch?.model === model && lastSearch.q === q) return lastSearch.out;
  const out = searchModel(model, q, 500);
  lastSearch = { model, q, out };
  return out;
}

function searchRun(ask: DryAsk, ctx: ReaderDryContext): Out {
  const p = pathOf(ask.input.path);
  if (p && "problem" in p) return refuse("search", "The Reader would refuse this", [p.problem], "The Reader would refuse this path");
  const q = str(ask.input.query).trim();
  if (!q) return refuse("search", "Nothing to search for yet", ["Type a word or phrase."], "Type a word or phrase to search for");
  if (p && !isOpenDoc(ctx, p.path)) {
    return make("search", `Would open ${quoted(nameOf(ctx, p.path))} and search it for ${quoted(q)}`, ["The Reader can't count its matches until it has read it.", ...otherDocLines(ctx, p.path)], "Would open another PDF and search it");
  }
  if (ctx.status !== "ready") return refuse("search", "No PDF is open", ["Open a PDF first, or give its path."], "No PDF is open, so there is nothing to search");
  if (!ctx.model) {
    return ctx.textless
      ? refuse("search", "This PDF has no selectable text", ["It looks like a scan, and the Reader does not run OCR, so a search would find nothing."], "This PDF has no selectable text, so a search finds nothing")
      : refuse("search", "The Reader is still reading the text", [`It has read ${n(ctx.extracted)} of ${n(ctx.pages)} pages. The search waits for the rest.`], "The Reader is still reading the text, so it can't count matches yet");
  }
  const found = searchOnce(ctx.model, q);
  if (!found.total) return make("search", `No matches for ${quoted(q)}`, ["Searching ignores case and accents."], `No matches for “${short(q, 40)}” in this PDF`);
  const pages = new Set(found.hits.map((h) => h.page)).size;
  const onPages = found.truncated ? `on at least ${plural(pages, "page", "pages")}` : `on ${plural(pages, "page", "pages")}`;
  const hits = found.hits.slice(0, HITS_SHOWN).map((h) => ({ page: h.page, label: h.label, snippet: short(h.snippet, 110) }));
  const more = found.total > hits.length ? `${plural(found.total - hits.length, "more match", "more matches")} after these.` : "";
  return make("search", `${plural(found.total, "match", "matches")} for ${quoted(q)} ${onPages}`, ["Nothing moves: the answer lists them.", more],
    fitLabel(`${plural(found.total, "match", "matches")} for “${short(q, 40)}” ${onPages}`, `${plural(found.total, "match", "matches")} ${onPages}`), { hits, page: hits[0]?.page ?? null });
}

function viewRun(ctx: ReaderDryContext): Out {
  const to = ctx.view === "reflow" ? "page" : "reflow";
  const detail: string[] = [];
  if (ctx.prefs.view === "auto") detail.push("The view stops following the pane's width and stays this way for every PDF.");
  else detail.push("It is saved, so every PDF opens this way.");
  if (to === "reflow") {
    if (ctx.status === "ready" && ctx.textless) detail.push("This PDF has no selectable text, so the reading view would have nothing to show.");
    else if (ctx.status === "ready" && !ctx.model) detail.push("The Reader is still reading the text, so it would show what it has so far.");
    detail.push(ctx.status === "ready" ? `Text at ${ctx.prefs.fontPx}px, on page ${n(ctx.page)}.` : `Text at ${ctx.prefs.fontPx}px.`);
    return make("view", "Would switch to the reading view", detail, "Would switch to the reading view, text only");
  }
  if (ctx.status === "ready") detail.push(`${ctx.prefs.fit === "actual" ? "Pages at actual size" : `Pages fit to the ${ctx.prefs.fit}`}, on page ${n(ctx.page)}.`);
  return make("view", "Would switch back to the pages", detail, "Would switch back to the pages");
}

function forgetRun(ask: DryAsk, ctx: ReaderDryContext): Out {
  const p = pathOf(ask.input.path);
  if (!p) return refuse("forget", "Nothing to forget yet", ["Give the path of a recent PDF."], "Give the path of a recent PDF to forget");
  if ("problem" in p) return refuse("forget", "The Reader would refuse this", [p.problem], "The Reader would refuse this path");
  const rec = recentOf(ctx, p.path);
  if (!rec) return refuse("forget", `${quoted(basename(p.path))} is not in your recent PDFs`, ["Nothing would change. The list is as the Reader last read it."], "That PDF is not in your recent PDFs, so nothing would change");
  const open = isOpenDoc(ctx, p.path);
  return make("forget", `Would remove ${quoted(rec.title || basename(p.path))} from your recent PDFs`, [
    `Its place, page ${n(rec.page)} of ${n(rec.pages)}, is forgotten too. The file itself stays where it is.`,
    open ? "It is open now, so turning a page brings it back to the list." : "",
  ], open ? "Would forget the open PDF until you turn a page" : "Would remove one PDF from your recent list; the file stays");
}

const MODE_WORDS: Record<Prefs["mode"], string> = { auto: "follow Mini's theme", light: "light", dark: "dark", sepia: "sepia" };
const VIEW_WORDS: Record<Prefs["view"], string> = { auto: "pages, or reading view in a narrow pane", page: "pages", reflow: "reading view" };
const FIT_WORDS: Record<Prefs["fit"], string> = { width: "fit the width", page: "fit the page", actual: "actual size" };
const SCROLL_WORDS: Record<Prefs["scroll"], string> = { vertical: "down", horizontal: "across", page: "one page at a time" };
const SPREAD_WORDS: Record<Prefs["spread"], string> = { none: "one page", two: "two pages", cover: "two pages after the cover" };
const TOOL_WORDS: Record<Prefs["tool"], string> = { select: "select text", hand: "hand" };

/** Each preference that would change, in words, in a fixed order. */
export function prefChanges(from: Prefs, to: Prefs): string[] {
  const out: string[] = [];
  if (from.mode !== to.mode) out.push(`Reading mode: ${MODE_WORDS[to.mode]}`);
  if (from.hdr !== to.hdr) out.push(`Extra contrast: ${to.hdr ? "on" : "off"}`);
  if (from.view !== to.view) out.push(`View: ${VIEW_WORDS[to.view]}`);
  if (from.fontPx !== to.fontPx) out.push(`Text size: ${to.fontPx}px`);
  if (from.lineHeight !== to.lineHeight) out.push(`Line spacing: ${to.lineHeight}`);
  if (from.zoom !== to.zoom) out.push(`Zoom: ${Math.round(to.zoom * 100)}%`);
  if (from.fit !== to.fit) out.push(`Size: ${FIT_WORDS[to.fit]}`);
  if (from.scroll !== to.scroll) out.push(`Scroll: ${SCROLL_WORDS[to.scroll]}`);
  if (from.spread !== to.spread) out.push(`Spread: ${SPREAD_WORDS[to.spread]}`);
  if (from.tool !== to.tool) out.push(`Tool: ${TOOL_WORDS[to.tool]}`);
  return out;
}

function prefsRun(ask: DryAsk, ctx: ReaderDryContext): Out {
  const to = cleanPrefs(ask.input, ctx.prefs);
  const changes = prefChanges(ctx.prefs, to);
  if (!changes.length) return refuse("prefs", "Nothing would change", ["These are already your reading preferences."], "These are already your reading preferences");
  const clamped = Object.entries(ask.input).some(([k, v]) => typeof v === "number" && k in to && (to as unknown as Record<string, unknown>)[k] !== v && !(k === "zoom" && Math.abs(to.zoom - v) < 0.005));
  const lines = [`${changes.join(". ")}.`];
  if (clamped) lines.push("A number out of range is kept to the nearest one the Reader allows.");
  // The open view reads preferences once, when it starts, and saves its whole set on its next change (`change` in App.tsx).
  lines.push("Saved for every PDF, but this pane keeps its look until the Reader opens again, and a change made here first puts the old ones back.");
  return make("prefs", `Would save ${plural(changes.length, "reading preference", "reading preferences")}`, lines,
    fitLabel(`Would save: ${changes.join(", ")}`, `Would save ${plural(changes.length, "reading preference", "reading preferences")} for every PDF`));
}

/**
 * What the Reader would show for `ask`, and one plain sentence for the bar, or null when there is nothing to draw: an action
 * the Reader does not dry-run (its reads, the picker, the find bar, widgets).
 */
export function readerDryRun(ask: DryAsk, ctx: ReaderDryContext): Out | null {
  const kind = ACTIONS[ask.action];
  if (!kind) return null;
  switch (kind) {
    case "goto": case "open": return gotoRun(ask, ctx, kind);
    case "search": return searchRun(ask, ctx);
    case "view": return viewRun(ctx);
    case "forget": return forgetRun(ask, ctx);
    case "prefs": return prefsRun(ask, ctx);
  }
}
