// What the Reader hands Notes: "Save selection / page to Notes" and "Save PDF to Notes" open Notes' capture sheet (the person
// chooses what is kept and presses Save there; nothing is saved by the hand-off), and "Where you used this PDF" opens Notes'
// panel of what is kept about the open document. Pure: the view sends what these build.
//
// Every hand-off names the document by its workspace-relative path and the page on screen, so the note cites where it came
// from ("> — Source: Title · papers/a.pdf, page 3") and Notes' "Kept about this" for that document finds it. A PDF picked from
// the computer has no workspace path: it is cited by its title and page in the text, as before, and has no document to look up.
// Nothing else leaves: no file bytes, no other pages, no reading position beyond the page, no review.
import { parseSource, type SourceRef } from "@mini/sdk";

export const NOTES_APP = "dev.mini.notes";
/** Characters of a selection or a page's text handed over (Notes' sheet keeps at most 20 000 of a selection). */
export const MAX_SHARED_TEXT = 20_000;
const MAX_TITLE = 300;

/** `web`: the address on the web the PDF came from, when the Browser said so (home/home.ts). */
export interface OpenDoc { title: string; path: string; page: number; web?: string }

const where = (d: OpenDoc) => (d.path ? { path: d.path, page: d.page, ...(d.web ? { web: d.web } : {}) } : {});

/** Words for the Agent, with the address the PDF came from after them. The Agent opens nothing by itself. */
export const textWithWeb = (text: string, web: string | undefined): string => (web && text ? `${text}\n\nThis PDF came from ${web}` : text);

const REST = "\n\n(The rest was too long to send.)";
/** As much of the words as may go along. What is cut off is said where it ends, in the words other apps are sent (@mini/sdk/sendTo). */
export function upTo(text: string, most: number): string {
  if (text.length <= most) return text;
  const head = text.slice(0, most - REST.length).replace(/[\uD800-\uDBFF]$/, ""), word = head.search(/\s\S{0,60}$/);
  return `${(word > 0 ? head.slice(0, word) : head).trimEnd()}${REST}`;
}

/**
 * The `share.text` intent for "Save selection to Notes" (the selection) or "Save page to Notes" (the page's text). `citation`
 * is the Reader's own `[Title, p. N] “quote”`: it is the text only when there is nothing else to send (a page with no text
 * layer), and it leads a PDF picked from the computer, which has no path for Notes to cite. It quotes a long passage only in part, so
 * there `place`, its `[Title, p. N]`, stands before the whole passage. The button names Notes, so no other
 * app is asked about.
 */
export function shareText(d: OpenDoc, selection: string, pageText: string, citation: string, place = citation): { intent: "share.text"; to: string; data: { text: string; title: string } & Record<string, unknown> } {
  const chosen = upTo(selection.trim() || pageText.trim(), MAX_SHARED_TEXT);
  const text = d.path ? chosen || citation : selection.trim() ? (citation.endsWith("…”") ? `${place}\n\n${chosen}` : citation) : [citation, chosen].filter(Boolean).join("\n\n");
  const title = d.title.slice(0, MAX_TITLE);
  return { intent: "share.text", to: NOTES_APP, data: { text, title, sourceTitle: title, app: "Reader", ...where(d) } };
}

/** Notes' capture view params for "Save PDF to Notes": the document itself, as a bookmark at the page on screen. Null without a path. */
export function documentCapture(d: OpenDoc): { app: string; view: "capture"; slot: "pane"; params: { capture: Record<string, unknown> } } | null {
  if (!d.path) return null;
  return { app: NOTES_APP, view: "capture", slot: "pane", params: { capture: { title: d.title.slice(0, MAX_TITLE), ...where(d), app: "Reader", prefer: "bookmark" } } };
}

/** Notes' "Kept about this" panel for the open document (subject `document`: path, page, title). Null without a path. */
export function keptAboutView(d: OpenDoc): { app: string; view: "about"; slot: "sidebar-panel"; params: { path: string; page: number; title: string } } | null {
  if (!d.path) return null;
  return { app: NOTES_APP, view: "about", slot: "sidebar-panel", params: { path: d.path, page: d.page, title: d.title.slice(0, 200) } };
}

/**
 * Where words handed to the Agent came from: this PDF at `page`, with the words when some were chosen, so the chat can open the
 * PDF at them again (docs/design/sources.md). Null for a PDF picked from the computer, which has no path to open.
 */
export const passageSource = (d: { title: string; path: string }, page: number, quote = ""): SourceRef | null =>
  (d.path ? parseSource({ kind: "document", path: d.path, page, title: d.title, quote }) : null);
