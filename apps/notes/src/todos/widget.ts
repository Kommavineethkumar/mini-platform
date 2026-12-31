// The "To-dos in notes" widget and what its box and tick boxes do to a note's text. Pure logic: worker.ts reads and saves.
import { sayDate, SHORT_MONTHS } from "@mini/sdk/days";
import { APP_ID, closeCode, TASK_LINE, scanLines, titleOf, type UndoHint, wrongInput } from "../core";
import { addDays, dateOf, findTodo, openParam, setTodo, standsAt, withoutDate, type Todo } from "./model";
import { TODO_CHANGED, laterWords, todoChanged, type TodoWords } from "./move";

/**
 * How far the widget looks, because a glance has 50 ms to work with: the notes edited last, the text it fetches at most, and
 * the text of notes with an open box, whose every line is gone through.
 */
export const WIDGET_NOTES = 200;
export const WIDGET_TEXT = 600_000;
export const WIDGET_LINES_TEXT = 120_000;
/** Longer lines are shown cut short and are ticked in their note: a widget's button does not carry a page of text. */
const TICK_MOST = 500;
/** And the move, whose button carries the words twice. */
const MOVE_MOST = 200;

export { TODO_CHANGED };
/** Storage key of the note the widget's box writes to: `{ id }`. */
export const TODO_NOTE_KEY = "todos.note";

export interface TodoTick { id: string; line: number; text: string; done?: boolean }

export interface TodosWidget {
  kind: "list" | "empty"; title: string; updatedAt: number; value?: number; subtitle?: string;
  glance: { text: string; icon: string; tint?: "warn" };
  items?: {
    id: string; title: string; subtitle?: string; tint?: "warn" | "danger"; icon: string; private: true;
    open: { app: string; view: string; params: { noteId: string; todo?: string } };
    action?: { id: string; label: string; icon: "check"; input: TodoTick; done: string; undo: { id: string; input: TodoTick } };
    more?: { id: string; label: string; hint: string; icon: string; input: TodoWords; done: string }[];
  }[];
  empty?: { text: string };
  add: { id: string; label: string; field: string; day: string; placeholder: string; done: string; input?: { id: string } };
  /** The one note it was chosen to show, by its title, or that this note is gone. Mini shows it only where the widget shows in full. */
  chosen?: { text?: string; gone?: string };
}

/** A day in a few letters: tomorrow, 29 Dec, 3 Jan 2028, or Dec 29 where the person writes it so. */
function dayLabel(day: string, today: string): string {
  if (day === addDays(today, 1)) return "tomorrow";
  const d = dateOf(day);
  return sayDate(d.getDate(), SHORT_MONTHS[d.getMonth()] ?? "", day.slice(0, 4) === today.slice(0, 4) || day <= addDays(today, 183) ? undefined : d.getFullYear());
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "Mon 28 Dec": the day itself, beside "next week". */
const weekdayLabel = (day: string): string => { const d = dateOf(day); return sayDate(d.getDate(), SHORT_MONTHS[d.getMonth()] ?? "", undefined, WEEKDAYS[d.getDay()]); };

/** How late something is, in the words every widget uses (developer/widgets.md): "Overdue 3 days", "Overdue 2 weeks". */
const overdue = (days: number): string => { const [n, one] = days < 14 ? [days, "day"] : days < 60 ? [Math.floor(days / 7), "week"] : [Math.floor(days / 30), "month"]; return `Overdue ${n} ${one}${n === 1 ? "" : "s"}`; };

/** Today's first, so that a pile of old ones never hides them; then what is overdue, latest first; then what is ahead; then the rest as the notes come. */
const rank = (t: Todo, today: string): number => (t.due === null ? 3 : t.due === today ? 0 : t.due < today ? 1 : 2);
export function byUrgency(todos: readonly Todo[], today: string): Todo[] {
  return todos.map((t, at) => ({ t, at, r: rank(t, today) }))
    .sort((a, b) => a.r - b.r || (a.r === 1 ? (b.t.due ?? "").localeCompare(a.t.due ?? "") : (a.t.due ?? "").localeCompare(b.t.due ?? "")) || a.at - b.at)
    .map((x) => x.t);
}

/**
 * "Not now" for a to-do that is due: its date in the note becomes tomorrow's or next week's Monday. The new words are written out here,
 * so a press changes the line that was shown or, when the note says something else by now, nothing. The answer has the way back.
 */
function moves(t: Todo, today: string): NonNullable<TodosWidget["items"]>[number]["more"] {
  if (t.text.length > MOVE_MOST) return undefined;
  const out = laterWords(t, today).map(({ day, name, words }) => ({ id: "notes.todo.reword.v1", label: `Move to ${name}`, hint: weekdayLabel(day), icon: "cal", input: { id: t.noteId, line: t.line, text: t.text, words }, done: `Moved to ${name}` }));
  return out.length ? out : undefined;
}

/** What "Choose what it shows…" offers: the notes that have open to-dos, in the order they were read, and how many each has. */
export function noteChoices(todos: readonly Todo[]): { value: string; label: string; hint: string }[] {
  const found = new Map<string, { label: string; n: number }>();
  for (const t of todos) { const at = found.get(t.noteId); if (at) at.n++; else found.set(t.noteId, { label: t.note, n: 1 }); }
  return [...found].slice(0, 100).map(([value, { label, n }]) => ({ value, label, hint: `${n} open` }));
}

/**
 * `todos` come from the notes read, newest note first. `more`: there are notes or text the widget did not get to. `note`: the one note
 * that was chosen, whose to-dos these are; what is added goes there. `gone`: it was chosen and is not there, so these are every note's.
 */
export function todosWidget(todos: readonly Todo[], today: string, { limit = 8, more = false, now = Date.now(), note, gone = false }: { limit?: number; more?: boolean; now?: number; note?: { id: string; title: string }; gone?: boolean } = {}): TodosWidget {
  const w = drawTodos(todos, today, { limit, more, now, note });
  const chosen = note ? { text: note.title } : gone ? { gone: "note" } : undefined;
  return chosen ? { ...w, chosen } : w;
}

function drawTodos(todos: readonly Todo[], today: string, { limit, more, now, note }: { limit: number; more: boolean; now: number; note?: { id: string; title: string } }): TodosWidget {
  const title = "To-dos in notes";
  const add = note ? { id: "notes.todo.add.v1", label: "Add a to-do", field: "text", day: "day", placeholder: "Add a to-do", input: { id: note.id }, done: "Added to the note" } : { id: "notes.todo.add.v1", label: "Add a to-do", field: "text", day: "day", placeholder: "Add a to-do", done: "Added to your To-dos note" };
  if (!todos.length) {
    return { kind: "empty", title, updatedAt: now, glance: { text: "No open to-dos", icon: "check" }, add,
      empty: { text: note ? "No open to-dos in this note." : more ? "No open to-dos in the notes you edited last." : "No open to-dos in your notes. Add one, or start a line in a note with “- [ ]”." } };
  }
  const due = todos.filter((t) => t.due !== null && t.due <= today).length;
  const count = `${todos.length}${more ? "+" : ""}`;
  const items = byUrgency(todos, today).slice(0, limit).map((t) => {
    const words = t.due ? withoutDate(t.shown, t.due, today) : t.shown;
    const late = t.due !== null && t.due < today;
    // The day leads the second line, not a badge: beside a badge a narrow card has no room for the words themselves.
    const when = t.due === null ? "" : late ? overdue(Math.round((Date.parse(today) - Date.parse(t.due)) / 86_400_000)) : t.due === today ? "Due today" : `Due ${dayLabel(t.due, today)}`;
    const input = { id: t.noteId, line: t.line, text: t.text };
    const short = t.text.length <= TICK_MOST, more = moves(t, today);
    const from = [when, note || t.note === t.shown ? "" : t.note.slice(0, 80)].filter(Boolean).join(" · ");
    return {
      id: `${t.noteId}:${t.line}`, title: words.slice(0, 160), ...(from ? { subtitle: from } : {}), icon: "note", private: true as const,
      ...(late ? { tint: "danger" as const } : t.due === today ? { tint: "warn" as const } : {}),
      open: { app: APP_ID, view: "main", params: { noteId: t.noteId, ...(short ? { todo: openParam(t) } : {}) } },
      ...(short ? { action: { id: "notes.todo.set.v1", label: "Mark done", icon: "check" as const, input: { ...input, done: true }, done: "Marked done", undo: { id: "notes.todo.set.v1", input: { ...input, done: false } } } } : {}),
      ...(more ? { more } : {}),
    };
  });
  return {
    kind: "list", title, updatedAt: now, value: todos.length, subtitle: due ? `to-dos, ${due} due` : todos.length === 1 ? "to-do" : "to-dos",
    glance: due ? { text: `${due} due, ${count} open`, icon: "check", tint: "warn" } : { text: `${count} open to-do${todos.length === 1 ? "" : "s"}`, icon: "check" },
    items, add,
  };
}

/** The note's text with the to-do ticked (or open again), or the reason it was left alone. */
export function tickIn(text: string, input: TodoTick): string {
  if (!Number.isSafeInteger(input?.line) || input.line < 0) throw wrongInput('"line" must be a line number, 0 for the first');
  if (typeof input.text !== "string" || !input.text) throw wrongInput('"text" must be the words after the box');
  const todo = { line: input.line, text: input.text }, done = input.done !== false;
  const next = standsAt(text, todo, done) ? null : setTodo(text, todo, done);
  if (!next) throw todoChanged();
  return next.text;
}

export const undoTick = (input: TodoTick, note: string): UndoHint =>
  ({ action: "notes.todo.set.v1", input: { id: input.id, line: input.line, text: input.text, done: input.done === false }, title: `${input.done === false ? "Tick" : "Untick"} a to-do in “${titleOf(note)}”` });

/** What was typed, as the words of one to-do: one line, without a box or bullet typed with it. */
export function todoWords(v: unknown): string {
  if (typeof v !== "string") throw wrongInput('"text" must be a string');
  const words = v.replace(/\s+/g, " ").trim().replace(/^(?:[-*+] )?(?:\[[ xX]?\] ?)?/, "").trim();
  if (!words) throw wrongInput("Write what there is to do.");
  if (words.length > 2000) throw wrongInput("That is too long for one to-do. Write it as a note.");
  return words;
}

/** A note with one more to-do, after the last one it has and what is indented under that, else at its end. */
export function withTodo(text: string, words: string): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/), scan = scanLines(text);
  let last = -1;
  scan.forEach((l, i) => { if (!l.code && TASK_LINE.test(l.text)) last = i; });
  // What is written indented under it is part of it, and stays with it; so is code that begins there, to its end.
  while (last >= 0 && (/^\s+\S/.test(lines[last + 1] ?? "") || (scan[last]?.code && scan[last + 1]?.code))) last++;
  // Code that was never ended goes on to the end of the note: a to-do in there would be none.
  if (last >= 0 && last === lines.length - 1) { const ended = closeCode(text); if (ended !== text) return `${ended}${eol}- [ ] ${words}`; }
  if (last >= 0) { lines.splice(last + 1, 0, `- [ ] ${words}`); return lines.join(eol); }
  const body = closeCode(text.replace(/\s+$/, ""));
  return `${body}${body ? `${eol}${eol}` : ""}- [ ] ${words}`;
}
export const newTodoNote = (words: string): string => `To-dos\n\n- [ ] ${words}`;

/** `made`: the note was made for this to-do. */
export interface TodoRemove { id: string; line: number; text: string; made?: boolean }
/** The note's text without one open to-do, found by its words, or the reason it was left alone. `bare`: nothing but the title of a note made for it is left. */
export function withoutTodo(text: string, input: TodoRemove): { text: string; bare: boolean } {
  if (!Number.isSafeInteger(input?.line) || input.line < 0) throw wrongInput('"line" must be a line number, 0 for the first');
  if (typeof input.text !== "string" || !input.text) throw wrongInput('"text" must be the words after the box');
  const line = findTodo(text, { line: input.line, text: input.text }, false);
  if (line < 0) throw todoChanged();
  const eol = text.includes("\r\n") ? "\r\n" : "\n", lines = text.split(/\r?\n/);
  // Added at the end of a note with no to-dos it has an empty line before it, which goes too. Elsewhere only the line goes.
  const last = lines.slice(line + 1).every((l) => !l.trim()) && line > 0 && !lines[line - 1]?.trim();
  lines.splice(line, 1);
  const next = last ? lines.join(eol).replace(/\s+$/, "") : lines.join(eol);
  return { text: next, bare: input.made === true && next === "To-dos" };
}
/**
 * How a to-do that `notes.todo.add.v1` wrote is taken out again: that line alone, so several added in a row can each go, and what was
 * written elsewhere in the note since stays. It is the last one with these words.
 */
export const undoTodo = (note: { id: string; text: string }, words: string, made = false): UndoHint =>
  ({ action: "notes.todo.remove.v1", input: { id: note.id, line: findTodo(note.text, { line: note.text.length, text: words }, false), text: words, ...(made ? { made } : {}) }, title: `Take the to-do out of “${titleOf(note.text)}”` });
