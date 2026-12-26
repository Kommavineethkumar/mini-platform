// "One note": one note the person picked, always there: its first lines, its open to-dos to tick, and a box that adds a line. Every row is
// the note's own words, so every row is private. Pure logic: worker.ts reads and saves.
import type { WidgetChoice, WidgetData } from "@mini/types";
import { APP_ID, TASK_LINE, kindOf, plainLine, scanLines, type Note } from "../core";
import { noteName, todosIn } from "../todos/model";
import { todosWidget } from "../todos/widget";

const TITLE = "One note";
/** The lines that lead: a few over the to-dos, more in a note that has none. */
const LEAD = 2, LEAD_ALONE = 8, TODOS = 12;
/** A glance reads the start of a long note, not all of it. */
const LEAD_TEXT = 20_000;

/** The first lines under the title that are words: no to-dos, which have rows of their own, no code and nothing that is only a mark. `headings`: a heading is a line too. */
export function leadLines(text: string, most: number, headings = true): string[] {
  const out: string[] = [];
  let title = false;
  for (const { text: raw, code } of scanLines(text.slice(0, LEAD_TEXT))) {
    if (code || !raw.trim()) continue;
    if (!title) { title = true; continue; }
    const words = TASK_LINE.test(raw) || (!headings && /^\s*#{1,6}\s/.test(raw)) ? "" : plainLine(raw);
    if (words) out.push(words.length > 160 ? `${words.slice(0, 159).trimEnd()}…` : words);
    if (out.length >= most) break;
  }
  return out;
}

/** A line typed into the card goes at the end of the note, written as the one it follows: a to-do after to-dos, an item after items. */
export function lineLike(text: string, words: string): string {
  const last = text.split(/\r?\n/).filter((l) => l.trim()).at(-1) ?? "", inCode = scanLines(text).filter((l) => l.text.trim()).at(-1)?.code;
  // The first line is the note's title, whatever it looks like, and what was typed as a list item is one already.
  if (inCode || last === text.trim() || /^\s*(?:[-*+]|\d+[.)])\s/.test(words)) return words;
  if (TASK_LINE.test(last)) return `${last.replace(/^(\s*(?:[-*+]|\d{1,9}[.)])\s+)\[.*$/, "$1")}[ ] ${words}`;
  const item = /^(\s*)([-*+]|(\d{1,8})([.)]))(\s+)\S/.exec(last);
  return item ? `${item[1]}${item[3] ? `${Number(item[3]) + 1}${item[4]}` : item[2]}${item[5]}${words}` : words;
}

/** `note`: the one chosen, while it is there to read. `asked`: one was chosen, so without it that one is gone. */
export function oneNoteWidget(note: Pick<Note, "id" | "text" | "kind" | "updatedAt"> | null, asked: boolean, today: string, now = Date.now()): WidgetData {
  if (!note) {
    return {
      kind: "empty", title: TITLE, updatedAt: now, empty: { text: "Choose a note, and it stays in view here, with its to-dos to tick." },
      chosen: { ask: "note", ...(asked ? { gone: "note" } : {}) }, glance: { text: "No note chosen", icon: "note" },
    };
  }
  const title = noteName(note.text), open = { app: APP_ID, view: "main", params: { noteId: note.id } };
  const todos = todosIn([note], today), due = todos.filter((t) => t.due !== null && t.due <= today).length;
  // The rows of "To-dos in notes", with the same tick, dates and "Move to tomorrow".
  const ticks = todosWidget(todos, today, { limit: TODOS, now, note: { id: note.id, title } }).items ?? [];
  const lead = leadLines(note.text, ticks.length ? LEAD : LEAD_ALONE, !ticks.length).map((line, i) => ({ id: `line-${i}`, title: line, private: true, open }));
  // A recipe or a notebook is run, and a transcript is what was said: a line at its end would change what it is.
  const kind = kindOf(note), writes = kind === "note" || kind === "clip" || kind === "bookmark";
  const add = writes ? { add: { id: "notes.line.add.v1", label: "Add a line", field: "text", placeholder: "Add a line", input: { id: note.id }, done: "Added to the note" } } : {};
  const count = `${todos.length} open to-do${todos.length === 1 ? "" : "s"}`;
  const base = { title: TITLE, updatedAt: now, chosen: { text: title }, ...add, glance: due ? { text: `${due} due, ${todos.length} open`, icon: "check", tint: "warn" as const } : { text: todos.length ? count : "Your note", icon: todos.length ? "check" : "note" } };
  if (!lead.length && !ticks.length) return { ...base, kind: "empty", empty: { text: writes ? "Only a title so far. Add a line below." : "Nothing to read here yet." }, footer: { text: "Open the note", open } };
  return { ...base, kind: "list", value: "", subtitle: todos.length ? (due ? `${count}, ${due} due` : count) : "Your note", items: [...lead, ...ticks], footer: { text: "Open the note", open } };
}

/** What "Choose what it shows…" offers: the pinned ones first, then the ones edited last. */
export const oneNoteChoices = (notes: readonly Pick<Note, "id" | "text" | "pinned">[]): WidgetChoice[] =>
  [...notes.filter((n) => n.pinned), ...notes.filter((n) => !n.pinned)].map((n) => ({ value: n.id, label: noteName(n.text), ...(n.pinned ? { hint: "Pinned" } : {}) }));
