// How the things on a board are now (things.ts), asked of the apps they are in: the Board, Notes, Schedule and Files, through the
// actions each offers. A reader per kind answers a state for each thing it was given and never throws: what came back is parsed
// strictly, and anything that does not read is "can't be read", never "gone". Only an app that answered, about a list that is
// whole, says that something is gone. Nothing here writes, and nothing read here is kept.
//
// The second half is what "Add from your apps" lists (ThingPicker.tsx), from the same actions. Private and busy events are left out
// of both: Schedule gives another app only their times, and one it marks private is never offered.
import { ago } from "@mini/kit";
import { AGENT_OVERVIEW, OVERVIEW_LIMITS, readOverview, standWords, type AgentOverview } from "@mini/types/agentWork";
import { mini } from "@mini/sdk";
import { RECORD_LIMITS } from "@mini/types/recordCard";
import { keptTitle, lookedState, recordNow, recordsHere } from "./recordMove";
import { movesOf, UPDATE_TASK } from "./taskMove";
import { setupNow, workNow } from "./workCards";
import { codeOf, LIST_MAX, LIST_TASKS, READ_MS, readBoard, standing, type TaskPlace, type TaskState } from "./boardTasks";
import {
  cannotRead, fromElsewhere, notOffered, oneTitle, readThing, THING_KINDS, thingKey, THINGS, whereFrom,
  type AppThing, type EventThing, type FileThing, type KnownThing, type NoteThing, type Offered, type RecordThing, type SessionThing, type SetupThing, type TaskThing, type Thing, type ThingKind, type ThingPlace, type ThingState, type WorkThing,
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
  /** The chats whose work is on the board (`readThings` fills it in). */
  chats?: readonly string[];
}
/** Tasks are asked of the shared board's own Board, so a switch of project in between cannot ask another one. */
export const askFor = (kind: Thing["kind"], board: TaskPlace | undefined): Ask => (action, input) => mini.call<unknown>(action, input, { ...(kind === "task" && board ? { context: { ...board } } : {}), timeoutMs: READ_MS });
const askOf = (kind: ThingKind, at: ReadAt): Ask => at.ask ?? askFor(kind, at.board);

const NOTE_GET = "notes.get.v1", NOTE_LIST = "notes.list.v1", NOTE_SEARCH = "notes.search.v1", EVENTS = "schedule.events.list.v1";
const FOLDER = "files.list.v1", FILE_SEARCH = "files.search.v1", FILE_RECENT = "files.widget.recent.v1";
const BUILDER_APPS = "builder.apps.list.v1", CREATIVE_SESSIONS = "creative.sessions.cards.v1";
/** What each kind is read with. An app that does not offer it is not installed here, or is turned off. A record is read by Mini itself. */
export const READS: Record<Exclude<ThingKind, "record">, string> = {
  task: LIST_TASKS, note: NOTE_GET, event: EVENTS, file: FOLDER, work: AGENT_OVERVIEW, setup: AGENT_OVERVIEW,
  app: BUILDER_APPS, session: CREATIVE_SESSIONS,
};

const canRead = (kind: ThingKind, offered: Offered): boolean => (kind === "record" ? recordsHere() : offered?.has(READS[kind]) === true);

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const time = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const listOf = (v: unknown): Record<string, unknown>[] | null => (Array.isArray(v) ? v.flatMap((x) => { const r = rec(x); return r ? [r] : []; }) : null);

/** At most this many calls to one app at once. */
const AT_ONCE = 4;
export async function pooled<T>(items: readonly T[], run: (item: T) => Promise<void>): Promise<void> {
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
const twelve = (): boolean => new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 === true;
export function clock(t: Date): string {
  return t.toLocaleTimeString(undefined, twelve() && t.getMinutes() === 0 ? { hour: "numeric" } : { hour: "numeric", minute: "2-digit" });
}
const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
const edited = (at: number | null, now: number): string | undefined => (at === null ? undefined : `Edited ${/^(Just|Yes)/.test(ago(at, now)) ? lower(ago(at, now)) : ago(at, now)}`);
/** As Files counts them (apps/files/src/core.ts `formatBytes`), with "bytes" in full. */
export const sizeWords = (n: number): string => {
  if (n < 1024) return `${n} ${n === 1 ? "byte" : "bytes"}`;
  const kb = n / 1024, mb = kb / 1024;
  return kb < 1023.95 ? `${kb.toFixed(1)} KB` : mb < 1023.95 ? `${mb.toFixed(1)} MB` : `${(mb / 1024).toFixed(1)} GB`;
};

/** "9:30–10:15 AM", "2–3 PM", "14:00–15:30": as the person's own clock says it. */
export function clockRange(from: Date, to: Date): string {
  const format = new Intl.DateTimeFormat(undefined, twelve() && !from.getMinutes() && !to.getMinutes() ? { hour: "numeric" } : { hour: "numeric", minute: "2-digit" });
  // Over midnight a range would name both dates, and the day is said beside it already.
  if (typeof format.formatRange !== "function" || dayKey(from) !== dayKey(to)) return `${clock(from)}–${clock(to)}`;
  return format.formatRange(from, to).replace(/\s*–\s*/, "–");
}

/** How late a task is, as Board says it (apps/teamboard/src/core.ts `dueInfo`; a test holds the two together). */
const overdue = (days: number): string => {
  const [n, unit] = days < 14 ? [days, "day"] : days < 90 ? [Math.round(days / 7), "week"] : [Math.round(days / 30), "month"];
  return `Overdue ${n} ${unit}${n === 1 ? "" : "s"}`;
};
/** "Due today", "Due Fri, 26 Dec", "Overdue 3 days". Nothing for what is not a day. */
function dueWords(due: string | undefined, now: number): { text: string; late: boolean } {
  if (!due || !/^\d{4}-\d{2}-\d{2}$/.test(due) || Number.isNaN(midnight(due).getTime())) return { text: "", late: false };
  const n = daysTo(due, now);
  return n < 0 ? { text: overdue(-n), late: true } : { text: n === 0 ? "Due today" : n === 1 ? "Due tomorrow" : `Due ${dayWords(due)}`, late: false };
}
export function taskNow(t: TaskState, now: number): KnownThing {
  const known = { is: "known" as const, title: oneTitle(t.title) };
  if (t.done) return { ...known, line: t.holder ?? "", state: "Done", done: true };
  const due = dueWords(t.due, now), who = t.holder ?? "Nobody has it yet";
  // What is late comes first, so a long name never cuts it off.
  return { ...known, line: (due.late ? [due.text, who] : [who, due.text]).filter(Boolean).join(" · "), ...(due.late ? { late: due.text } : {}), ...(t.column ? { state: t.column } : {}) };
}

/** The marks Markdown puts before words, so a card shows the words. */
const plain = (l: string): string => l.replace(/^\s*(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)+/, "").replace(/\[([^\]]+)\]\([^)\s]*\)/g, "$1").replace(/\*\*|__|~~|`/g, "").replace(/\s+/g, " ").trim();
/** The most that is kept of a note's first words, and about how many of them a card of the usual size shows. */
const WORDS_MAX = 160, CARD_WORDS = 60;
/** Lines as one: each ends as a sentence or a list would. */
const joined = (lines: readonly string[]): string => lines.reduce((all, l) => (!all ? l : `${all}${/[.,;:!?…。，、；：！？]$/.test(all) ? " " : ", "}${l}`), "");
export function noteNow(raw: unknown, now: number): KnownThing | null {
  const n = rec(raw);
  if (!n || typeof n.text !== "string") return null;
  const lines = n.text.slice(0, 4000).split("\n").map(plain).filter(Boolean), title = oneTitle(str(n.title) || lines[0] || ""), when = edited(time(n.updatedAt), now);
  // The first line is the title, so what follows it is what the note says.
  const rest = lines.slice(1), line = joined(rest);
  return { is: "known", title, line: line.slice(0, WORDS_MAX), ...(when ? { when } : {}), ...version(time(n.updatedAt)), ...(rest.length > 1 || line.length > CARD_WORDS ? { more: true as const } : {}) };
}

export interface EventRow { id: string; title: string; day: string; start: Date; end: Date; /** Who is on it and what its notes say, as one short mark that changes when they do; nothing when there is neither. */ mark?: string }
/** One look at Schedule: the events it names, and whether it named every one of those days. */
export interface EventsRead { events: EventRow[]; whole: boolean; /** When each of those it gave only as a busy time, or marked private, is over. */ hidden: number[] }
/** Schedule does not say when an event changed, so what is inside it is told by a mark of its own; the names and the words are not kept. */
function markOf(e: Record<string, unknown>): { mark?: string } {
  const said = JSON.stringify([e.people ?? [], str(e.notes)]);
  if (said === '[[],""]') return {};
  let h = 5381;
  for (let i = 0; i < said.length; i++) h = ((h * 33) ^ said.charCodeAt(i)) >>> 0;
  return { mark: h.toString(36) };
}
export function readEvents(answer: unknown): EventsRead | null {
  const r = rec(answer), rows = listOf(r?.events);
  if (!r || !rows || str(r.problem)) return null;
  const events = rows.flatMap((e): EventRow[] => {
    const id = str(e.id), day = str(e.day), start = new Date(str(e.start)), end = new Date(str(e.end));
    return !id || e.busy === true || e.private === true || !/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) ? [] : [{ id, title: oneTitle(str(e.title)), day, start, end, ...markOf(e) }];
  });
  // An event that became private is a busy time with no name, so while there is one, a missing event may be that one.
  const hidden = rows.flatMap((e) => (e.busy === true || e.private === true ? [new Date(str(e.end)).getTime()] : []));
  return { events, hidden, whole: r.truncated !== true && r.incomplete !== true && events.length === rows.length };
}
export function eventNow(e: EventRow, now: number): KnownThing {
  const n = daysTo(e.day, now), start = e.start.getTime();
  const state = now >= e.end.getTime() ? "Over" : now >= start ? "On now" : n === 0 ? `Today ${clock(e.start)}` : n === 1 ? `Tomorrow ${clock(e.start)}` : `In ${n} days`;
  return { is: "known", title: e.title, line: `${dayWords(e.day)} · ${clockRange(e.start, e.end)}`, state, day: e.day, ...(e.mark ? { mark: `${e.mark}:${start}`, more: true as const } : {}) };
}

const folderOf = (path: string): string => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const folderWords = (path: string): string => (folderOf(path) ? nameOf(folderOf(path)) : "Workspace");
/** "Launch · 12.4 KB": the folder it is in and its size, on its card and in the picker. */
const fileWords = (path: string, size: unknown): string => [folderWords(path), typeof size === "number" && size >= 0 ? sizeWords(size) : ""].filter(Boolean).join(" · ");
export function fileNow(path: string, entry: Record<string, unknown>, now: number): KnownThing {
  const when = edited(time(entry.mtime), now);
  const size = typeof entry.size === "number" && entry.size >= 0 ? entry.size : undefined;
  return { is: "known", title: oneTitle(nameOf(path)), line: fileWords(path, entry.size), ...(when ? { when } : {}), ...version(time(entry.mtime), size), ...(size ? { size, more: true as const } : {}) };
}

// ------------------------------------------------------------------ a reader per kind

type States = Map<string, ThingState>;
type Reader<T extends Thing> = (things: readonly T[], at: ReadAt, ask: Ask, out: States) => Promise<void>;

const tasks: Reader<TaskThing> = async (things, at, ask, out) => {
  const answer = await ask(LIST_TASKS, { limit: LIST_MAX }), read = readBoard(answer, things.map((t) => t.id)), rows = listOf(rec(answer)?.tasks) ?? [];
  for (const t of things) {
    const s = standing(read, t.id);
    if (s.is === "gone") out.set(thingKey(t), { is: "gone" });
    if (s.is !== "known") continue;
    const row = rows.find((r) => r.id === t.id), more = !!str(row?.notes) || (Array.isArray(row?.labels) && row.labels.length > 0), moves = at.offered?.has(UPDATE_TASK) ? movesOf(answer, t.id) : null;
    out.set(thingKey(t), { ...taskNow(s.state, at.now), ...version(time(row?.updatedAt)), ...(more ? { more: true as const } : {}), ...(moves ? { moves } : {}) });
  }
};
/** What tells one version of a thing's inside from the next: when it changed. */
const version = (...of: unknown[]): { mark?: string } => (of.some((v) => v !== null && v !== undefined) ? { mark: of.join(":") } : {});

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
        else out.set(thingKey(t), read.whole ? { is: "gone" } : { is: "unread", why: "Can't find it in Schedule" });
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

/** The Agent is asked once for all its cards of one look, setups and chats together. */
const looks = new WeakMap<ReadAt, Promise<AgentOverview | null>>();
const overview = (at: ReadAt, ask: Ask): Promise<AgentOverview | null> => {
  let look = looks.get(at);
  if (!look) { look = ask(AGENT_OVERVIEW, at.chats?.length ? { chats: at.chats } : {}).then(readOverview); looks.set(at, look); }
  return look;
};
const works: Reader<WorkThing> = async (things, at, ask, out) => {
  const o = await overview(at, ask);
  if (!o) return;
  for (const t of things) { const w = o.work.find((x) => x.chat === t.id); if (w) out.set(thingKey(t), workNow(t, w)); else if (o.gone.includes(t.id)) out.set(thingKey(t), { is: "gone" }); }
};
const setups: Reader<SetupThing> = async (things, at, ask, out) => {
  const o = await overview(at, ask);
  if (!o) return;
  for (const t of things) { const s = o.setups.find((x) => x.id === t.id); out.set(thingKey(t), s ? setupNow(t, s) : { is: "gone" }); }
};

const SESSION_KINDS: Readonly<Record<string, string>> = {
  brainstorm: "Brainstorm", build: "Build session", review: "Review", meeting: "Meeting",
};
const SESSION_STATES: Readonly<Record<string, string>> = {
  "on now": "On now", "coming up": "Coming up", earlier: "Earlier",
};

/** One Builder app row as a live card: title, summary, and published/draft/change status. */
export function appNow(raw: Record<string, unknown>): KnownThing | null {
  const id = str(raw.draftId), name = str(raw.name);
  if (!id || !name) return null;
  const published = raw.published === true, unpublished = raw.unpublishedChanges === true;
  const waiting = Boolean(str(raw.waitingChange));
  const ver = typeof raw.version === "number" && Number.isFinite(raw.version) && raw.version > 0 ? Math.floor(raw.version) : 0;
  const state = waiting ? "Change waiting" : published ? (unpublished ? "Unpublished changes" : "Published") : ver > 0 ? `v${ver}` : "Draft";
  const about = str(raw.about).slice(0, WORDS_MAX);
  return {
    is: "known",
    title: oneTitle(name),
    line: about,
    state,
    ...(published && !unpublished && !waiting ? { done: true as const } : {}),
    ...(waiting ? { calls: true as const } : {}),
  };
}

/** One Creative session row as a live card: title, kind/outcome line, and status pill. Never includes names or hidden votes. */
export function sessionNow(raw: Record<string, unknown>): KnownThing | null {
  const id = str(raw.id), title = str(raw.title);
  if (!id || !title) return null;
  const kindWord = SESSION_KINDS[str(raw.kind)] ?? "Session";
  const cameTo = str(raw.cameTo).slice(0, WORDS_MAX);
  const stateWord = raw.archived === true ? "Archived" : SESSION_STATES[str(raw.state)] ?? "";
  const line = [kindWord, cameTo].filter(Boolean).join(" · ").slice(0, WORDS_MAX);
  return {
    is: "known",
    title: oneTitle(title),
    line,
    ...(stateWord ? { state: stateWord } : {}),
    ...(raw.archived === true ? { done: true as const } : {}),
    ...(str(raw.state) === "on now" && raw.archived !== true ? { calls: true as const } : {}),
  };
}

const builderApps: Reader<AppThing> = async (things, _at, ask, out) => {
  const answer = rec(await ask(BUILDER_APPS, {})), rows = listOf(answer?.apps);
  if (!rows) return;
  const more = typeof answer?.more === "number" && Number.isFinite(answer.more) ? answer.more : 0;
  for (const t of things) {
    const row = rows.find((r) => str(r.draftId) === t.id);
    const known = row ? appNow(row) : null;
    if (known) out.set(thingKey(t), known);
    else if (!row && more === 0) out.set(thingKey(t), { is: "gone" });
  }
};

const creativeSessions: Reader<SessionThing> = async (things, _at, ask, out) => {
  const answer = rec(await ask(CREATIVE_SESSIONS, { limit: 20 })), rows = listOf(answer?.sessions);
  if (!rows) return;
  const more = typeof answer?.more === "number" && Number.isFinite(answer.more) ? answer.more : 0;
  for (const t of things) {
    const row = rows.find((r) => str(r.id) === t.id);
    const known = row ? sessionNow(row) : null;
    if (known) out.set(thingKey(t), known);
    else if (!row && more === 0) out.set(thingKey(t), { is: "gone" });
  }
};

/** Mini reads them as this person, whatever app they are in. */
const records: Reader<RecordThing> = async (things, at, _ask, out) => {
  for (let i = 0; i < things.length; i += RECORD_LIMITS.look) {
    const some = things.slice(i, i + RECORD_LIMITS.look), looked = await mini.shared.look(some.map(({ app, key }) => ({ app, key })));
    for (const t of some) { const l = looked?.find((x) => x.app === t.app && x.key === t.key); if (l) out.set(thingKey(t), lookedState(t, l, at.now)); }
  }
};

const READERS: { [K in ThingKind]: Reader<Extract<Thing, { kind: K }>> } = {
  task: tasks, note: notes, event: events, file: files, work: works, setup: setups,
  app: builderApps, session: creativeSessions, record: records,
};

/**
 * How each of these things is now, by `thingKey`: every one gets a state. A thing of another workspace is not asked about, since the
 * same id there may be something else; one of another project is, but only what is found is believed.
 */
export async function readThings(things: readonly Thing[], from: ReadAt): Promise<ReadonlyMap<string, ThingState>> {
  const out: States = new Map(), at: ReadAt = { ...from, chats: [...new Set(things.flatMap((t) => (t.kind === "work" && whereFrom(t, from.here) !== "workspace" ? [t.id] : [])))].slice(0, OVERVIEW_LIMITS.asked) };
  await Promise.all(THING_KINDS.map(async (kind) => {
    const all = things.filter((t) => t.kind === kind), here = all.filter((t) => whereFrom(t, at.here) !== "workspace"), can = canRead(kind, at.offered), read: States = new Map();
    if (here.length && can) try { await (READERS[kind] as Reader<Thing>)(here, at, askOf(kind, at), read); } catch { /* not read: each says so below */ }
    for (const t of all) {
      const where = whereFrom(t, at.here), now = read.get(thingKey(t));
      out.set(thingKey(t), where !== "here" && now?.is !== "known" ? fromElsewhere(where) : now ?? (can || !at.offered || kind === "record" ? cannotRead(kind) : notOffered(kind)));
    }
  }));
  return out;
}

// ------------------------------------------------------------------ what can be added

/** One row of the picker: the thing, and a few muted words that tell it from others of its name. */
export interface FoundThing { thing: Thing; sub: string }
/** What one app has to add: its rows, and why there are none when that needs saying. */
export interface Found { rows: FoundThing[]; note?: string }
/** Said when Schedule has events here and gives none of their names (apps/schedule/src/agentEvents.ts `busy`). */
export const EVENTS_PRIVATE = "Your own events are private to Schedule, so they are not listed here.";
/** How many folders of the workspace are looked in for the newest files. */
const FOLDERS = 8;
/** Said when no app's records could be listed. */
export const RECORDS_AWAY = "Their records can't be read now. Try again in a moment.";
const RECENT = 5, HITS = 8, TASKS_ASKED = 60, EVENTS_AHEAD = 7;
const matches = (title: string, query: string): boolean => query.toLowerCase().split(/\s+/).every((w) => title.toLowerCase().includes(w));

/** A recent file as every other one is said, from the size at the end of Files' own words ("notes · 812 B"). */
const recentWords = (path: string, said: string): string => [folderWords(path), (/(?:^|· )(\d[\d.]* [KMG]?B)$/.exec(said)?.[1] ?? "").replace(/^(\d+) B$/, (_, n) => sizeWords(Number(n)))].filter(Boolean).join(" · ");

type Finder = (query: string, at: ReadAt, ask: Ask) => Promise<{ raw: Record<string, unknown>; sub: string }[] | { rows: { raw: Record<string, unknown>; sub: string }[]; note?: string }>;
const FINDERS: Record<ThingKind, Finder> = {
  async task(query, at, ask) {
    const list = async (by: object) => {
      const board = readBoard(await ask(LIST_TASKS, { limit: TASKS_ASKED, ...by }));
      if (!board) throw new Error("The Board answered something Canvas cannot read.");
      return [...board.tasks.values()];
    };
    let rows = query ? await list({ query }) : (await list({ assignee: "me" }).catch(() => [])).filter((t) => !t.done);
    if (!query && !rows.length) rows = (await list({})).filter((t) => !t.done);
    return rows.map((t) => ({ raw: { kind: "task", id: t.id, title: oneTitle(t.title) }, sub: [t.done ? "Done" : t.column, dueWords(t.done ? undefined : t.due, at.now).text].filter(Boolean).join(" · ") }));
  },
  async note(query, at, ask) {
    const rows = listOf(rec(await ask(query ? NOTE_SEARCH : NOTE_LIST, { ...(query ? { query } : {}), limit: query ? HITS : RECENT }))?.notes);
    if (!rows) throw new Error("Notes gave no list.");
    return rows.map((n) => ({ raw: { kind: "note", id: n.id, title: oneTitle(str(n.title)) }, sub: edited(time(n.updatedAt), at.now) ?? "" }));
  },
  async event(query, at, ask) {
    const today = dayKey(new Date(at.now)), read = readEvents(await ask(EVENTS, { from: today, to: addDays(today, (query ? SPAN : EVENTS_AHEAD) - 1), limit: EVENTS_MAX }));
    if (!read) throw new Error("Schedule gave no list.");
    const rows = read.events.filter((e) => e.end.getTime() > at.now && (!query || matches(e.title, query)))
      .map((e) => ({ raw: { kind: "event", id: e.id, day: e.day, title: e.title }, sub: `${dayWords(e.day)} · ${clock(e.start)}` }));
    return { rows, ...(!rows.length && read.hidden.some((end) => end > at.now) ? { note: EVENTS_PRIVATE } : {}) };
  },
  async file(query, at, ask) {
    const row = (path: unknown, sub: string) => (typeof path === "string" ? [{ raw: { kind: "file", path, title: oneTitle(nameOf(path)) }, sub }] : []);
    if (query) {
      const rows = listOf(rec(await ask(FILE_SEARCH, { query }))?.results);
      if (!rows) throw new Error("Files gave no list.");
      // A name that matches before words inside a file.
      return [...rows.filter((r) => r.match === "name"), ...rows.filter((r) => r.match !== "name")].filter((r) => r.kind === "file").flatMap((r) => row(r.path, fileWords(str(r.path), r.size)));
    }
    const recent = at.offered?.has(FILE_RECENT) ? (listOf(rec(await ask(FILE_RECENT, { limit: RECENT }).catch(() => null))?.items) ?? []).flatMap((i) => { const path = str(rec(rec(i.open)?.params)?.path); return row(path, recentWords(path, str(i.subtitle))); }) : [];
    if (recent.length) return recent;
    // Nothing was opened yet: the newest files of the workspace folder and of the folders right in it, the newest folders first.
    const list = async (path: string) => listOf(rec(await ask(FOLDER, path ? { path } : {}))?.entries);
    const newest = (entries: Record<string, unknown>[]) => entries.filter((e) => e.blocked !== true && typeof e.path === "string").sort((a, b) => (time(b.mtime) ?? 0) - (time(a.mtime) ?? 0));
    const top = await list("");
    if (!top) throw new Error("Files gave no list.");
    const found = [...top];
    await pooled(newest(top).filter((e) => e.kind === "dir" && e.path !== "node_modules").slice(0, FOLDERS), async (d) => { found.push(...((await list(String(d.path)).catch(() => null)) ?? [])); });
    return newest(found).filter((e) => e.kind === "file").slice(0, RECENT).flatMap((e) => row(e.path, fileWords(String(e.path), e.size)));
  },
  async work(query, at, ask) {
    const o = await overview(at, ask);
    if (!o) throw new Error("The Agent gave no list.");
    return o.work.filter((w) => !query || matches(w.title, query)).map((w) => ({ raw: { kind: "work", id: w.chat, title: oneTitle(w.title) }, sub: [standWords(w), w.setup?.name].filter(Boolean).join(" · ") }));
  },
  async setup(query, at, ask) {
    const o = await overview(at, ask);
    if (!o) throw new Error("The Agent gave no list.");
    return o.setups.filter((s) => !query || matches(s.name, query)).map((s) => ({ raw: { kind: "setup", id: s.id, title: oneTitle(s.name) }, sub: s.used ? `Used ${s.used} ${s.used === 1 ? "time" : "times"}` : "Setup" }));
  },
  async app(query, _at, ask) {
    const rows = listOf(rec(await ask(BUILDER_APPS, query ? { find: query } : {}))?.apps);
    if (!rows) throw new Error("Builder gave no list.");
    return rows.flatMap((r) => {
      const id = str(r.draftId), name = str(r.name);
      if (!id || !name) return [];
      const known = appNow(r);
      return [{ raw: { kind: "app", id, title: oneTitle(name) }, sub: [known?.state, known?.line].filter(Boolean).join(" · ") }];
    });
  },
  async session(query, _at, ask) {
    const rows = listOf(rec(await ask(CREATIVE_SESSIONS, { ...(query ? { query } : {}), limit: query ? HITS : RECENT }))?.sessions);
    if (!rows) throw new Error("Creative gave no list.");
    return rows.flatMap((r) => {
      const id = str(r.id), title = str(r.title);
      if (!id || !title) return [];
      const known = sessionNow(r);
      return [{ raw: { kind: "session", id, title: oneTitle(title) }, sub: [known?.state, known?.line].filter(Boolean).join(" · ") }];
    });
  },
  async record(query, at) {
    const found = await mini.shared.find({ query, limit: query ? HITS : RECENT });
    if (!found) throw new Error("Mini gave no list.");
    const rows = found.records.map((r) => ({ raw: { kind: "record", app: r.app, key: r.key, from: r.appName, title: keptTitle(r) }, sub: [r.limited ? r.title : "", `${r.kind} in ${r.appName}`, recordNow(r, at.now).state].filter(Boolean).join(" · ") }));
    return { rows, ...(!rows.length && found.missed ? { note: RECORDS_AWAY } : {}) };
  },
};

/** The kinds this board may be offered: those whose app is here, and on a shared board only what may go on one. */
export const offeredKinds = (offered: Offered, shared: boolean): ThingKind[] => THING_KINDS.filter((k) => canRead(k, offered) && (!shared || THINGS[k].shared));

/** The things of one app to add: recent or coming ones, or those that match. Rejects when the app cannot be read. */
export async function findThings(kind: ThingKind, query: string, at: ReadAt): Promise<Found> {
  const got = await FINDERS[kind](query.trim(), at, askOf(kind, at)), { rows, note } = Array.isArray(got) ? { rows: got, note: undefined } : got, place = { workspace: at.here.workspace, ...(at.here.project ? { project: at.here.project } : {}) };
  return { rows: rows.flatMap(({ raw, sub }) => { const thing = readThing({ ...raw, place }); return thing ? [{ thing, sub }] : []; }).slice(0, query.trim() ? HITS : RECENT), ...(note ? { note } : {}) };
}
