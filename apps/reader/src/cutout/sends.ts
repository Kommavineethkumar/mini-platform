// "Cut out a figure" (Labs, `labsCutOut`): what leaves the Reader with a cut, and only on the person's press. Files alone writes to
// the workspace, so the picture goes to it first (`files.picture.keep.v1`, its Pictures folder on this computer). Notes then opens its
// own "Save to Notes" sheet on that picture, its caption, and the PDF's title, path and page: Notes writes the source under the note
// from these, and "Open in Reader" there comes back. Never the PDF's bytes, the words of the page or any other page.
import { mini } from "@mini/sdk";
import { line, rec } from "../neighbours/client";
import { NOTES_APP } from "../notesHandoff";
import type { Box } from "./box";
import type { Picture } from "./picture";

export const FILES_PICTURE = "files.picture.keep.v1";
export const MAX_CAPTION = 300, MAX_TITLE = 300;

/** The PDF as the notes name it. `path` is "" for one from the computer, or one that belongs to a workspace that was left. */
export interface CutDoc { title: string; path: string; web?: string }
export interface Cut {
  id: string;
  page: number;
  /** The number printed on the page, where the PDF says it. */
  label: string;
  box: Box;
  /** The caption found on the page, "" for a cut that has none. */
  found: string;
  /** As the person left it. */
  caption: string;
  picture: Picture;
  /** Where Files kept it, once it has. */
  kept?: string;
}

const cleaned = (s: string) => line(s, MAX_CAPTION);
/** What a cut with no caption of its own is called. */
export const fromLine = (title: string, label: string): string => cleaned(`From “${line(title, 120)}”, p. ${line(label, 20)}`);
/** The caption, when it says more than the source line under it will. */
const said = (c: Cut, doc: CutDoc): string => { const t = cleaned(c.caption); return t === fromLine(doc.title, c.label) ? "" : t; };
/** What the picture is called: its caption's first words, or the PDF and the page. */
export function pictureName(c: Cut, doc: CutDoc): string {
  const t = said(c, doc);
  if (!t) return `${line(doc.title, 80) || "PDF"}, p. ${c.label}`;
  const short = t.length > 80 ? t.slice(0, 80).replace(/\s+\S*$/, "") : t;
  return short.replace(/[\s.:;,–—-]+$/, "") || "Figure";
}

export function base64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
/** Exactly what Files is given. */
export const keepInput = (c: Cut, doc: CutDoc) => ({ name: pictureName(c, doc), mediaType: "image/png" as const, data: base64(c.picture.bytes) });

/** A kept picture as a line of Markdown, with what would end its address early written out, as Notes writes it. */
const shown = (label: string, path: string): string =>
  `![${label.replace(/[[\]\r\n]+/g, " ").replace(/\s+/g, " ").trim()}](${path.replace(/[\s%()<>[\]#?"`|]/g, (ch) => (ch === "(" ? "%28" : ch === ")" ? "%29" : encodeURIComponent(ch)))})`;

/** Words as Notes shows them. A caption can hold marks that begin a link or a tag there, and Notes has no way to write a mark that
 *  means itself, so a word joiner, which nobody sees, goes after it (as in the Browser's guides, apps/browser/src/guide/out.ts). */
const inNote = (s: string): string => s.replace(/[*_`~#[]/g, "$&\u2060").replace(/\]\(/g, "]\u2060(").replace(/:\/\//g, ":\u2060//");

/**
 * Notes' "Save to Notes" sheet for cuts Files has kept; null when one of them is not. Words found on the page go as the quote they
 * are, and the person's own as their text. With several, the pictures and captions are the text, and the source is the first one's page.
 */
export function noteView(cuts: readonly Cut[], doc: CutDoc) {
  const [first] = cuts;
  if (!first || !cuts.every((c) => c.kept)) return null;
  const title = line(doc.title, MAX_TITLE), one = cuts.length === 1, words = said(first, doc);
  // Without a path Notes has no page to cite, so the title says it.
  const where = doc.path ? { title, path: doc.path, page: first.page, ...(doc.web ? { web: doc.web } : {}) } : { title: one ? `${title}, p. ${first.label}` : title };
  const what = one
    ? { picture: { path: first.kept as string, title: pictureName(first, doc) }, ...(!words ? {} : words === cleaned(first.found) ? { selection: words } : { text: inNote(words) }) }
    : { text: cuts.map((c) => {
      const t = said(c, doc), p = `p. ${c.label}`;
      return `${shown(pictureName(c, doc), c.kept as string)}\n\n${t && t === cleaned(c.found) ? "> " : ""}${t ? `${inNote(t)} (${p})` : p}`;
    }).join("\n\n"), prefer: "page" as const };
  return { app: NOTES_APP, view: "capture", slot: "pane" as const, params: { capture: { ...where, app: "Reader", ...what } } };
}

// ---------------------------------------------------------------- the calls

type Answer = { status: "ok"; output: unknown } | { status: "pending"; request?: string } | { status: "denied"; error?: Failure };
interface Failure { code?: string; message?: string; detail?: { reason?: string; detail?: { reason?: string } } }

/** The workspace has no folder on this computer for Files to write to. */
export const noFolder = (e: unknown): boolean => { const { detail } = (e ?? {}) as Failure; return (detail?.reason ?? detail?.detail?.reason) === "no_workspace_folder"; };
/** Why Files did not keep the picture. Never the host's own words for a program. */
export function keepProblem(e: unknown): string {
  const { code, message = "" } = (e ?? {}) as Failure, start = "The picture could not be kept in your files.";
  if (code === "capability_not_granted" || code === "capability_not_declared") return `${start} Reader needs permission to hand it to Files. Review its access in app settings.`;
  if (code === "not_found" && /installed app|no action/i.test(message)) return `${start} The Files app is not installed, is switched off or needs an update.`;
  if (noFolder(e)) return `${start} This workspace has no folder on this computer.`;
  if (code === "denied_by_rule") return `${start} One of your rules blocks it. You can change it in Settings, under Trust.`;
  if (code === "request_denied") return `${start} You said no to it.`;
  if (code === "request_expired" || code === "timeout") return `${start} Nobody answered in time.`;
  return start;
}

/** Hands Files a picture and answers the path it was kept at. It goes by the capability, as Files asks: `mini.call` takes 2 MB in
 *  all. Where the person's own rules ask for an OK, it waits for that. */
export async function keepPicture(input: ReturnType<typeof keepInput>): Promise<string> {
  for (;;) {
    const r = await mini.cap<Answer>("actions.invoke", "invoke", { action: FILES_PICTURE, input, waitMs: 0 });
    if (r.status === "ok") {
      const path = rec(r.output).path;
      if (typeof path !== "string" || !path || path.length > 1000) throw new Error("Files answered without a path");
      return path;
    }
    if (r.status === "denied") throw r.error ?? { code: "request_denied" };
    if (!r.request) throw { code: "timeout" };
    let state = "pending";
    while (state === "pending") state = (await mini.cap<{ status: string }>("actions.invoke", "wait", { request: r.request, timeoutMs: 25_000 })).status;
    if (state !== "allowed") throw { code: state === "denied" ? "request_denied" : "request_expired" };
  }
}

/** Puts the picture on the clipboard. False when this window may not. */
export async function copyPicture(p: Picture): Promise<boolean> {
  try {
    if (typeof ClipboardItem === "undefined" || typeof navigator.clipboard?.write !== "function") return false;
    await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([p.bytes], { type: "image/png" }) })]);
    return true;
  } catch { return false; }
}
