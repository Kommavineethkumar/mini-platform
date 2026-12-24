// "Open with Asha": what is still open between the person and the people on an event, for its dialog (OpenWithLine.tsx). To-dos in
// the person's own notes that name someone on it (Notes' `notes.todos.about.v1`) and tasks on the Board: in a team, the ones the
// person made for them and the person's own that wait on them; in a personal space, the ones whose title starts with a name.
// Pure apart from `askOpenWith`, which only calls the client it is given. Every answer is checked: it is another app's word.
import { boardRows, type BoardRow, type OpenTarget } from "./overlays";
import { dayFromKey, daysBetween, startOfDay, type Person, type ScheduleEvent } from "./model";

export const ABOUT_TODOS = "notes.todos.about.v1", BOARD_TASKS = "teamboard.tasks.list.v1", BOARD_PEOPLE = "teamboard.project.people.v1";
const NOTES = "dev.mini.notes", BOARD = "dev.mini.teamboard";
/** How many rows the fold opens with, how many there are at most, and the people an event is asked about: what Notes takes. */
export const SHOWN = 6;
const TODOS = 50, PEOPLE_MOST = 12;

export interface OpenRow {
  id: string;
  /** What there is to do. */
  words: string;
  /** Whose name it is under: one of the people on the event. */
  who: string;
  /** Where it is, and by when: "from Design review, Dec 17", "Board, due Fri", "Board, waits on Asha". */
  fact: string;
  open: OpenTarget;
  /** What "Bring up" puts on the meeting's list. */
  bring: { text: string; from: { app: string; label: string; params: Record<string, string> } };
}

/** The host and the people on it, once each, without the person whose dialog this is. */
export function othersWith(e: Pick<ScheduleEvent, "host" | "attendees">, me: Person): Person[] {
  const mine = fold(me.name), all = [e.host, ...e.attendees].filter((p) => p.id !== me.id && fold(p.name) && fold(p.name) !== mine);
  return all.filter((p, i) => all.findIndex((x) => x.id === p.id || fold(x.name) === fold(p.name)) === i).slice(0, PEOPLE_MOST);
}

// ------------------------------------------------------------------ names

const fold = (s: string): string => s.normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase();
const firstOf = (s: string): string => fold(s).split(" ")[0] ?? "";

/** The first name, unless another of these people has it too. */
export function shortName(name: string, people: readonly string[]): string {
  return people.filter((p) => firstOf(p) === firstOf(name)).length > 1 ? name.trim() : name.trim().split(/\s+/)[0] ?? name;
}

/** "Asha", "Asha and Ben", "Asha, Ben and 2 others". */
export function namesSaid(names: readonly string[]): string {
  if (names.length > 3) return `${names.slice(0, 2).join(", ")} and ${names.length - 2} others`;
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Whether a task's title starts with one of these names, read as Notes reads a to-do: "Asha: send the slides", "@Asha send the slides". */
export function titleFor(title: string, people: readonly string[]): { who: string; words: string } | null {
  const names = people.flatMap((who) => [{ who, key: fold(who) }, ...(firstOf(who) !== fold(who) ? [{ who, key: firstOf(who) }] : [])])
    // A first name two of them have says neither.
    .filter(({ key }) => key.includes(" ") || people.filter((p) => firstOf(p) === key).length === 1)
    .sort((a, b) => b.key.length - a.key.length);
  const words = (rest: string) => rest.replace(/^[\s:,–—-]+/, "").replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase());
  const line = title.normalize("NFC").replace(/\s+/g, " ").trim();
  if (line.startsWith("@")) {
    const rest = line.slice(1), hit = names.find(({ key }) => rest.toLocaleLowerCase().startsWith(key) && !/^[\p{L}\p{N}]/u.test(rest.slice(key.length)));
    return hit ? { who: hit.who, words: words(rest.slice(hit.key.length)) || line } : null;
  }
  const at = line.indexOf(": ");
  if (at < 1) return null;
  const said = line.slice(0, at).split(/, | and | & |\//).map(fold), hit = said.map((s) => names.find(({ key }) => key === s)).find(Boolean);
  return hit ? { who: hit.who, words: said.length > 1 ? line : words(line.slice(at + 1)) } : null;
}

// ------------------------------------------------------------------ days

const dayWords = (day: number, now: number): string => new Date(day).toLocaleDateString(undefined,
  { month: "short", day: "numeric", ...(new Date(day).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });

/** "due today", "due Fri", "due Jan 9", "was due Dec 20". */
export function dueWords(due: string, now: number): string {
  const day = dayFromKey(due);
  if (day === null) return "";
  const away = daysBetween(startOfDay(now), day);
  if (away < 0) return `was due ${dayWords(day, now)}`;
  if (away < 2) return away ? "due tomorrow" : "due today";
  return `due ${away < 7 ? new Date(day).toLocaleDateString(undefined, { weekday: "short" }) : dayWords(day, now)}`;
}

/** "from Design review, Dec 17". The title of a meeting's note ends with its day in full; that is said once, in short. */
export function noteWords(note: string, date: string | undefined, now: number): string {
  const day = date === undefined ? null : dayFromKey(date);
  if (day === null) return `from ${note}`;
  const whole = `, ${new Date(day).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}`;
  if (note.endsWith(whole) && note.length > whole.length) return `from ${note.slice(0, -whole.length)}, ${dayWords(day, now)}`;
  return `from ${note}${note.includes(String(new Date(day).getFullYear())) ? "" : `, ${dayWords(day, now)}`}`;
}

// ------------------------------------------------------------------ what each app answers

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const line = (x: unknown, most: number): string => (typeof x === "string" ? x.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, most) : "");

/** The to-dos in Notes' answer that are for one of `people`; none when it is not an answer. */
export function noteRows(out: unknown, people: readonly string[], now: number): OpenRow[] {
  const list = rec(out)?.todos;
  if (!Array.isArray(list)) return [];
  return list.slice(0, TODOS).flatMap((x): OpenRow[] => {
    const t = rec(x), words = line(t?.text, 200), who = people.find((p) => p === t?.person), { noteId, open, date } = t ?? {};
    if (!words || !who || typeof noteId !== "string" || !/^n_[a-z0-9]{1,40}$/.test(noteId) || typeof open !== "string" || !/^\d{1,6}:/.test(open)) return [];
    const short = shortName(who, people);
    return [{
      id: `notes:${noteId}:${open}`, words, who, fact: noteWords(line(t?.note, 80) || "a note", typeof date === "string" ? date : undefined, now),
      open: { app: NOTES, view: "main", params: { noteId, todo: open } },
      // The list may be read weeks later, so the line says whose it is.
      bring: { text: titleFor(words, people) ? words : `${short}: ${words}`, from: { app: NOTES, label: "Notes", params: { noteId } } },
    }];
  });
}

/** The tasks as the Board gave them, by id: `boardRows` keeps only what the calendar needs of one. */
const rawTasks = (out: unknown): Map<unknown, Record<string, unknown> | null> => {
  const list = rec(out)?.tasks;
  return new Map((Array.isArray(list) ? list : []).map((x) => [rec(x)?.id, rec(x)]));
};
const taskRow = (t: BoardRow, title: unknown, words: string, who: string, fact: string): OpenRow => ({
  id: `board:${t.id}`, words, who, fact, open: { app: BOARD, view: "main", params: { task: t.id } },
  // Word for word what Board itself puts there ("Bring up in a meeting…"), so the same task is on the list once.
  bring: { text: typeof title === "string" ? title : t.title, from: { app: BOARD, label: "Board", params: { task: t.id } } },
});
const boardFact = (t: BoardRow, now: number): string => (t.due ? `Board, ${dueWords(t.due, now)}` : "Board");
const byDue = (a: BoardRow, b: BoardRow): number => (a.due ?? "9999").localeCompare(b.due ?? "9999");

/** A personal board: the open tasks whose title starts with one of the names. */
export function ownBoardRows(out: unknown, people: readonly string[], now: number): OpenRow[] {
  const raw = rawTasks(out);
  return (boardRows(out) ?? []).filter((t) => !t.done).sort(byDue).flatMap((t) => { const f = titleFor(t.title, people); return f ? [taskRow(t, raw.get(t.id)?.title, f.words, f.who, boardFact(t, now))] : []; });
}

/** What the Board calls each person on the event, by name since its list of tasks names people; nobody whose name two people on it have. */
export function boardNames(peopleOut: unknown, people: readonly Person[], me: Person): { mine: string | null; who: Map<string, string> } {
  const list = rec(peopleOut)?.people;
  const there = (Array.isArray(list) ? list : []).flatMap((x): Person[] => { const p = rec(x); return p && typeof p.id === "string" && typeof p.name === "string" && p.name.trim() ? [{ id: p.id, name: p.name }] : []; });
  const one = (found: Person[]): Person | undefined => (found.length === 1 ? found[0] : undefined);
  const names = people.map((p) => p.name);
  const find = (p: Person): string | null => {
    const hit = there.find((x) => x.id === p.id) ?? one(there.filter((x) => fold(x.name) === fold(p.name)))
      // Typed as "Asha": the one Asha on the board, while she is the only one on the event.
      ?? (names.filter((n) => firstOf(n) === fold(p.name)).length === 1 ? one(there.filter((x) => firstOf(x.name) === fold(p.name))) : undefined);
    return hit && one(there.filter((x) => fold(x.name) === fold(hit.name))) ? hit.name : null;
  };
  const who = new Map<string, string>();
  for (const p of people) { const name = find(p); if (name !== null && !who.has(name)) who.set(name, p.name); }
  return { mine: find(me), who };
}

/** A team's board: open tasks the person made for someone on the event, then the person's own that wait on a task one of them has. */
export function teamBoardRows(out: unknown, peopleOut: unknown, people: readonly Person[], me: Person, now: number): OpenRow[] {
  const { mine, who } = boardNames(peopleOut, people, me);
  const tasks = (boardRows(out) ?? []).filter((t) => !t.done).sort(byDue);
  if (mine === null || !who.size || !tasks.length) return [];
  const raw = rawTasks(out);
  const made = tasks.filter((t) => raw.get(t.id)?.createdBy === mine && who.has(t.assignee));
  const waits = tasks.flatMap((t): OpenRow[] => {
    const r = raw.get(t.id), by = r?.blockedBy;
    if (who.has(t.assignee) || (t.assignee !== mine && r?.createdBy !== mine) || r?.blocked !== true || !Array.isArray(by)) return [];
    // The Board says what a task waits for by title: only one that a single open task has tells whose it is.
    const holder = by.map((title) => tasks.filter((x) => x.title === line(title, 120))).find((x) => x.length === 1 && who.has(x[0]?.assignee ?? ""))?.[0]?.assignee;
    const name = holder === undefined ? undefined : who.get(holder);
    return name === undefined ? [] : [taskRow(t, r.title, t.title, name, `Board, waits on ${shortName(name, people.map((p) => p.name))}`)];
  });
  return [...made.map((t) => taskRow(t, raw.get(t.id)?.title, t.title, who.get(t.assignee) ?? t.assignee, boardFact(t, now))), ...waits];
}

/** All of it: the Board's first, since those have dates. A to-do that also is a task there, for the same person, is said once. */
export function together(board: readonly OpenRow[], notes: readonly OpenRow[]): OpenRow[] {
  const same = (r: OpenRow) => `${fold(r.who)}\n${fold(r.words)}`, there = new Set(board.map(same));
  return [...board, ...notes.filter((r) => !there.has(same(r)))];
}

// ------------------------------------------------------------------ asking

export interface OpenWithClient { invoke(action: string, input: unknown): Promise<unknown>; }
export interface OpenWithAsk { people: readonly Person[]; me: Person; team: boolean; /** The actions that are here. */ here: ReadonlySet<string>; now: number }

/** What each app has, on its own: one that is not here is not asked, one that fails has nothing. */
export function askOpenWith(client: OpenWithClient, { people, me, team, here, now }: OpenWithAsk): { notes: Promise<OpenRow[]>; board: Promise<OpenRow[]> } {
  const names = people.map((p) => p.name.trim());
  // The person asking has the same first name as someone here: theirs is asked for too, so "Asha: …" is nobody's.
  const asked = names.some((n) => firstOf(n) === firstOf(me.name)) ? [...names.slice(0, PEOPLE_MOST - 1), me.name.trim()] : names;
  const rows = async (id: string, read: () => Promise<OpenRow[]>): Promise<OpenRow[]> => { if (!names.length || !here.has(id)) return []; try { return await read(); } catch { return []; } };
  return {
    notes: rows(ABOUT_TODOS, async () => noteRows(await client.invoke(ABOUT_TODOS, { people: asked, limit: TODOS }), names, now)),
    board: rows(BOARD_TASKS, async () => {
      if (!team) return ownBoardRows(await client.invoke(BOARD_TASKS, { limit: 500 }), asked, now).filter((r) => names.includes(r.who));
      if (!here.has(BOARD_PEOPLE)) return [];
      const [tasks, there] = await Promise.all([client.invoke(BOARD_TASKS, { limit: 500 }), client.invoke(BOARD_PEOPLE, {})]);
      return teamBoardRows(tasks, there, people.map((p) => ({ ...p, name: p.name.trim() })), me, now);
    }),
  };
}

/** The line over the rows: "Open with Asha and Ben: 3". */
export function headSaid(rows: readonly OpenRow[], people: readonly string[]): string {
  const who = people.filter((p) => rows.some((r) => r.who === p));
  return `Open with ${namesSaid(who.map((p) => shortName(p, people)))}: ${rows.length}`;
}
export const severalPeople = (rows: readonly OpenRow[]): boolean => new Set(rows.map((r) => r.who)).size > 1;
/** The muted words of a row. With several people it says whose it is, unless it does already. */
export const factSaid = (r: OpenRow, several: boolean, people: readonly string[]): string => {
  const who = shortName(r.who, people);
  return several && !r.fact.endsWith(`waits on ${who}`) && !titleFor(r.words, people) ? `${who} · ${r.fact}` : r.fact;
};
