// How the things on a board are now (things.ts), asked of the apps they are in: the Board, Notes, Schedule and Files, through the
// actions each offers. A reader per kind answers a state for each thing it was given and never throws: what came back is parsed
// strictly, and anything that does not read is "can't be read", never "gone". Only an app that answered, about a list that is
// whole, says that something is gone. Nothing here writes, and nothing read here is kept.
//
// The second half is what "Add from your apps" lists (ThingPicker.tsx), from the same actions. Private and busy events are left out
// of both: Schedule gives another app only their times, and one it marks private is never offered.
import { ago } from "@mini/kit";
import { mini } from "@mini/sdk";
import { codeOf, LIST_MAX, LIST_TASKS, READ_MS, readBoard, standing, type TaskPlace, type TaskState } from "./boardTasks";
import {
  cannotRead, fromElsewhere, notInstalled, oneTitle, readThing, THING_KINDS, thingKey, THINGS, whereFrom,
  type EventThing, type FileThing, type KnownThing, type NoteThing, type Offered, type TaskThing, type Thing, type ThingKind, type ThingPlace, type ThingState,
} from "./things";

/** How the actions are called; a test plays the apps. */
export type Ask = (action: string, input: object) => Promise<unknown>;
export interface ReadAt {
  /** The place the open board reads: its own when it is shared, else where Canvas is. */
  here: ThingPlace;
  /** The Board of a shared board; none: the Board where Canvas is. */
  board?: TaskPlace | undefined;
  offered: Offered;
  now: number;
  ask?: Ask;
}
/** Tasks are asked of the shared board's own Board, so a switch of project in between cannot ask another one. */
const askOf = (kind: ThingKind, at: ReadAt): Ask => at.ask ?? ((action, input) => mini.call<unknown>(action, input, { ...(kind === "task" && at.board ? { context: { ...at.board } } : {}), timeoutMs: READ_MS }));

const NOTE_GET = "notes.get.v1", NOTE_LIST = "notes.list.v1", NOTE_SEARCH = "notes.search.v1", EVENTS = "schedule.events.list.v1";
const FOLDER = "files.list.v1", FILE_SEARCH = "files.search.v1", FILE_RECENT = "files.widget.recent.v1";
/** What each kind is read with. An app that does not offer it is not installed here, or is turned off. */
export const READS: Record<ThingKind, string> = { task: LIST_TASKS, note: NOTE_GET, event: EVENTS, file: FOLDER };

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const time = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const listOf = (v: unknown): Record<string, unknown>[] | null => (Array.isArray(v) ? v.flatMap((x) => { const r = rec(x); return r ? [r] : []; }) : null);

/** At most this many calls to one app at once. */
const AT_ONCE = 4;
async function pooled<T>(items: readonly T[], run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => { for (let i = next++; i < items.length; i = next++) await run(items[i] as T); }));
}

// ------------------------------------------------------------------ in words

const DAY_MS = 86_400_000;
const midnight = (day: string): Date => new Date(`${day}T00:00`);
const pad = (n: number): string => String(n).padStart(2, "0");
const dayKey = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (day: string, n: number): string => { const d = midnight(day); d.setDate(d.getDate() + n); return dayKey(d); };
/** Whole days from now to a day: rounded, since a day is not always 24 hours. */
const daysTo = (day: string, now: number): number => Math.round((midnight(day).getTime() - midnight(dayKey(new Date(now))).getTime()) / DAY_MS);
const dayWords = (day: string): string => midnight(day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
/** "2 PM", "2:30 PM", "14:00": as the person's own clock says it. */
export function clock(t: Date): string {
  const twelve = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12;
  return t.toLocaleTimeString(undefined, twelve && t.getMinutes() === 0 ? { hour: "numeric" } : { hour: "numeric", minute: "2-digit" });
}
const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
const edited = (at: number | null, now: number): string | undefined => (at === null ? undefined : `Edited ${/^(Just|Yes)/.test(ago(at, now)) ? lower(ago(at, now)) : ago(at, now)}`);
export const sizeWords = (n: number): string => (n < 1000 ? `${n} ${n === 1 ? "byte" : "bytes"}` : n < 1e6 ? `${Math.round(n / 1000)} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(1)} GB`);

/** "Due today", "Due Fri, 26 Dec"; a day that has passed says so. Nothing for what is not a day. */
function dueWords(due: string | undefined, now: number): string {
  if (!due || !/^\d{4}-\d{2}-\d{2}$/.test(due) || Number.isNaN(midnight(due).getTime())) return "";
  const n = daysTo(due, now);
  return n === 0 ? "Due today" : n === 1 ? "Due tomorrow" : `${n < 0 ? "Was due" : "Due"} ${dayWords(due)}`;
}
export function taskNow(t: TaskState, now: number): KnownThing {
  const due = t.done ? "" : dueWords(t.due, now), state = t.done ? "Done" : t.column;
  return { is: "known", title: oneTitle(t.title), line: [t.holder ?? "Nobody has it yet", due].filter(Boolean).join(" · "), ...(state ? { state } : {}), ...(t.done ? { done: true as const } : {}) };
}

/** The marks Markdown puts before words, so a card shows the words. */
const plain = (l: string): string => l.replace(/^\s*(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)+/, "").replace(/\[([^\]]+)\]\([^)\s]*\)/g, "$1").replace(/\*\*|__|~~|`/g, "").replace(/\s+/g, " ").trim();
const WORDS_MAX = 160;
export function noteNow(raw: unknown, now: number): KnownThing | null {
  const n = rec(raw);
  if (!n || typeof n.text !== "string") return null;
  const lines = n.text.slice(0, 4000).split("\n").map(plain).filter(Boolean), title = oneTitle(str(n.title) || lines[0] || ""), state = edited(time(n.updatedAt), now);
  // The first line is the title, so what follows it is what the note says.
  return { is: "known", title, line: lines.slice(1).join(" ").slice(0, WORDS_MAX), ...(state ? { state } : {}) };
}

export interface EventRow { id: string; title: string; day: string; start: Date; end: Date }
/** One look at Schedule: the events it names, and whether it named every one of those days. */
export interface EventsRead { events: EventRow[]; whole: boolean }
export function readEvents(answer: unknown): EventsRead | null {
  const r = rec(answer), rows = listOf(r?.events);
  if (!r || !rows || str(r.problem)) return null;
  const events = rows.flatMap((e): EventRow[] => {
    const id = str(e.id), day = str(e.day), start = new Date(str(e.start)), end = new Date(str(e.end));
    return !id || e.busy === true || e.private === true || !/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) ? [] : [{ id, title: oneTitle(str(e.title)), day, start, end }];
  });
  // An event that became private is a busy time with no name, so while there is one, a missing event may be that one.
  return { events, whole: r.truncated !== true && r.incomplete !== true && events.length === rows.length };
}
export function eventNow(e: EventRow, now: number): KnownThing {
  const n = daysTo(e.day, now), start = e.start.getTime();
  const state = now >= e.end.getTime() ? "Over" : now >= start ? "On now" : n === 0 ? `Today ${clock(e.start)}` : n === 1 ? `Tomorrow ${clock(e.start)}` : `In ${n} days`;
  return { is: "known", title: e.title, line: `${dayWords(e.day)} · ${clock(e.start)} to ${clock(e.end)}`, state, day: e.day };
}

const folderOf = (path: string): string => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const folderWords = (path: string): string => (folderOf(path) ? nameOf(folderOf(path)) : "Workspace");
export function fileNow(path: string, entry: Record<string, unknown>, now: number): KnownThing {
  const size = typeof entry.size === "number" && entry.size >= 0 ? sizeWords(entry.size) : "", state = edited(time(entry.mtime), now);
  return { is: "known", title: oneTitle(nameOf(path)), line: [folderWords(path), size].filter(Boolean).join(" · "), ...(state ? { state } : {}) };
}

// ------------------------------------------------------------------ a reader per kind

type States = Map<string, ThingState>;
type Reader<T extends Thing> = (things: readonly T[], at: ReadAt, ask: Ask, out: States) => Promise<void>;

const tasks: Reader<TaskThing> = async (things, at, ask, out) => {
  const read = readBoard(await ask(LIST_TASKS, { limit: LIST_MAX }), things.map((t) => t.id));
  for (const t of things) {
    const s = standing(read, t.id);
    if (s.is !== "unknown") out.set(thingKey(t), s.is === "gone" ? { is: "gone" } : taskNow(s.state, at.now));
  }
};

/**
 * Notes says only in words that a note is not there: a plain sentence with the id, or that it is in Trash (apps/notes/src/worker.ts
 * `notes.get.v1`; a test holds the two together). Any other failure says nothing about the note.
 */
const noteGone = (e: unknown, id: string): boolean => { const said = e instanceof Error ? e.message : ""; return said.includes(`No note with id ${id}`) || said.includes("That note is in Trash"); };
const notes: Reader<NoteThing> = (things, at, ask, out) => pooled(things, async (t) => {
  try {
    const now = noteNow(rec(await ask(NOTE_GET, { id: t.id }))?.note, at.now);
    if (now) out.set(thingKey(t), now);
  } catch (e) { if (noteGone(e, t.id)) out.set(thingKey(t), { is: "gone" }); }
});

/** The most days and events Schedule answers for at once, and how far each way a moved event is looked for. */
const SPAN = 31, EVENTS_MAX = 100, ROUND = 15;
interface Window { from: string; to: string; things: EventThing[] }
const events: Reader<EventThing> = async (things, at, ask, out) => {
  let cut = false;
  /** The events still not placed after asking about these days; `last`: nothing further is asked, so one that is not there is gone. */
  const look = async (windows: Window[], last: boolean): Promise<EventThing[]> => {
    const left: EventThing[] = [];
    await pooled(windows, async (w) => {
      const read = await ask(EVENTS, { from: w.from, to: w.to, limit: EVENTS_MAX }).then(readEvents, () => null);
      if (!read) return;
      cut ||= !read.whole;
      for (const t of w.things) {
        // On its own day, else the time of it that is nearest now that it was moved.
        const [hit] = read.events.filter((e) => e.id === t.id && (last || e.day === t.day)).sort((a, b) => Math.abs(daysTo(a.day, midnight(t.day).getTime())) - Math.abs(daysTo(b.day, midnight(t.day).getTime())));
        if (hit) out.set(thingKey(t), eventNow(hit, at.now));
        else if (!last) left.push(t);
        else out.set(thingKey(t), read.whole ? { is: "gone" } : { is: "unread", why: "Not found in Schedule around this day" });
      }
    });
    return left;
  };
  const oneEach = (list: readonly EventThing[], from: (day: string) => string, to: (day: string) => string): Window[] => {
    const byDay = new Map<string, EventThing[]>();
    for (const t of list) byDay.set(t.day, [...(byDay.get(t.day) ?? []), t]);
    return [...byDay].map(([day, of]) => ({ from: from(day), to: to(day), things: of }));
  };
  const months: Window[] = [];
  for (const w of oneEach([...things].sort((a, b) => (a.day < b.day ? -1 : 1)), (d) => d, (d) => d)) {
    const open = months[months.length - 1];
    if (open && w.to < addDays(open.from, SPAN)) { open.to = w.to; open.things.push(...w.things); } else months.push(w);
  }
  let left = await look(months, false);
  // A full month is cut short, so the day itself is asked about before it is said that nothing is on it.
  if (left.length && cut) left = await look(oneEach(left, (d) => d, (d) => d), false);
  if (left.length) await look(oneEach(left, (d) => addDays(d, -ROUND), (d) => addDays(d, ROUND)), true);
};

const files: Reader<FileThing> = (things, at, ask, out) => {
  const folders = new Map<string, FileThing[]>();
  for (const t of things) folders.set(folderOf(t.path), [...(folders.get(folderOf(t.path)) ?? []), t]);
  return pooled([...folders], async ([path, held]) => {
    try {
      const rows = listOf(rec(await ask(FOLDER, { path, includeHidden: true }))?.entries);
      if (!rows) return;
      for (const t of held) {
        const row = rows.find((e) => e.path === t.path && e.kind !== "dir");
        if (row?.blocked !== true) out.set(thingKey(t), row ? fileNow(t.path, row, at.now) : { is: "gone" });
      }
    } catch (e) { if (codeOf(e) === "not_found") for (const t of held) out.set(thingKey(t), { is: "gone" }); }
  });
};

const READERS: { [K in ThingKind]: Reader<Extract<Thing, { kind: K }>> } = { task: tasks, note: notes, event: events, file: files };

/**
 * How each of these things is now, by `thingKey`: every one gets a state. A thing of another workspace is not asked about, since the
 * same id there may be something else; one of another project is, but only what is found is believed.
 */
export async function readThings(things: readonly Thing[], at: ReadAt): Promise<ReadonlyMap<string, ThingState>> {
  const out: States = new Map();
  await Promise.all(THING_KINDS.map(async (kind) => {
    const all = things.filter((t) => t.kind === kind), here = all.filter((t) => whereFrom(t, at.here) !== "workspace"), can = at.offered?.has(READS[kind]) === true, read: States = new Map();
    if (here.length && can) try { await (READERS[kind] as Reader<Thing>)(here, at, askOf(kind, at), read); } catch { /* not read: each says so below */ }
    for (const t of all) {
      const where = whereFrom(t, at.here), now = read.get(thingKey(t));
      out.set(thingKey(t), where !== "here" && now?.is !== "known" ? fromElsewhere(where) : now ?? (can || !at.offered ? cannotRead(kind) : notInstalled(kind)));
    }
  }));
  return out;
}

// ------------------------------------------------------------------ what can be added

/** One row of the picker: the thing, and a few muted words that tell it from others of its name. */
export interface FoundThing { thing: Thing; sub: string }
/** What each kind is listed with, beside what it is read with. */
const RECENT = 5, HITS = 8, TASKS_ASKED = 60, EVENTS_AHEAD = 7;
const matches = (title: string, query: string): boolean => query.toLowerCase().split(/\s+/).every((w) => title.toLowerCase().includes(w));

type Finder = (query: string, at: ReadAt, ask: Ask) => Promise<{ raw: Record<string, unknown>; sub: string }[]>;
const FINDERS: Record<ThingKind, Finder> = {
  async task(query, at, ask) {
    const list = async (by: object) => {
      const board = readBoard(await ask(LIST_TASKS, { limit: TASKS_ASKED, ...by }));
      if (!board) throw new Error("The Board answered something Canvas cannot read.");
      return [...board.tasks.values()];
    };
    let rows = query ? await list({ query }) : (await list({ assignee: "me" }).catch(() => [])).filter((t) => !t.done);
    if (!query && !rows.length) rows = (await list({})).filter((t) => !t.done);
    return rows.map((t) => ({ raw: { kind: "task", id: t.id, title: oneTitle(t.title) }, sub: [t.done ? "Done" : t.column, dueWords(t.done ? undefined : t.due, at.now)].filter(Boolean).join(" · ") }));
  },
  async note(query, at, ask) {
    const rows = listOf(rec(await ask(query ? NOTE_SEARCH : NOTE_LIST, { ...(query ? { query } : {}), limit: query ? HITS : RECENT }))?.notes);
    if (!rows) throw new Error("Notes gave no list.");
    return rows.map((n) => ({ raw: { kind: "note", id: n.id, title: oneTitle(str(n.title)) }, sub: edited(time(n.updatedAt), at.now) ?? "" }));
  },
  async event(query, at, ask) {
    const today = dayKey(new Date(at.now)), read = readEvents(await ask(EVENTS, { from: today, to: addDays(today, (query ? SPAN : EVENTS_AHEAD) - 1), limit: EVENTS_MAX }));
    if (!read) throw new Error("Schedule gave no list.");
    return read.events.filter((e) => e.end.getTime() > at.now && (!query || matches(e.title, query)))
      .map((e) => ({ raw: { kind: "event", id: e.id, day: e.day, title: e.title }, sub: `${dayWords(e.day)} · ${clock(e.start)}` }));
  },
  async file(query, at, ask) {
    const row = (path: unknown, sub: string) => (typeof path === "string" ? [{ raw: { kind: "file", path, title: oneTitle(nameOf(path)) }, sub }] : []);
    if (query) {
      const rows = listOf(rec(await ask(FILE_SEARCH, { query }))?.results);
      if (!rows) throw new Error("Files gave no list.");
      // A name that matches before words inside a file.
      return [...rows.filter((r) => r.match === "name"), ...rows.filter((r) => r.match !== "name")].filter((r) => r.kind === "file").flatMap((r) => row(r.path, folderWords(str(r.path))));
    }
    const recent = at.offered?.has(FILE_RECENT) ? (listOf(rec(await ask(FILE_RECENT, { limit: RECENT }).catch(() => null))?.items) ?? []).flatMap((i) => row(rec(rec(i.open)?.params)?.path, str(i.subtitle))) : [];
    if (recent.length) return recent;
    const rows = listOf(rec(await ask(FOLDER, {}))?.entries);
    if (!rows) throw new Error("Files gave no list.");
    return rows.filter((e) => e.kind === "file" && e.blocked !== true).sort((a, b) => (time(b.mtime) ?? 0) - (time(a.mtime) ?? 0)).flatMap((e) => row(e.path, edited(time(e.mtime), at.now) ?? ""));
  },
};

/** The kinds this board may be offered: those whose app is here, and on a shared board only what may go on one. */
export const offeredKinds = (offered: Offered, shared: boolean): ThingKind[] => THING_KINDS.filter((k) => offered?.has(READS[k]) === true && (!shared || THINGS[k].shared));

/** The things of one app to add: recent or coming ones, or those that match. Rejects when the app cannot be read. */
export async function findThings(kind: ThingKind, query: string, at: ReadAt): Promise<FoundThing[]> {
  const rows = await FINDERS[kind](query.trim(), at, askOf(kind, at)), place = { workspace: at.here.workspace, ...(at.here.project ? { project: at.here.project } : {}) };
  return rows.flatMap(({ raw, sub }) => { const thing = readThing({ ...raw, place }); return thing ? [{ thing, sub }] : []; }).slice(0, query.trim() ? HITS : RECENT);
}
