// Commands add-ons put in the More menu (the `editor.command` point in manifest.json; pure). An add-on is handed the text the person
// is working on, the selection when there is one and otherwise the whole file, and sends back the text to put in its place, a line
// to show, or both. It never sees the rest of the folder and writes nothing: the change is one undo step in the open file, and the
// person saves. What comes back is somebody else's, so nothing of it is trusted before `answerOf` has read it.
import type { AddOnMenuItem } from "@mini/types/extensionPoints";

export const COMMAND_POINT = "editor.command";
/** The most add-on rows shown in the More menu itself; with more, one row opens the list, so the menu stays short. */
export const ROWS_INLINE = 3;
/** The longest line an add-on can show. */
export const MESSAGE_MAX = 200;
/** The largest text an answer can put in a file: the Editor opens files up to 2 MB. */
export const ANSWER_MAX_CHARS = 2 * 1024 * 1024;

/** What an add-on's action gets. */
export interface CommandInput {
  /** The selection, or the whole file with nothing selected. */
  text: string;
  scope: "selection" | "file";
  /** The file's name, without its folder. */
  name: string;
  /** For example `ts` or `json`; empty for plain text. */
  language: string;
}

export function inputFor(doc: string, sel: { from: number; to: number }, name: string, language: string | null | undefined): CommandInput {
  const selected = sel.to > sel.from;
  return { text: selected ? doc.slice(sel.from, sel.to) : doc, scope: selected ? "selection" : "file", name, language: language ?? "" };
}

/** The rows that can run now: one that needs a selection is left out while nothing is selected. */
export const rowsNow = (rows: readonly AddOnMenuItem[], selected: boolean): AddOnMenuItem[] => rows.filter((r) => r.needs !== "selection" || selected);

export type CommandAnswer = { ok: true; text?: string; message?: string } | { ok: false; reason: string };

/** Read an add-on's answer: `{text?, message?}`. Line ends become the editor's own, and a message is one short line. */
export function answerOf(output: unknown): CommandAnswer {
  const o = typeof output === "object" && output !== null && !Array.isArray(output) ? (output as Record<string, unknown>) : null;
  const text = typeof o?.text === "string" ? o.text.replace(/\r\n?/g, "\n") : undefined;
  const message = typeof o?.message === "string" ? o.message.replace(/\s+/g, " ").trim().slice(0, MESSAGE_MAX) || undefined : undefined;
  if (text === undefined && message === undefined) return { ok: false, reason: "It sent back nothing the Editor can use." };
  if (text !== undefined && text.length > ANSWER_MAX_CHARS) return { ok: false, reason: "It sent back more text than the Editor can open." };
  return { ok: true, ...(text !== undefined ? { text } : {}), ...(message ? { message } : {}) };
}

/** The whole document with `text` in place of what was handed over. */
export const placed = (doc: string, sel: { from: number; to: number }, text: string): string => (sel.to > sel.from ? doc.slice(0, sel.from) + text + doc.slice(sel.to) : text);
