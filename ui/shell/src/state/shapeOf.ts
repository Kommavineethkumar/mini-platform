// The shape of a team's project, kept for the next one (docs/design/project-starters.md): from what is on Board, Notes, Schedule and
// Canvas to a starter set, and a saved set read back. Pure. Only names, days, headings, checklist lines, a team's first steps and the topics of who to ask are kept; who did what, what was
// written, and descriptions stay where they are. `savedSets.ts` reads the apps and keeps the sets.
import { titleOf } from "../../../../apps/notes/src/core";
import { REPEATS, eventProblem, type ScheduleEvent } from "../../../../apps/schedule/src/model";
import type { Step } from "./firstSteps";
import { cleanName, dayFromKey, dayKey, repeatWords, type SetEvent, type SetRepeat, type SetStep, type SetTopic, type StarterSet } from "./starterSets";
import type { Topic } from "./whoToAsk";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const oneLine = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");

/** What fits in a set. More is left out, and the dialog says how many. */
export const SHAPE_MAX = { task: 40, note: 6, event: 12, column: 6, step: 10, topic: 30 } as const;
/** Sets a workspace keeps. */
export const SETS_MAX = 12;
export const SET_NAME_MAX = 40;
const TITLE = 120, LINES = 60, NOTE_CHARS = 6000;

export type ShapeKind = keyof typeof SHAPE_MAX;
export const SHAPE_KINDS = Object.keys(SHAPE_MAX) as ShapeKind[];
export type ShapeItem = { id: string; title: string } & (
  | { kind: "task"; due: string | null }
  | { kind: "note"; lines: string[] }
  | { kind: "event"; event: ScheduleEvent }
  | { kind: "column" }
  /** `opens`: the note it leads to, when that one could be in the set too. */
  | { kind: "step"; opens?: { id: string; title: string } }
  | { kind: "topic"; covers: string }
);
export interface Shape { items: ShapeItem[]; /** How many of each kind there are beyond what fits. */ more: Record<ShapeKind, number> }

export interface Raw { /** Board's own answer. */ board: unknown; /** The rooms' values by id. */ notes: Iterable<[string, unknown]>; events: Iterable<[string, unknown]>; shapes: Iterable<[string, unknown]>; /** Notes on the team shelf, the first first. */ shelf: readonly string[]; /** The team's own first steps, and who to ask about what. */ steps?: readonly Step[]; topics?: readonly Topic[]; /** The app whose items are notes. */ notesApp?: string }

/** What a note is made of without what was written in it: its headings, and its checklists with nothing ticked. */
export function noteLines(text: string): string[] {
  const out: string[] = [];
  let fence = "", titled = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim(), mark = /^(```|~~~)/.exec(line)?.[1];
    if (!titled) { if (line) titled = true; continue; }
    if (mark && (!fence || fence === mark)) { fence = fence ? "" : mark; continue; }
    if (fence) continue;
    const head = /^(#{1,6})\s+(\S.*)$/.exec(line), todo = /^[-*+]\s+\[[ xX]\]\s+(\S.*)$/.exec(line), words = oneLine((head?.[2] ?? todo?.[1] ?? "").replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_m, a, b) => b ?? a), TITLE);
    if (words) out.push(head ? `${head[1]} ${words}` : `- [ ] ${words}`);
    if (out.length === LINES) break;
  }
  return out;
}

const cut = <T,>(all: T[], kind: ShapeKind, more: Shape["more"]): T[] => { more[kind] = Math.max(0, all.length - SHAPE_MAX[kind]); return all.slice(0, SHAPE_MAX[kind]); };

/** Everything here that a set could hold, in the order it is shown. */
export function shapeOf(raw: Raw): Shape {
  const more: Shape["more"] = { task: 0, note: 0, event: 0, column: 0, step: 0, topic: 0 }, items: ShapeItem[] = [];
  const tasks = (isObj(raw.board) && Array.isArray(raw.board.tasks) ? raw.board.tasks : []).filter(isObj).flatMap((t) => {
    const title = oneLine(t.title, TITLE), due = typeof t.due === "string" && dayFromKey(t.due) ? t.due : null;
    return title && typeof t.id === "string" ? [{ kind: "task" as const, id: `task-${t.id}`, title, due }] : [];
  });
  items.push(...cut(tasks.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999")), "task", more));

  // What the shelf keeps first: a set's first note is the one its tasks link to. Then the ones with some structure, the oldest first.
  const at = (id: string) => { const i = raw.shelf.indexOf(id); return i < 0 ? raw.shelf.length : i; };
  const notes = [...raw.notes].flatMap(([id, v]) => {
    if (!isObj(v) || typeof v.text !== "string" || !v.text.trim() || v.trashedAt !== undefined || (v.kind !== undefined && v.kind !== "note")) return [];
    return [{ kind: "note" as const, id: `note-${id}`, title: oneLine(titleOf(v.text), TITLE), lines: noteLines(v.text), shelf: at(id), made: typeof v.createdAt === "number" ? v.createdAt : 0 }];
  }).sort((a, b) => a.shelf - b.shelf || Number(!a.lines.length) - Number(!b.lines.length) || a.made - b.made);
  items.push(...cut(notes, "note", more).map(({ shelf: _s, made: _m, ...n }) => n));

  const events = [...raw.events].flatMap(([id, v]) => (eventProblem(v) === null ? [{ kind: "event" as const, id: `event-${id}`, title: oneLine((v as ScheduleEvent).title, TITLE), event: v as ScheduleEvent }] : []));
  const series = (e: ScheduleEvent) => (e.repeat && e.repeat !== "none" ? 0 : 1);
  items.push(...cut(events.sort((a, b) => series(a.event) - series(b.event) || a.event.start - b.event.start), "event", more));

  const frames = [...raw.shapes].flatMap(([id, v]) => {
    const title = isObj(v) && v.kind === "frame" ? oneLine(v.text, TITLE) : "";
    return title && isObj(v) ? [{ kind: "column" as const, id: `column-${id}`, title, x: Number(v.x) || 0, y: Number(v.y) || 0 }] : [];
  }).sort((a, b) => a.x - b.x || a.y - b.y);
  items.push(...cut(frames, "column", more).map(({ x: _x, y: _y, ...f }) => f));

  const steps = (raw.steps ?? []).flatMap((s): ShapeItem[] => {
    const title = oneLine(s.text, TITLE), to = s.item && s.item.app === raw.notesApp ? items.find((i) => i.kind === "note" && i.id === `note-${s.item?.key}`) : undefined;
    return title ? [{ kind: "step", id: `step-${s.id}`, title, ...(to ? { opens: { id: to.id, title: to.title } } : {}) }] : [];
  });
  items.push(...cut(steps, "step", more));
  // Never the person: who looks after it is somebody else's to say in the next project.
  const topics = (raw.topics ?? []).flatMap((t): ShapeItem[] => { const title = oneLine(t.topic, TITLE); return title ? [{ kind: "topic", id: `topic-${t.id}`, title, covers: oneLine(t.note, TITLE) }] : []; });
  items.push(...cut(topics, "topic", more));
  return { items, more };
}

/** The day it most likely led up to: the last day anything is due, else the last single meeting, else none. */
export function lastDay(items: readonly ShapeItem[]): string | null {
  const due = items.flatMap((i) => (i.kind === "task" && i.due ? [i.due] : [])), met = items.flatMap((i) => (i.kind === "event" && (i.event.repeat ?? "none") === "none" ? [dayKey(i.event.start)] : []));
  return (due.length ? due : met).sort().at(-1) ?? null;
}

// ---------------------------------------------------------------- the name inside the words

const NAME = "{name}";
/** The text with the project's name marked wherever it stands as a word of its own. */
export function withoutName(text: string, name: string): string {
  // What reads like a mark already is somebody's own words.
  const own = text.replace(/\{(name|date)\}/g, "$1"), word = cleanName(name);
  if (!word) return own;
  return own.replace(new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu"), () => NAME);
}
/** A title in parts, for showing where the next name will stand. */
export const nameParts = (text: string, name: string): string[] => withoutName(text, name).split(NAME);

const daysFrom = (ref: Date, d: Date): number => Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(ref.getFullYear(), ref.getMonth(), ref.getDate())) / 864e5);
const far = (n: number): number => Math.min(730, Math.max(-730, n));
const daysWord = (n: number): string => { const a = Math.abs(n), w = a >= 14 && a % 7 === 0 ? `${a / 7} weeks` : `${a} ${a === 1 ? "day" : "days"}`; return n === 0 ? "On the day" : n < 0 ? `${w} before` : `${w} after`; };

/** One line under an item: exactly what is kept of it besides its name. */
export function shapeLine(i: ShapeItem, date: string): string {
  const ref = dayFromKey(date);
  if (i.kind === "column") return "An empty column";
  if (i.kind === "step") return i.opens ? `Opens the note ${i.opens.title}, if you keep that too` : "";
  if (i.kind === "topic") return i.covers;
  if (i.kind === "note") return i.lines.length ? i.lines.map((l) => l.replace(/^(#{1,6}|- \[ \]) /, "")).join(", ") : "Its name only";
  if (i.kind === "task") return !i.due ? "No day" : ref ? daysWord(daysFrom(ref, dayFromKey(i.due) ?? ref)) : "";
  const { event: e } = i, time = new Date(e.start).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (e.repeat && e.repeat !== "none") return `${repeatWords(e.repeat, e.every)}${e.repeat === "weekly" ? ` on ${new Date(e.start).toLocaleDateString(undefined, { weekday: "long" })}` : ""} at ${time}`;
  return ref ? `${daysWord(daysFrom(ref, new Date(e.start)))}, at ${time}` : `At ${time}`;
}

/** The chosen items as a set. `name` is what the project was called: it gives way to the next one's. */
export function setFrom(items: readonly ShapeItem[], ask: { id: string; setName: string; name: string; date: string }): StarterSet | null {
  const ref = dayFromKey(ask.date);
  if (!ref) return null;
  const words = (t: string) => withoutName(t, ask.name), day = (d: Date) => far(daysFrom(ref, d));
  const tasks = items.flatMap((i) => (i.kind === "task" ? [{ title: words(i.title), day: i.due ? day(dayFromKey(i.due) ?? ref) : null }] : []));
  const notes = items.flatMap((i) => (i.kind === "note" ? [{ title: words(i.title), text: words(i.lines.map((l, n) => (n && l.startsWith("#") ? `\n${l}` : l)).join("\n")).slice(0, NOTE_CHARS) }] : []));
  const events = items.flatMap((i): SetEvent[] => {
    if (i.kind !== "event") return [];
    const { event: e } = i, from = new Date(e.start), until = e.until ? dayFromKey(e.until) : null;
    return [{
      title: words(i.title), kind: e.kind, day: day(from), minutes: Math.round((e.end - e.start) / 60_000), at: from.getHours() * 60 + from.getMinutes(),
      ...(e.repeat && e.repeat !== "none" ? { repeat: e.repeat, ...(e.every && e.every > 1 ? { every: e.every } : {}), ...(e.count ? { count: e.count } : {}), ...(until ? { endDay: day(until) } : {}), ...(e.repeat === "weekly" ? { weekday: from.getDay() } : {}) } : {}),
    }];
  });
  const columns = items.flatMap((i) => (i.kind === "column" ? [{ title: words(i.title), stickies: [""] }] : []));
  const kept = items.filter((i) => i.kind === "note").map((i) => i.id);
  const steps = items.flatMap((i): SetStep[] => { if (i.kind !== "step") return []; const n = kept.indexOf(i.opens?.id ?? ""); return [{ text: words(i.title), ...(n < 0 ? {} : { note: n }) }]; });
  const topics = items.flatMap((i): SetTopic[] => (i.kind === "topic" ? [{ topic: words(i.title), ...(i.covers ? { covers: words(i.covers) } : {}) }] : []));
  const first = Math.min(0, ...tasks.flatMap((t) => (t.day === null ? [] : [t.day])), ...events.filter((e) => !e.repeat).map((e) => e.day));
  return { ...OWN, id: ask.id, name: oneLine(ask.setName, SET_NAME_MAX), dateIn: Math.max(7, -first), tasks, notes, events, ...(columns.length ? { board: { title: NAME, columns } } : {}), ...(steps.length ? { steps } : {}), ...(topics.length ? { topics } : {}) };
}
/** What a team's set asks, whatever it was about. */
const OWN = { blurb: "", nameLabel: "What is it about?", dateLabel: "The day it leads up to" } as const;

// ---------------------------------------------------------------- as it is kept

export interface SavedSet { set: StarterSet; by: { id: string; name: string }; at: number; seq: number; value: unknown }
/** The entry's value: the set, who saved it and when. */
export const savedValue = (set: StarterSet, byName: string, at: number): Record<string, unknown> => ({ v: 1, name: set.name, dateIn: set.dateIn, tasks: set.tasks, notes: set.notes, events: set.events, ...(set.board ? { columns: set.board.columns.map((c) => c.title) } : {}), ...(set.steps ? { steps: set.steps } : {}), ...(set.topics ? { topics: set.topics } : {}), byName, at });

const whole = (v: unknown, min: number, max: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null);
const objs = (v: unknown, max: number): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj).slice(0, max) : []);
const KINDS = ["meeting", "brainstorm", "build", "review"] as const;

/** A saved set, read as somebody else's word: what is not right is left out, and a set with nothing left is none. */
export function parseSaved(e: { id: string; value: unknown; seq: number; by: string; at: number }): SavedSet | null {
  const v = e.value;
  if (!isObj(v) || v.v !== 1) return null;
  const name = oneLine(v.name, SET_NAME_MAX), title = (x: Record<string, unknown>) => oneLine(x.title, TITLE);
  const tasks = objs(v.tasks, SHAPE_MAX.task).flatMap((t) => (title(t) ? [{ title: title(t), day: whole(t.day, -730, 730) }] : []));
  const notes = objs(v.notes, SHAPE_MAX.note).flatMap((n) => (title(n) ? [{ title: title(n), text: typeof n.text === "string" ? n.text.slice(0, NOTE_CHARS) : "" }] : []));
  const events = objs(v.events, SHAPE_MAX.event).flatMap((x): SetEvent[] => {
    const kind = KINDS.find((k) => k === x.kind), day = whole(x.day, -730, 730), minutes = whole(x.minutes, 5, 14 * 1440), at = whole(x.at, 0, 1439);
    const repeat = x.repeat === "none" ? undefined : (REPEATS as readonly unknown[]).includes(x.repeat) ? (x.repeat as SetRepeat) : undefined;
    if (!title(x) || !kind || day === null || minutes === null || at === null || (x.repeat !== undefined && !repeat) || (repeat && minutes > 23 * 60)) return [];
    const every = repeat === "weekdays" ? null : whole(x.every, 2, 99), count = whole(x.count, 1, 999), endDay = whole(x.endDay, -730, 730), weekday = whole(x.weekday, 0, 6);
    return [{ title: title(x), kind, day, minutes, at, ...(repeat ? { repeat, ...(every ? { every } : {}), ...(count ? { count } : {}), ...(endDay !== null ? { endDay } : {}), ...(weekday !== null ? { weekday } : {}) } : {}) }];
  });
  const columns = (Array.isArray(v.columns) ? v.columns : []).map((c) => oneLine(c, TITLE)).filter(Boolean).slice(0, SHAPE_MAX.column);
  const steps = objs(v.steps, SHAPE_MAX.step).flatMap((s): SetStep[] => {
    // Counted among the notes as they were kept, so one that was left out here leaves its step without a note.
    const text = oneLine(s.text, TITLE), n = whole(s.note, 0, SHAPE_MAX.note - 1), to = n === null ? "" : oneLine(objs(v.notes, SHAPE_MAX.note)[n]?.title, TITLE), at = to ? notes.findIndex((x) => x.title === to) : -1;
    return text ? [{ text, ...(at < 0 ? {} : { note: at }) }] : [];
  });
  const topics = objs(v.topics, SHAPE_MAX.topic).flatMap((t): SetTopic[] => { const topic = oneLine(t.topic, TITLE), covers = oneLine(t.covers, TITLE); return topic ? [{ topic, ...(covers ? { covers } : {}) }] : []; });
  if (!name || !(tasks.length + notes.length + events.length + columns.length + steps.length + topics.length)) return null;
  const has = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
  const parts = [...has(tasks.length, "task", "tasks"), ...has(notes.length, "note", "notes"), ...has(events.length, "event", "events"), ...has(columns.length, "column", "columns"), ...has(steps.length, "first step", "first steps"), ...has(topics.length, "topic to ask about", "topics to ask about")];
  const set: StarterSet = { ...OWN, id: e.id, name, blurb: parts.join(", "), dateIn: whole(v.dateIn, 0, 730) ?? 28, tasks, notes, events, ...(columns.length ? { board: { title: NAME, columns: columns.map((c) => ({ title: c, stickies: [""] })) } } : {}), ...(steps.length ? { steps } : {}), ...(topics.length ? { topics } : {}) };
  return { set, by: { id: e.by, name: oneLine(v.byName, 60) || "A teammate" }, at: typeof v.at === "number" && Number.isFinite(v.at) ? Math.min(v.at, Date.now()) : e.at, seq: e.seq, value: v };
}
