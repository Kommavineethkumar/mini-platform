// Fill in hours from your day (Labs, Capital's own `labsFillHours` setting, off by default). Mini already knows most of a day:
// the meetings on Schedule, the blocks Focus kept, the tasks finished on the Board. Here that becomes one proposed hour for each
// clock hour that has nothing yet, and a way to close a planned hour that went as planned. Pure: FillHours.tsx asks and draws,
// and nothing is saved before the person presses for it. The other apps are only read.
import type { Row } from "./core";
import { clockAt, DAY, HOUR, takenStarts, toMinutes, toTime } from "./dayTime";
import type { Links } from "./day/onSchedule";
import { boardDone, dueOf, knownCategory, lastCategory, rec, str, title as clean } from "./planDay";
import { addDays } from "./planTimes";

export const FILL_KEY = "labsFillHours";
export const fillOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[FILL_KEY] === true;

/** Yesterday is still offered until this many minutes into the next day. */
export const YESTERDAY_UNTIL = 12 * HOUR;
/** Less than this of an hour says nothing about it. */
const PART = 15;
/** Something this small beside the main thing is not worth a word in the notes. */
const NAMED = 10;
/** An event longer than this (a holiday, a trip) names the day and does not fill it. */
const LONG = 12 * HOUR;
/** A task is finished at the end of the work on it, so it counts for the time just before. */
const BEFORE_DONE = 30;
const NAMES_MAX = 10;

/** `team`: on a shared schedule, and not known to be the person's. */
export type Kind = "meeting" | "focus" | "team" | "private" | "task";
/** Something that took time on a day, in minutes since its midnight. */
export interface Took {
  kind: Kind; title: string; from: number; to: number;
  /** How long it lasted when that is less than from its start to its end (a focus block that was paused). */
  minutes?: number;
  category?: string;
  /** The planned hour, or the Board task, a focus block was started for. */
  hourId?: string; taskId?: string;
  interruptions?: number;
}

const PRIVATE = "A private event";
const sameDay = (d: Date, day: string) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` === day;

/** A local `YYYY-MM-DDTHH:mm` as minutes of `day`, held to that day. */
function minuteOf(stamp: unknown, day: string): number | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(str(stamp)), at = toMinutes(m?.[2]);
  if (!m?.[1] || at === null) return null;
  return m[1] < day ? 0 : m[1] > day ? DAY : at;
}

/**
 * The events of `day` in Schedule's answer. `shared`: other people use this workspace, so one with no word on whose it is may be
 * anyone's, and an Only me event keeps its title to itself. Null when Schedule could not say.
 */
export function eventsOn(answer: unknown, day: string, shared: boolean): Took[] | null {
  const a = rec(answer);
  if (!a || !Array.isArray(a.events) || a.problem !== undefined) return null;
  return a.events.flatMap((x): Took[] => {
    const e = rec(x), from = minuteOf(e?.start, day), to = minuteOf(e?.end, day);
    const own = e?.mine ?? e?.yours, name = clean(e?.title);
    if (!e || from === null || to === null || to <= from || to - from > LONG || own === false) return [];
    if (e.busy === true || !name || (shared && e.private === true)) return [{ kind: "private", title: PRIVATE, from, to }];
    return [{ kind: shared && own !== true ? "team" : "meeting", title: name, from, to }];
  });
}

/** Without the events Capital put on Schedule for its own hours: they say what was planned, not that it happened. */
export function withoutPlans(took: readonly Took[], links: Links, day: string): Took[] {
  const plans = Object.values(links).filter(l => sameDay(new Date(l.start), day)).map(l => { const d = new Date(l.start), from = d.getHours() * HOUR + d.getMinutes(); return { from, to: Math.min(DAY, from + Math.round((l.end - l.start) / 60_000)), title: l.title }; });
  return took.filter(t => !((t.kind === "meeting" || t.kind === "private") && plans.some(p => p.from === t.from && p.to === t.to && (t.kind === "private" || plain(p.title) === plain(t.title)))));
}

/** The finished focus blocks of `day`. Null when Focus answered something else. */
export function blocksOn(answer: unknown, day: string): Took[] | null {
  const list = rec(answer)?.digests;
  if (!Array.isArray(list)) return null;
  return list.flatMap((x): Took[] => {
    const b = rec(x), start = new Date(str(b?.startedAt)), minutes = Number(b?.focusedMin);
    if (!b || !Number.isFinite(start.getTime()) || !sameDay(start, day) || !(minutes > 0)) return [];
    const from = start.getHours() * HOUR + start.getMinutes();
    const wall = Math.round((Date.parse(str(b.completedAt)) - start.getTime()) / 60_000);
    // A short pause belongs to the block; after a long one nothing says when the rest was, so it counts from its start.
    const long = Number.isFinite(wall) && wall >= minutes && wall - minutes <= PART ? wall : minutes;
    const pauses = Number(b.pauses);
    return [{
      kind: "focus", title: clean(b.title) || "Focus block", from, to: Math.min(DAY, from + long), minutes,
      ...(knownCategory(b.category) ? { category: str(b.category) } : {}),
      ...(str(b.linkedHourId) ? { hourId: str(b.linkedHourId) } : {}), ...(str(b.linkedTaskId) ? { taskId: str(b.linkedTaskId) } : {}),
      ...(Number.isInteger(pauses) && pauses > 0 ? { interruptions: pauses } : {}),
    }];
  });
}

/** The Board's tasks finished on `day`. A board keeps no finish time, so one counts by its last change, as in the Board's own report. */
export function finishedOn(answer: unknown, day: string, personal: boolean): Took[] | null {
  const r = rec(answer);
  if (!r || !Array.isArray(r.tasks)) return null;
  const done = boardDone(r);
  return r.tasks.flatMap((x): Took[] => {
    const t = rec(x), name = clean(t?.title), at = new Date(Number(t?.updatedAt));
    if (!t || !done || str(t.columnId) !== done || !name || !Number.isFinite(at.getTime()) || !sameDay(at, day)) return [];
    if (personal && /^(?:bot|agent):/.test(str(t.assignee))) return [];
    const to = at.getHours() * HOUR + at.getMinutes();
    return [{ kind: "task", title: name, from: Math.max(0, to - BEFORE_DONE), to, ...(str(t.id) ? { taskId: str(t.id) } : {}) }];
  });
}

/** One line of the list: an hour to add, or a planned one to close. */
export interface Offer {
  key: string; start: number; kind: Kind; title: string; category: string;
  /** Where it comes from, in words. */
  from: string;
  notes: string; interruptions: number;
  /** Known to be the person's time; anything less certain stays out unless they tick it. */
  sure: boolean;
  /** The planned hour this closes. */
  hour?: Row;
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** The same thing by its name: the same words, or all of the shorter name inside the longer one when it has at least two words. */
export function sameThing(a: string, b: string): boolean {
  const [short = "", long = ""] = [plain(a), plain(b)].sort((x, y) => x.length - y.length);
  return short !== "" && (short === long || (short.includes(" ") && ` ${long} `.includes(` ${short} `)));
}

/** The category the person gave the same title last, else what the block said, else the one used last. */
export function guessCategory(name: string, hours: readonly Row[], hint?: string): string {
  let best = "", category = "";
  for (const h of hours) {
    const at = `${str(h.date)}T${str(h.startTime)}`;
    if (at > best && knownCategory(h.category) && [h.intention, h.actualActivity].some(t => plain(str(t)) === plain(name))) { best = at; category = str(h.category); }
  }
  return category || hint || lastCategory(hours);
}

const overlap = (t: Took, start: number) => Math.max(0, Math.min(t.to, start + HOUR) - Math.max(t.from, start));
const lasts = (t: Took) => Math.min(t.minutes ?? t.to - t.from, t.to - t.from);
const RANK: Record<Kind, number> = { meeting: 0, focus: 0, team: 1, private: 2, task: 3 };

/** The clock hours something stands for: as many as it lasted, the ones it took most of. A 50 minute block is one hour, wherever it began. */
function hoursOf(t: Took, spent: number): number[] {
  if (t.kind !== "task" && lasts(t) < PART) return [];
  const all = Array.from({ length: 24 }, (_, h) => h * HOUR).map(start => ({ start, part: overlap(t, start) })).filter(h => h.part > 0).sort((a, b) => b.part - a.part || a.start - b.start);
  const enough = all.filter(h => h.part >= PART);
  return (enough.length ? enough : all.slice(0, 1)).slice(0, Math.max(0, Math.max(1, Math.round(lasts(t) / HOUR)) - spent)).map(h => h.start);
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const timeWords = (minutes: number) => (minutes >= HOUR ? "the whole hour" : count(minutes, "minute"));
function fromWords(kind: Kind, group: readonly Took[], minutes: number, interruptions: number): string {
  const long = timeWords(minutes), last = group[group.length - 1];
  const breaks = interruptions ? `, ${count(interruptions, "interruption")}` : "";
  switch (kind) {
    case "meeting": return `On your schedule, ${long}`;
    case "team": return `On the shared schedule, ${long}`;
    case "private": return `On your schedule without its name, ${long}`;
    case "task": return `Finished on the Board at ${clockAt(last?.to ?? 0)}`;
    default: return `${group.length > 1 ? `${group.length} focus blocks` : "Focus block"}, ${long}${breaks}`;
  }
}
/** What else the hour held, for its notes. Events of others and private ones are never written down unasked. */
function alsoWords(others: readonly Took[]): string {
  const names = (list: readonly Took[]) => [...new Set(list.map(t => t.title))].slice(0, NAMES_MAX).join(", ");
  const beside = names(others.filter(t => RANK[t.kind] === 0)), finished = names(others.filter(t => t.kind === "task"));
  return [beside && `Also: ${beside}`, finished && `Finished: ${finished}`].filter(Boolean).join(". ");
}

/** The name an offer is remembered by when it is left out. */
const keyOf = (day: string, start: number, hour?: Row) => `${day} ${hour ? hour.id : toTime(start)}`;
/** One brought in from an old backup may lack what closing it here needs. */
const closable = (h: Row) => h.status === "planned" && typeof h.updatedAt === "string" && !!knownCategory(h.category) && ["human", "agent", "oversight"].includes(str(h.workMode)) && clean(h.intention) !== "";

/**
 * What to offer for `day`, in clock order: whole hours that are over by `until` (minutes; the full day for yesterday). An hour
 * with anything planned or closed in it is never offered again; a planned one is offered as closed when the day shows it.
 */
export function offersFor(took: readonly Took[], hours: readonly Row[], day: string, until: number, left: ReadonlySet<string> = new Set()): Offer[] {
  const mine = hours.filter(h => h.date === day), starts = takenStarts(hours, day);
  const planned: Offer[] = mine.flatMap(hour => {
    const start = toMinutes(hour.startTime), name = clean(hour.intention);
    if (start === null || start + HOUR > until || !closable(hour)) return [];
    const same = took.filter(t => t.hourId === hour.id || (t.kind !== "private" && sameThing(t.title, name) && (t.kind === "task" || overlap(t, start) >= NAMED)));
    const main = same.find(t => t.kind !== "task") ?? same[0];
    if (!main) return [];
    const group = same.filter(t => t.kind === main.kind);
    const interruptions = group.reduce((n, t) => n + (t.interruptions ?? 0), 0);
    const minutes = Math.min(HOUR, group.reduce((n, t) => n + lasts(t), 0));
    const others = took.filter(t => !same.includes(t) && overlap(t, start) >= NAMED);
    return [{ key: keyOf(day, start, hour), start, kind: main.kind, title: main.title, category: str(hour.category), from: `Planned. ${fromWords(main.kind, group, minutes, interruptions)}`, notes: alsoWords(others), interruptions, sure: true, hour }];
  });

  // A finished task that has its hour already, or was worked on in a block or a meeting, says nothing new.
  const worked = new Set(took.flatMap(t => (t.kind !== "task" && t.taskId ? [t.taskId] : [])));
  const known = [...mine.map(h => str(h.intention)), ...took.filter(t => t.kind !== "task").map(t => t.title)];
  const items = took.filter(t => t.kind !== "task" || (!(t.taskId && worked.has(t.taskId)) && !known.some(k => sameThing(k, t.title))));
  // A block started from one of today's hours already has that hour, wherever it ran.
  const claims = items.map(t => ({ t, at: hoursOf(t, t.hourId && mine.some(h => h.id === t.hourId && toMinutes(h.startTime) !== null && !hoursOf(t, 0).includes(toMinutes(h.startTime) as number)) ? 1 : 0) }));

  const added: Offer[] = Array.from({ length: 24 }, (_, h) => h * HOUR).flatMap((start): Offer[] => {
    if (start + HOUR > until || starts.some(s => Math.abs(s - start) < HOUR)) return [];
    const groups = new Map<string, { kind: Kind; list: Took[]; part: number; from: number }>();
    for (const { t, at } of claims) {
      if (!at.includes(start)) continue;
      const k = `${RANK[t.kind]} ${plain(t.title)}`, g = groups.get(k) ?? { kind: t.kind, list: [], part: 0, from: t.from };
      g.list.push(t); g.part += overlap(t, start); g.from = Math.min(g.from, t.from);
      groups.set(k, g);
    }
    const [main] = [...groups.values()].sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.part - a.part || a.from - b.from);
    const first = main?.list[0];
    if (!main || !first) return [];
    // Counted once for a block that stands for more than one hour.
    const interruptions = main.list.reduce((n, t) => n + (hoursOf(t, 0)[0] === start ? t.interruptions ?? 0 : 0), 0);
    const others = items.filter(t => !main.list.includes(t) && overlap(t, start) >= NAMED && plain(t.title) !== plain(first.title));
    return [{
      key: keyOf(day, start), start, kind: main.kind, title: first.title, category: guessCategory(first.title, hours, main.list.find(t => t.category)?.category),
      from: fromWords(main.kind, main.list, Math.min(HOUR, main.part), interruptions), notes: alsoWords(others), interruptions, sure: RANK[main.kind] === 0,
    }];
  });
  return [...planned, ...added].filter(o => !left.has(o.key)).sort((a, b) => a.start - b.start);
}

const listed = (words: string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1] ?? ""}`);
/** The quiet line: "5 hours of today are not here yet: 2 meetings and 3 focus blocks." */
export function lineWords(offers: readonly Offer[], day: "today" | "yesterday"): string {
  const added = offers.filter(o => !o.hour), closes = offers.length - added.length;
  const names: [Kind[], string][] = [[["meeting"], "meeting"], [["focus"], "focus block"], [["team"], "shared event"], [["private"], "private event"], [["task"], "finished task"]];
  const parts = names.flatMap(([kinds, word]) => { const n = new Set(added.filter(o => kinds.includes(o.kind)).map(o => (o.kind === "private" ? o.key : plain(o.title)))).size; return n ? [count(n, word)] : []; });
  return [
    added.length ? `${count(added.length, "hour")} of ${day} ${added.length === 1 ? "is" : "are"} not here yet: ${listed(parts)}.` : "",
    closes ? `${count(closes, "planned hour")}${added.length ? "" : ` of ${day}`} can be finished with what happened.` : "",
  ].filter(Boolean).join(" ");
}

/** What the person changed about an offer before adding it. */
export interface Edit { ticked?: boolean; title?: string; category?: string; value?: number }
export const isTicked = (o: Offer, e: Edit | undefined): boolean => e?.ticked ?? o.sure;

/** How to save the ticked ones: each whole, as closed, so one Undo takes each back. No rating is made up for one without a value. */
export function toSave(offers: readonly Offer[], edits: Readonly<Record<string, Edit>>, day: string, now: Date): { action: string; input: object }[] {
  return offers.filter(o => isTicked(o, edits[o.key])).map(o => {
    const e = edits[o.key] ?? {}, did = clean(e.title) || o.title, category = e.category ?? o.category;
    const closed = { category, status: "completed", actualActivity: did, output: "", interruptions: o.interruptions, notes: o.notes, followUp: "", ...(e.value ? { score: e.value } : {}) };
    if (o.hour) return { action: "hour.restore", input: { hour: { ...o.hour, ...closed }, expectedUpdatedAt: o.hour.updatedAt } };
    // Its id says its hour, so the same hour pressed in two windows is there once.
    const id = `fill-${day}-${toTime(o.start).replace(":", "")}`;
    return { action: "hour.restore", input: { hour: { id, date: day, startTime: toTime(o.start), intention: did, workMode: "human", expectedOutput: "", createdAt: now.toISOString(), ...closed } } };
  });
}

/** "Add 5 hours", "Finish 2 hours", "Add 4 hours and finish 1". */
export function pressWords(offers: readonly Offer[], done = false): string {
  const closes = offers.filter(o => o.hour).length, adds = offers.length - closes;
  const [add, close] = done ? ["Added", "Finished"] : ["Add", "Finish"];
  return adds && closes ? `${add} ${count(adds, "hour")} and ${close.toLowerCase()} ${closes}` : closes ? `${close} ${count(closes, "hour")}` : `${add} ${count(adds, "hour")}`;
}

// ------------------------------------------------------------------ what was left out

export const LEFT_KEY = "capital.fill.left";
const LEFT_MAX = 100;
/** The offers left out, as kept; those of days that are no longer offered are dropped. */
export function leftOf(stored: unknown, today: string): string[] {
  const keys = rec(stored)?.keys;
  return Array.isArray(keys) ? keys.filter((k): k is string => typeof k === "string" && dueOf(k) >= addDays(today, -1)).slice(-LEFT_MAX) : [];
}
