// The actions behind the days' notes for the agent, other apps and the home widget: write something on a day, read the days back,
// and the "Journal" widget. The same day book as the view's (model.ts), so whoever makes a day's note first, everybody finds it.
// Pure over what worker.ts hands in: the notes are read and saved by Notes' own actions, with their rules and their Undo.
import type { WidgetData } from "@mini/types";
import { MONTHS, sayDate } from "@mini/sdk/days";
import { APP_ID, isTrashed, titleOf, view, type Note, type UndoHint } from "../core";
import { lineOf } from "../lookback/model";
import { readDay, wrote, type Day } from "./days";
import { dateOf, dayBook, dayBookOver, dayNotes, dayOf, dayOfTitle, dayTitle, daysBetween, type DayBook } from "./model";

const refuse = (message: string, code = "invalid_input"): Error => Object.assign(new Error(message), { code });

export interface DayAddInput { text: string; day?: string; expectedWorkspace?: string }
export interface DayAddOutput { id: string; day: string; created: boolean; note: Note & { title: string }; undo?: UndoHint }
export interface DaysListInput { from?: string; to?: string; expectedWorkspace?: string }
export interface DaySaid { id: string; day: string; title: string; words: number; mood?: string; line?: string; text: string }
export interface DaysListOutput { days: DaySaid[]; more: boolean }

/** What worker.ts gives: storage of the day book and Notes' own actions. */
export interface DayStore {
  book: () => Promise<unknown>;
  /** Write the book, only while it still is as `was`; false when somebody changed it since. */
  writeBook: (was: unknown, next: unknown) => Promise<boolean>;
  read: (ids: string[]) => Promise<Map<string, Note>>;
  /** Every note that is not in Trash, for a day whose note the book has lost. */
  all: () => Promise<readonly Note[]>;
  append: (id: string, text: string) => Promise<{ note: Note & { title: string }; undo?: UndoHint | null }>;
  /** Make a day's note; null when somebody else is making this day's at the same moment. */
  create: (day: string, text: string) => Promise<{ id: string; note: Note & { title: string }; undo?: UndoHint | null } | null>;
}

const readNote = (day: string, n: Note): Day => readDay(day, view(n));
const ATTEMPTS = 5;
/** Text of all the days one answer carries, and of one day. The newest days are kept. */
const TEXT_MOST = 60_000, DAY_TEXT = 8_000, DAYS_MOST = 100;

/** A real day, like 2026-12-26. `ahead`: a day to come is fine. */
export function askedDay(v: unknown, field: string, today: string, ahead = false): string {
  const said = typeof v === "string" ? v.trim().toLowerCase() : v;
  if (said === undefined || said === "today") return today;
  if (said === "yesterday") { const d = dateOf(today); d.setDate(d.getDate() - 1); return dayOf(d); }
  if (typeof said !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(said) || dayOf(dateOf(said)) !== said) throw refuse(`"${field}" must be a date like 2026-12-25, today or yesterday`);
  if (!ahead && said > today) throw refuse(`"${field}" is still to come. A journal keeps days that have been.`);
  return said;
}

/** Remember which note is this day's, over what storage holds now. */
async function keepDay(store: DayStore, day: string, id: string): Promise<void> {
  for (let i = 0; i < ATTEMPTS; i++) {
    const was = await store.book(), book = dayBook(was);
    if (book.notes[day] === id) return;
    if (await store.writeBook(was, dayBookOver(was, { ...book, notes: { ...book.notes, [day]: id } }))) return;
  }
}

async function noteOfDay(store: DayStore, day: string): Promise<Note | undefined> {
  const id = dayBook(await store.book()).notes[day];
  const kept = id ? (await store.read([id])).get(id) : undefined;
  if (kept && !isTrashed(kept)) return kept;
  const all = await store.all(), title = titleOf(dayTitle(day));
  const found = all.find((n) => titleOf(n.text) === title) ?? all.find((n) => dayOfTitle(titleOf(n.text)) === day);
  if (found) await keepDay(store, day, found.id);
  return found;
}

/** Add to a day's note, making it when the day has none yet. What is there stays as it is. */
export async function addToDay(input: DayAddInput, store: DayStore, now = new Date()): Promise<DayAddOutput> {
  if (typeof input?.text !== "string" || !input.text.trim()) throw refuse("Write something to add.");
  const day = askedDay(input.day, "day", dayOf(now)), text = input.text.trim();
  for (let attempt = 1; ; attempt++) {
    const there = await noteOfDay(store, day);
    if (there) {
      const saved = await store.append(there.id, text);
      return { id: there.id, day, created: false, note: saved.note, ...(saved.undo ? { undo: saved.undo } : {}) };
    }
    const made = await store.create(day, `${dayTitle(day)}\n\n${text}`);
    if (made) { await keepDay(store, day, made.id); return { id: made.id, day, created: true, note: made.note, ...(made.undo ? { undo: made.undo } : {}) }; }
    if (attempt === ATTEMPTS) throw refuse("Somebody is writing on that day right now. Try again in a moment.", "conflict");
  }
}

/** The days written between two dates, newest last, with their words: what "What did I do last week?" is answered from. */
export async function listDays(input: DaysListInput | undefined, store: DayStore, now = new Date()): Promise<DaysListOutput> {
  const today = dayOf(now), to = askedDay(input?.to, "to", today, true);
  const start = dateOf(to); start.setDate(start.getDate() - 6);
  const from = input?.from === undefined ? dayOf(start) : askedDay(input.from, "from", today, true);
  if (from > to) throw refuse('"from" must be a day before "to"');
  const [book, all] = [dayBook(await store.book()), await store.all()];
  const by = new Map(all.map((n) => [n.id, n]));
  const days = dayNotes(book, all, (id) => !by.has(id)).filter((d) => d.day >= from && d.day <= to);
  const out: DaySaid[] = [];
  let left = TEXT_MOST;
  for (const { day, id } of [...days].reverse()) {
    const n = by.get(id);
    const said = n && readNote(day, n);
    if (!n || !wrote(said)) continue;
    if (out.length >= DAYS_MOST || left <= 0) return { days: out.reverse(), more: true };
    const body = n.text.length > DAY_TEXT ? `${n.text.slice(0, DAY_TEXT)}…` : n.text, line = lineOf(n.text);
    left -= body.length;
    out.push({ id, day, title: titleOf(n.text), words: said.words, ...(said.mood ? { mood: said.mood } : {}), ...(line ? { line: line.text } : {}), text: body });
  }
  return { days: out.reverse(), more: false };
}

const DAY_LETTERS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayLabel = (day: string, today: string): string => {
  const ago = daysBetween(day, today), d = dateOf(day);
  return ago === 0 ? "Today" : ago === 1 ? "Yesterday" : sayDate(d.getDate(), MONTHS[d.getMonth()] ?? "", ago > 300 ? d.getFullYear() : undefined, ago < 7 ? DAY_LETTERS[d.getDay()] : undefined);
};
/** Days before today the widget lists, and how far back "On this day" looks. */
const LATELY = 5, YEARS = 10;

/** The same date in earlier years, the nearest first. 29 February has one only in a leap year. */
export function earlierYears(book: DayBook, today: string, most = YEARS): string[] {
  const year = Number(today.slice(0, 4));
  return Array.from({ length: most }, (_, i) => `${String(year - 1 - i).padStart(4, "0")}${today.slice(4)}`).filter((day) => !!book.notes[day]);
}

/** The Journal widget: a box to write a line for today, what was written on this day before, and the last days. Every row is the person's own words, so all are private. */
export function journalWidget(book: DayBook, notes: ReadonlyMap<string, Note>, today: string, question = "Write a line about today", now = Date.now()): WidgetData {
  const live = (day: string): Note | undefined => { const n = notes.get(book.notes[day] ?? ""); return n && !isTrashed(n) && wrote(readNote(day, n)) ? n : undefined; };
  const add = { id: "notes.day.add.v1", label: "Write in your journal", field: "text", placeholder: question, done: "Added to today" };
  const row = (day: string, label: string, icon: string) => {
    const n = live(day), said = n && lineOf(n.text);
    return n ? [{ id: day, title: (said?.text ?? titleOf(n.text)).slice(0, 160), subtitle: label, icon, private: true as const, open: { app: APP_ID, view: "main", params: { noteId: n.id } } }] : [];
  };
  const before = earlierYears(book, today), years = before.flatMap((day) => { const ago = Number(today.slice(0, 4)) - Number(day.slice(0, 4)); return row(day, `On this day, ${ago === 1 ? "a year" : `${ago} years`} ago`, "clock"); }).slice(0, 2);
  const days = Object.keys(book.notes).filter((d) => d <= today).sort().reverse();
  const items = [...row(today, "Today", "edit"), ...years, ...days.filter((d) => d < today && !before.includes(d)).slice(0, LATELY * 2).flatMap((d) => row(d, dayLabel(d, today), "cal")).slice(0, LATELY)];
  const written = !!live(today), base = { title: "Journal", updatedAt: now, add, glance: { text: written ? "Written today" : "A line for today?", icon: "cal" } };
  if (!items.length) return { ...base, kind: "empty", empty: { text: "Write a line about today, and your days gather here." } };
  return { ...base, kind: "list", value: "", subtitle: written ? "Written today" : "Nothing yet today", items, footer: { text: "Open the journal", open: { app: APP_ID, view: "main", params: { journal: true } } } };
}
/** The days whose notes `journalWidget` may show, so that a glance reads no more. */
export const widgetDays = (book: DayBook, today: string): string[] =>
  [...new Set([today, ...earlierYears(book, today), ...Object.keys(book.notes).filter((d) => d < today).sort().reverse().slice(0, LATELY * 2)])].filter((d) => !!book.notes[d]);
