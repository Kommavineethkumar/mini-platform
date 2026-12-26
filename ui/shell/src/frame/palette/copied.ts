// What was copied in another program, as something to act on in the floating launcher: save it, make a task of it, have it explained,
// and the text tools that fit it. The text is the last entry of the clipboard history Mini already keeps on this device (so nothing
// marked as a secret, nothing that reads like one, and nothing at all with "Keep clipboard history" off or while Mini is locked). It
// is offered with nothing typed only when it is new. Pure.
import type { ActionInfo } from "@mini/types";
import type { ClipboardEntry } from "../../state/desktopBridge";
import type { PaletteItem } from "../../state/rank";
import { ANSWER_ROW_ID } from "./answerHere";
import { SELECTION_MAX, cleanSelection, shortSelection, type BarSelection } from "./barRows";

export const COPIED_GROUP_KEY = "launcher:copied", COPIED_GROUP_TITLE = "What you just copied";
/** Longer ago than this, what was copied is no longer what the person has in mind. */
export const NEW_MS = 3 * 60_000;
const NOTE_CREATE = "notes.create.v1", TASK_CREATE = "teamboard.task.create.v1";

/** The last copy when it is new, as the text to act on. */
export function newCopy(copies: readonly ClipboardEntry[], now: number): ClipboardEntry | null {
  const last = copies[0];
  return last?.text.trim() && now - last.copiedAt <= NEW_MS && now >= last.copiedAt - 1000 ? last : null;
}
/** For a question about it ("explain this"): as much as the launcher takes of a selection. */
export function copySelection(copy: ClipboardEntry | null): BarSelection | null {
  const text = cleanSelection(copy?.text);
  return text ? { text, from: "another program", copied: true } : null;
}

const WORDS = ["copied", "copy", "clipboard", "paste"];
const said = (typed: string, own: readonly string[]): boolean => {
  const words = typed.toLowerCase().split(/\s+/).filter((w) => w && !["the", "a", "an", "as", "this", "it", "my", "to"].includes(w));
  return words.length > 0 && words.join("").length > 2 && words.every((w) => [...own, ...WORDS].some((x) => x.startsWith(w)));
};
/** With nothing typed all of them, else those the words name: "save as a note", "add task", "copied". */
export function copiedItems(copy: ClipboardEntry | null, typed: string, actions: readonly ActionInfo[], answers: boolean): PaletteItem[] {
  if (!copy) return [];
  const text = copy.text, short = shortSelection(text.trim().replace(/\s+/g, " "), 60), name = shortSelection(text.trim().replace(/\s+/g, " "), 32), find = (id: string) => actions.find((a) => a.id === id);
  const note = find(NOTE_CREATE), task = find(TASK_CREATE), sel = copySelection(copy);
  const rows: (PaletteItem & { own: string[] })[] = [];
  if (note) rows.push({ id: "copied:note", kind: "verb", icon: "note", title: "Save it as a note", sub: short, own: ["save", "note", "add"], data: { action: note, input: { text }, what: `Saved “${name}” as a note` } });
  if (task) rows.push({ id: "copied:task", kind: "verb", icon: "kanban", title: "Add it as a task", sub: short, own: ["add", "task", "todo"], data: { action: task, input: { title: text.replace(/\s+/g, " ").trim().slice(0, 200) }, what: `Added “${name}” as a task` } });
  // Typed, "explain" is a question of its own, with the same text (answerHere.ts).
  if (!typed.trim() && answers && sel && text.length <= SELECTION_MAX) rows.push({ id: ANSWER_ROW_ID, kind: "agent", icon: "chat", title: "Explain it here", sub: "Sends it to your AI model for a quick reply in this window", own: [], data: { question: "Explain this", selection: sel } });
  return rows.filter((r) => !typed.trim() || said(typed, r.own)).map(({ own: _own, ...r }) => r);
}
/** Whether the rows come first: with nothing typed, or for words that say what to do with it. One word may mean an app. */
export const leadsWith = (typed: string): boolean => { const t = typed.trim().toLowerCase(); return !t || /\s/.test(t) || /^(?:cop|clip)/.test(t); };
