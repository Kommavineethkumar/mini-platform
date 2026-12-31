// A note for today (labs): which note is a day's note, the neighbours to walk to, and moving the open to-dos of an earlier
// day into today's note. Pure logic over text and dates; reading and saving are in useToday.tsx.
import { TASK_LINE, closeCode, extractActionItemLines, scanLines, titleOf, type Note } from "../core";
import { unread } from "../unread";

/** What is kept per workspace (kv `DAY_KEY`): each day's note by its date, and the day "Not now" was pressed on. */
export const DAY_KEY = "today.notes";
export interface DayBook { notes: Record<string, string>; later?: string }
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What storage holds, made safe: anything that is not a date and an id is dropped. */
export function dayBook(stored: unknown): DayBook {
  const s = (stored && typeof stored === "object" ? stored : {}) as { notes?: unknown; later?: unknown };
  const notes: Record<string, string> = {};
  if (s.notes && typeof s.notes === "object") for (const [day, id] of Object.entries(s.notes)) if (DAY.test(day) && typeof id === "string" && id) notes[day] = id;
  return { notes, ...(typeof s.later === "string" && DAY.test(s.later) ? { later: s.later } : {}) };
}
/** What to store in place of `stored`: a day whose note cannot be read stays among the others. */
export function dayBookOver(stored: unknown, next: DayBook): DayBook {
  const s = (stored ?? {}) as { notes?: unknown; later?: unknown }, had = s.notes ?? {};
  if (typeof s !== "object" || typeof had !== "object" || Array.isArray(had) || (stored && s.notes === undefined && s.later === undefined)) throw unread("The notes of your days");
  return { ...next, notes: { ...(had as Record<string, string>), ...next.notes } };
}

const pad = (n: number) => String(n).padStart(2, "0");
/** A local day as YYYY-MM-DD. */
export const dayOf = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Noon of a day, so a clock change never moves it to the day before. */
export const dateOf = (day: string): Date => { const [y, m, d] = day.split("-").map(Number); return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1, 12); };
export const daysBetween = (a: string, b: string): number => Math.round((dateOf(b).getTime() - dateOf(a).getTime()) / 86_400_000);

/** The title of a day's note, in the person's own way of writing a date: Thursday, 24 December 2026. */
export const dayTitle = (day: string, locale?: string): string =>
  dateOf(day).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** A day as said in a sentence after "from": yesterday, Tuesday, 12 December. */
export function dayName(day: string, today: string, locale?: string): string {
  const ago = daysBetween(day, today);
  if (ago === 1) return "yesterday";
  if (ago > 1 && ago < 7) return dateOf(day).toLocaleDateString(locale, { weekday: "long" });
  return dateOf(day).toLocaleDateString(locale, { day: "numeric", month: "long", ...(ago < 300 ? {} : { year: "numeric" }) });
}

/** The strip's word for the day of the note under it. Only a team's note can be ahead: a teammate's date may be tomorrow's here. */
export function dayWord(day: string, today: string, locale?: string): string {
  const ago = daysBetween(day, today);
  if (ago === 0) return "Today";
  if (ago === -1) return "Tomorrow";
  const name = ago > 0 ? dayName(day, today, locale) : dateOf(day).toLocaleDateString(locale, { day: "numeric", month: "long" });
  return name.charAt(0).toLocaleUpperCase() + name.slice(1);
}

export interface DayNote { day: string; id: string }

/** The ways of writing a date that a title is looked at in: the person's own now, then the ones a note from before may have. */
const ORDERS = [undefined, "en-GB", "en-US", "en-CA"];
/** The day a title names, when it is a whole date and nothing else: as Notes writes one, or 2026-12-24. */
export function dayOfTitle(title: string, locale?: string): string | null {
  if (DAY.test(title)) return dayOf(dateOf(title)) === title ? title : null;
  const year = title.match(/(?<!\d)\d{4}(?!\d)/)?.[0], date = title.match(/(?<!\d)\d{1,2}(?!\d)/)?.[0];
  if (!year || !date || title.length > 60) return null;
  const key = `${locale ?? ""}|${title}`, had = titleDays.get(key);
  if (had !== undefined) return had;
  const day = findDay(title, year, date, locale);
  titleDays.set(key, day);
  return day;
}
const titleDays = new Map<string, string | null>();
function findDay(title: string, year: string, date: string, locale?: string): string | null {
  for (const l of locale ? [locale] : ORDERS) for (let m = 1; m <= 12; m++) {
    const day = `${year}-${pad(m)}-${pad(Number(date))}`;
    if (dayOf(dateOf(day)) === day && dayTitle(day, l) === title) return day;
  }
  return null;
}

/**
 * The days' notes, oldest first: those the book names, and any note still titled with a day (a book that was lost, or a note
 * brought in from elsewhere). Of two with one title, the one made on that day is the day's. `gone` says a note the book names
 * is not here any more. A note the book names for a day is that day's alone, whatever its title says now.
 */
export function dayNotes(book: DayBook, notes: readonly Pick<Note, "id" | "text" | "createdAt">[], gone: (id: string) => boolean, locale?: string): DayNote[] {
  const by = new Map<string, string>(), late = new Map<string, string>(), named = new Set(Object.values(book.notes)), titles = new Map<string, string>();
  for (const n of notes) {
    if (named.has(n.id)) continue;
    const made = dayOf(new Date(n.createdAt)), title = titleOf(n.text);
    let own = titles.get(made);
    if (own === undefined) { own = titleOf(dayTitle(made, locale)); titles.set(made, own); }
    if (title === own) { if (!by.has(made)) by.set(made, n.id); continue; }
    const day = dayOfTitle(title, locale);
    if (day && !late.has(day)) late.set(day, n.id);
  }
  for (const [day, id] of late) if (!by.has(day)) by.set(day, id);
  for (const [day, id] of Object.entries(book.notes)) if (!gone(id)) by.set(day, id);
  return [...by].map(([day, id]) => ({ day, id })).sort((a, b) => a.day.localeCompare(b.day));
}

/** A task line's parts; `.` does not cross the carriage return a Windows line ends with. */
const task = (raw: string) => raw.replace(/\r$/, "").match(TASK_LINE);

/** The words a moved to-do keeps in its old note: a plain list line that links to where it went. No longer an open to-do. */
export function movedLine(raw: string, to: string): string {
  const m = task(raw);
  if (!m) return raw;
  const cr = raw.endsWith("\r") ? "\r" : "";
  const lead = (m[1] ?? "").replace(/\[$/, ""), words = (m[3] ?? "").slice(1).trim();
  const where = /[[\]|]/.test(to) ? to : `[[${to}]]`;
  return `${lead}${words} (moved to ${where})${cr}`;
}

export interface Moved { from: string; to: string; line: number; added: string }

const indentOf = (line: string): number => (line.match(/^\s*/)?.[0] ?? "").replace(/\t/g, "    ").length;

/**
 * Take the open to-dos out of an earlier day's note: `text` is that note with each of them left as words saying where it went,
 * `moved` what was changed, line by line, with the unticked line for today's note (a to-do under another one stays under it).
 */
export function takeTodos(markdown: string, to: string): { text: string; moved: Moved[] } {
  const open = new Set(extractActionItemLines(markdown).map((t) => t.line - 1));
  const lines = markdown.split("\n"), code = scanLines(markdown);
  const above: { indent: number; moved: boolean }[] = [];
  const moved: Moved[] = [];
  lines.forEach((raw, i) => {
    if (!raw.trim() || code[i]?.code) return;
    const indent = indentOf(raw);
    while (above.length && (above[above.length - 1]?.indent ?? 0) >= indent) above.pop();
    const take = open.has(i);
    if (take) {
      const words = (task(raw)?.[3] ?? "").slice(1).trim();
      const after = movedLine(raw, to);
      moved.push({ from: raw, to: after, line: i, added: `${"  ".repeat(above.filter((a) => a.moved).length)}- [ ] ${words}` });
      lines[i] = after;
    }
    above.push({ indent, moved: take });
  });
  return { text: lines.join("\n"), moved };
}

/** Whether `body` ends in a list under its title, so that a line added goes right under it. */
export const underList = (body: string): boolean => body.includes("\n") && /^\s*(?:[-*+]|\d{1,9}[.)])\s/.test(body.slice(body.lastIndexOf("\n") + 1));

/** Today's note with the lines at its end: right under a list, else after an empty line. */
export function addTodos(markdown: string, added: readonly string[]): string {
  const body = closeCode(markdown.trimEnd());
  return `${body}${underList(body) ? "\n" : "\n\n"}${added.join("\n")}\n`;
}

/** The line of `lines` that is exactly `want`, nearest to `near`; -1 when none is. */
function nearest(lines: readonly string[], want: string, near: number): number {
  let at = -1;
  lines.forEach((l, i) => { if (l === want && (at < 0 || Math.abs(i - near) < Math.abs(at - near))) at = i; });
  return at;
}

/** Each of `moved` changed from how it reads on one side of the move to the other; `done` lists the lines that still read so. */
function swapLines(markdown: string, moved: readonly Moved[], was: "from" | "to", now: "from" | "to"): { text: string; done: Moved[] } {
  const lines = markdown.split("\n");
  const done: Moved[] = [];
  for (const m of moved) {
    const at = nearest(lines, m[was], m.line);
    if (at < 0) continue;
    lines[at] = m[now];
    done.push(m);
  }
  return { text: lines.join("\n"), done };
}
/** The earlier note with the to-dos marked as moved, by their words, so a change made to it meanwhile is kept. */
export const markMoved = (markdown: string, moved: readonly Moved[]) => swapLines(markdown, moved, "from", "to");
/** Undo: the earlier note with them open again. Only lines that still read as they were left are put back. */
export const giveBack = (markdown: string, moved: readonly Moved[]) => swapLines(markdown, moved, "to", "from");

/**
 * Undo's check on today's note: which of the lines added are still there as they were added (not ticked, not reworded), and
 * the note without them. `before` and `after` are the note around the move: untouched since, it goes back exactly.
 */
export function takeOut(markdown: string, moved: readonly Moved[], before: string, after: string): { text: string; out: Moved[] } {
  if (markdown === after && moved.length === addedCount(before, after)) return { text: before, out: [...moved] };
  const lines = markdown.split("\n");
  const out: Moved[] = [];
  for (const m of [...moved].reverse()) {
    const at = lines.lastIndexOf(m.added);
    if (at < 0) continue;
    lines.splice(at, 1);
    out.unshift(m);
  }
  return { text: lines.join("\n"), out };
}
const addedCount = (before: string, after: string): number => extractActionItemLines(after).length - extractActionItemLines(before).length;
