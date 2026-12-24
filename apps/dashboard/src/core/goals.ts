// Team goals: a few things a team works toward together, each a number to reach or simply done or not. Pure: what is in the shared
// room, what each goal comes to, and the words. goalsState.ts holds the room; ui/Goals.tsx, ui/GoalPanel.tsx and
// ui/GoalDialog.tsx draw it.
//
// Every press of "One more" is an entry of its own, so two people who press in the same second both count, and so does a press made
// offline that arrives an hour later. A number somebody types is different: two people who both type 15 mean the same 15.
//
//   goal.<goal>          the words, the number to reach, the day, and where it started. `gone`: removed, kept a day for Undo.
//   step.<goal>.<step>   one press: how much it adds. Never changed, only taken away again.
//   sum.<goal>.<person>  what that person's older presses add up to, with the ids it holds (`in`). A press that is in it does not
//                        count a second time, whether or not its own entry is still there.
//   now.<goal>           the number last typed, as what comes on top of all presses (`off`), or whether it is done. Written only
//                        over the one its writer read, so of two numbers typed at once the second person is told.
//   told.<goal>.<typed>  who typed it, by how much that moved the goal, and the note. It says nothing until `now` names it (`refs`).
//
// A goal with `tasks` counts itself from Board (goalTasks.ts). What was pressed and typed before stays, and counts again once
// somebody moves it by hand again.
//
// The goal is at: `off` (or where it started) + every sum + every press that is in no sum. That holds in any order of arrival.
import { dayNumber, dayShown, daysLeft } from "./dates";
import { AMOUNT_MAX, isAmount, shown } from "./amounts";
import { ruleOf, sameRule, type Look, type TaskRule } from "./goalTasks";
import { dayWords, type RoomEntry } from "./teamLinks";
import { plain } from "./teamToday";

export const GOALS_ROOM = "goals";
/** The goals as this computer last saw them, in `storage.kv` (per workspace). */
export const GOALS_LAST_KEY = "dashboard.goals.last";
/** Kept in `storage.kv` (per workspace, this person's): true once they hid the card. */
export const GOALS_HIDDEN_KEY = "dashboard.goals.hidden";
export const TITLE_MAX = 80, UNIT_MAX = 20, NOTE_MAX = 120;
/** On the way at once: a few that everybody remembers. */
export const OPEN_MAX = 5;
/** With the reached ones. */
export const GOALS_MAX = 20;
/** Entries the room may hold before a new goal waits. The Portal takes 2000. */
export const ROOM_MAX = 1500;
/** Shown at most: a few more than may be added, for goals added by several people at the same moment. */
const SHOWN_MAX = 25;
/** Steps a goal shows, and keeps one by one. */
export const LOG_MAX = 20;
/** Older presses of one person are added up once there are this many, and none that is younger than this: it may still be undone. */
const FOLD_MIN = 5, FOLD_MAX = 200, FOLD_AFTER_MS = 10 * 60_000;
/** Ids a sum keeps of presses that are cleared already: one that is sent twice does not count twice. */
const IN_KEPT = 150, IN_MAX = 1200;
const NAME_MAX = 64, DAY_MS = 24 * 3_600_000;
/** Presses of one person this close together read as one step. */
const TOGETHER_MS = 10 * 60_000;

/** `name`: how the writer is called, as they were when they wrote it. Who they are is only ever `by`. Every number is in thousandths (amounts.ts). */
export interface GoalValue { title: string; name: string; born: number; start: number; target?: number; unit?: string; day?: string; keep?: true; gone?: true; did?: "changed" | "back"; tasks?: TaskRule }
export interface StepValue { d: number; name: string; note?: string }
/** `upto`: the last of the presses in it, by the Portal's number. What came before is not known one by one any more. */
export interface SumValue { n: number; in: string[]; upto: number }
export interface NowValue { off?: number; done?: boolean; refs: string[]; upto?: number }
export interface ToldValue { d: number; name: string; done?: boolean; note?: string }
export type GoalsValue = GoalValue | StepValue | SumValue | NowValue | ToldValue;
/** What a person fills in. */
export interface GoalFields { title: string; target?: number; unit?: string; day?: string; /** Where it is now, when it gets its number. */ at?: number; /** It counts itself from these. */ tasks?: TaskRule }

export interface Step { id: string; by: string; name: string; at: number; seq: number; pending: boolean; note: string; from: number; to: number; /** Typed, not pressed. */ typed: boolean; done?: boolean }
export interface Goal {
  key: string; title: string; target: number | null; unit: string; day?: string; keep: boolean; born: number; start: number;
  by: string; name: string; at: number; did?: GoalValue["did"]; seq: number; pending: boolean;
  /** Where it is. */
  total: number;
  /** The number to reach is below where it started: fewer is better. */
  down: boolean;
  reached: boolean;
  /** How much of the way is gone, 0 to 1. */
  share: number;
  /** The entry behind the typed number (its `seq`, 0 for none), and who wrote it. */
  nowSeq: number; nowBy: string; off?: number;
  /** The last steps, the latest first. */
  log: Step[];
  /** When it was last moved, or added. */
  movedAt: number;
  /** It counts itself from these tasks: `look` is what this person's Mini knows of them, `hand` the goal as it was moved by hand (goalTasks.ts, `counted`). */
  tasks?: TaskRule; look?: Look; hand?: Goal;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const KEY = "[A-Za-z0-9][A-Za-z0-9_-]{0,99}";
const ID = new RegExp(`^(?:(goal|now)\\.(${KEY})|(step|told)\\.(${KEY})\\.(${KEY})|(sum)\\.(${KEY})\\.(.+))$`, "s");
type Kind = "goal" | "now" | "step" | "told" | "sum";
const split = (id: string): { kind: Kind; key: string; rest: string } | null => {
  const m = ID.exec(id);
  return m ? { kind: (m[1] ?? m[3] ?? m[6]) as Kind, key: (m[2] ?? m[4] ?? m[7]) as string, rest: m[5] ?? m[8] ?? "" } : null;
};
export const goalId = (key: string) => `goal.${key}`;
export const nowId = (key: string) => `now.${key}`;
export const stepId = (key: string, step: string) => `step.${key}.${step}`;
export const toldId = (key: string, typed: string) => `told.${key}.${typed}`;
export const sumId = (key: string, person: string) => `sum.${key}.${person}`;
/** The goal as teammates' Minis name it (`mini.shared`). */
export const sharedKey = (key: string) => `goal:${key}`;
export const fromSharedKey = (k: string): string | null => new RegExp(`^goal:(${KEY})$`).exec(k)?.[1] ?? null;

type Said = Pick<StepValue, "name" | "note">;
const said = (name: string, note?: string): Said => { const n = plain(note, NOTE_MAX); return { name: plain(name, NAME_MAX), ...(n ? { note: n } : {}) }; };
export const newStep = (d: number, name: string, note?: string): StepValue => ({ d, ...said(name, note) });
export const newTold = (d: number, name: string, note?: string, done?: boolean): ToldValue => ({ d, ...said(name, note), ...(done === undefined ? {} : { done }) });
export function newGoal(v: GoalFields, name: string, born: number): GoalValue {
  const unit = plain(v.unit, UNIT_MAX);
  return { title: plain(v.title, TITLE_MAX), name: plain(name, NAME_MAX), born, start: v.target === undefined ? 0 : v.at ?? 0, ...(v.target === undefined ? {} : { target: v.target, ...(unit ? { unit } : {}) }), ...(v.day ? { day: v.day } : {}), ...(v.tasks ? { tasks: ruleOf(v.tasks) ?? {} } : {}) };
}
/** The goal with other words. Where it started stays, unless it only gets a number now. */
export function changedGoal(was: GoalValue, v: GoalFields, name: string): GoalValue {
  const next = newGoal({ ...v, at: v.at ?? was.start }, name, was.born);
  return { ...next, start: v.target === undefined ? was.start : next.start, ...(was.keep ? { keep: true } : {}), did: "changed" };
}
export const sameGoal = (a: Pick<Goal, "title" | "target" | "unit" | "day" | "tasks">, v: GoalFields): boolean =>
  sameRule(a.tasks, v.tasks) && a.title === v.title && a.target === (v.target ?? null) && (v.target === undefined || a.unit === (v.unit ?? "")) && (a.day ?? "") === (v.day ?? "");

const isIds = (v: unknown, max: number): v is string[] => Array.isArray(v) && v.length <= max && v.every((x) => typeof x === "string" && x.length <= 100);
const isSeq = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** Why the room must not keep a value (the room's `validate`), or null when it may. */
export function goalsProblem(id: string, v: unknown): string | null {
  const kind = split(id)?.kind;
  if (!kind || !isObj(v)) return "not a goal";
  if (kind === "sum") return isAmount(v.n) && isIds(v.in, IN_MAX) && isSeq(v.upto) ? null : "not a sum";
  if (kind === "now") return (v.off === undefined || isAmount(v.off)) && (v.done === undefined || typeof v.done === "boolean") && isIds(v.refs, LOG_MAX) && (v.upto === undefined || isSeq(v.upto)) ? null : "not a number";
  if (kind === "step" || kind === "told") return isAmount(v.d) && (v.done === undefined || typeof v.done === "boolean") ? null : "not a step";
  if (!isAmount(v.start) || (v.target !== undefined && !isAmount(v.target))) return "not a number";
  if (typeof v.born !== "number" || !Number.isFinite(v.born)) return "no beginning";
  if (v.day !== undefined && dayNumber(v.day) === null) return "no day";
  if (v.tasks !== undefined && !ruleOf(v.tasks)) return "no rule";
  return plain(v.title, TITLE_MAX) ? null : "no words";
}

interface Parts { goal: RoomEntry | null; now: RoomEntry | null; steps: RoomEntry[]; told: RoomEntry[]; sums: RoomEntry[] }
/** The entries by goal. What is not surely one is left out, and so is a sum somebody else wrote for a person. */
function partsOf(entries: readonly RoomEntry[]): Map<string, Parts> {
  const out = new Map<string, Parts>();
  for (const e of entries) {
    const id = split(e.id);
    if (!id || goalsProblem(e.id, e.value) !== null || (id.kind === "sum" && id.rest !== e.by)) continue;
    const p = out.get(id.key) ?? { goal: null, now: null, steps: [], told: [], sums: [] };
    out.set(id.key, p);
    if (id.kind === "goal") p.goal = e; else if (id.kind === "now") p.now = e; else p[id.kind === "step" ? "steps" : id.kind === "told" ? "told" : "sums"].push(e);
  }
  return out;
}
const short = (e: RoomEntry) => split(e.id)?.rest ?? "";
const val = <T,>(e: RoomEntry) => e.value as T;
/** In the order the Portal took them; what waits to be sent comes last, as it was made. */
const later = (a: RoomEntry, b: RoomEntry) => Number(!!b.pending) - Number(!!a.pending) || (a.pending ? 0 : b.seq - a.seq) || b.at - a.at || (a.id < b.id ? 1 : -1);
const insideOf = (p: Parts) => new Map(p.sums.map((s) => [s.by, new Set(val<SumValue>(s).in)]));
/** What counts as a step of its own, the latest first. */
const eventsOf = (p: Parts): RoomEntry[] => {
  const refs = new Set(p.now ? val<NowValue>(p.now).refs : []), inside = insideOf(p);
  return [...p.steps.filter((s) => !inside.get(s.by)?.has(short(s))), ...p.told.filter((t) => refs.has(short(t)))].sort(later);
};

function goalOf(key: string, p: Parts): Goal | null {
  if (!p.goal) return null;
  const e = p.goal, v = val<GoalValue>(e), now = p.now ? val<NowValue>(p.now) : undefined, inside = insideOf(p);
  let total = now?.off ?? v.start;
  for (const s of p.sums) total += val<SumValue>(s).n;
  for (const s of p.steps) if (!inside.get(s.by)?.has(short(s))) total += val<StepValue>(s).d;
  // What was added up is older than every step that is listed: from there back nobody knows the order any more.
  const upto = Math.max(now?.upto ?? 0, ...p.sums.map((s) => val<SumValue>(s).upto));
  const log: Step[] = [];
  let to = total;
  for (const x of eventsOf(p)) {
    if (log.length === LOG_MAX || (!x.pending && x.seq <= upto)) break;
    const s = val<ToldValue>(x), from = to - s.d;
    log.push({ id: x.id, by: x.by, name: plain(s.name, NAME_MAX), at: x.at, seq: x.seq, pending: x.pending === true, note: plain(s.note, NOTE_MAX), from, to, typed: x.id.startsWith("told."), ...(typeof s.done === "boolean" ? { done: s.done } : {}) });
    to = from;
  }
  const target = v.target ?? null, down = target !== null && target < v.start;
  const reached = target === null ? now?.done === true : down ? total <= target : total >= target;
  // A goal that is counted up starts at nothing, wherever it was when it was added; any other where it started.
  const zero = down || v.start < 0 || (target ?? 0) <= 0 ? v.start : 0;
  const share = reached ? 1 : target === null || target === zero ? 0 : Math.max(0, Math.min(1, (total - zero) / (target - zero)));
  return {
    key, title: plain(v.title, TITLE_MAX), target, unit: plain(v.unit, UNIT_MAX), ...(v.day ? { day: v.day } : {}), keep: v.keep === true, born: v.born, start: v.start,
    by: e.by, name: plain(v.name, NAME_MAX), at: e.at, ...(v.did === "changed" || v.did === "back" ? { did: v.did } : {}), seq: e.seq, pending: e.pending === true,
    total, down, reached, share, nowSeq: p.now?.seq ?? 0, nowBy: p.now?.by ?? "", ...(now?.off === undefined ? {} : { off: now.off }), log, movedAt: log[0]?.at ?? v.born, ...(v.tasks ? { tasks: ruleOf(v.tasks) ?? {} } : {}),
  };
}

/** The team's goals: the ones with a day first, the soonest first, then in the order they were added. A goal does not change its place by moving. */
export function goalsNow(entries: readonly RoomEntry[]): Goal[] {
  const out: Goal[] = [];
  for (const [key, p] of partsOf(entries)) {
    const g = p.goal && !val<GoalValue>(p.goal).gone ? goalOf(key, p) : null;
    if (g) out.push(g);
  }
  return out.sort((a, b) => ((a.day ?? "~") < (b.day ?? "~") ? -1 : (a.day ?? "~") > (b.day ?? "~") ? 1 : a.born - b.born || (a.key < b.key ? -1 : 1))).slice(0, SHOWN_MAX);
}

/** What the goals that count themselves need to be read, from the entries alone. */
export const rulesOf = (entries: readonly RoomEntry[]): TaskRule[] => entries.flatMap((e) => {
  const v = split(e.id)?.kind === "goal" && goalsProblem(e.id, e.value) === null ? val<GoalValue>(e) : null;
  return (v && !v.gone && v.tasks && ruleOf(v.tasks)) || [];
});

/** A reached goal is in sight for the rest of the day it was last moved on, by the reader's clock. Then it folds away, unless it is kept. */
export const foldsAway = (g: Goal, now: number): boolean => g.reached && !g.keep && g.movedAt < now && new Date(g.movedAt).toDateString() !== new Date(now).toDateString();

/** Why no goal can be added now, or null. `entries`: how much the room holds. */
export function noRoomFor(goals: readonly Goal[], entries: number): string | null {
  if (goals.filter((g) => !g.reached).length >= OPEN_MAX) return `The team has ${OPEN_MAX} goals on the way already. Reach one, or remove one, before you add another.`;
  if (goals.length >= GOALS_MAX) return `The team has ${GOALS_MAX} goals with the reached ones. Remove one that is reached first.`;
  return entries >= ROOM_MAX ? "Mini is still clearing away old goals. Try again tomorrow." : null;
}

/** Whether the number would go where it can no longer be kept exactly. */
export const tooFar = (total: number): boolean => Math.abs(total) > AMOUNT_MAX;
export const TOO_FAR = "The number can't go any further than this.";

// ---------------------------------------------------------------- keeping the room small

export interface Fold { id: string; ifSeq: number; value: SumValue }
/**
 * This person's older presses, to be added up in their own sum: those behind the steps each goal shows. Only their own, only what
 * the Portal has, and nothing is cleared here: `folded` says what may go once the Portal has the sum.
 */
export function foldsFor(entries: readonly RoomEntry[], me: string, now: number): Fold[] {
  const out: Fold[] = [], here = new Set(entries.map((e) => e.id));
  for (const [key, p] of partsOf(entries)) {
    const sum = p.sums.find((s) => s.by === me), was = sum ? val<SumValue>(sum) : { n: 0, in: [], upto: 0 };
    if (!p.goal || sum?.pending) continue;
    const old = eventsOf(p).filter((e) => !e.pending).slice(LOG_MAX).filter((e) => e.by === me && e.id.startsWith("step.") && now - e.at > FOLD_AFTER_MS).slice(-FOLD_MAX);
    const n = old.reduce((t, e) => t + val<StepValue>(e).d, was.n);
    // An id leaves only when its entry is long gone: one that is still there would count again.
    const kept = was.in.filter((id, i) => here.has(stepId(key, id)) || i >= was.in.length - IN_KEPT);
    if (old.length < FOLD_MIN || !isAmount(n) || kept.length + old.length > IN_MAX) continue;
    out.push({ id: sumId(key, me), ifSeq: sum?.seq ?? 0, value: { n, in: [...kept, ...old.map(short)], upto: Math.max(was.upto, ...old.map((e) => e.seq)) } });
  }
  return out;
}

/** What may be cleared from the room: presses that are in their writer's sum, typed numbers that never counted, and what belongs to a goal that has been gone for a day. */
export function overOf(entries: readonly RoomEntry[], me: string, now: number): RoomEntry[] {
  const parts = partsOf(entries), out: RoomEntry[] = [];
  for (const p of parts.values()) {
    const all = [...p.steps, ...p.told, ...p.sums, ...(p.now ? [p.now] : []), ...(p.goal ? [p.goal] : [])];
    if (!p.goal) { out.push(...all.filter((e) => now - e.at > DAY_MS)); continue; }
    if (val<GoalValue>(p.goal).gone) { if (!p.goal.pending && now - p.goal.at > DAY_MS) out.push(...all); continue; }
    const inside = insideOf({ ...p, sums: p.sums.filter((s) => !s.pending) }), refs = new Set(p.now ? val<NowValue>(p.now).refs : []);
    // Each clears their own; what somebody left behind who no longer comes here goes later.
    const due = (e: RoomEntry, mine: number) => now - e.at > (e.by === me ? mine : 3 * DAY_MS);
    out.push(...p.steps.filter((e) => inside.get(e.by)?.has(short(e)) && due(e, 0)), ...p.told.filter((e) => !refs.has(short(e)) && due(e, FOLD_AFTER_MS)));
  }
  return out.filter((e) => !e.pending).slice(0, 40);
}

/** What `now` says after somebody typed (`off`) or marked (`done`): the names of the last ones are kept, the oldest go. */
export function nextNow(entries: readonly RoomEntry[], key: string, typed: string, v: { off?: number; done?: boolean }): NowValue {
  const e = entries.find((x) => x.id === nowId(key)), was: NowValue = e && goalsProblem(e.id, e.value) === null ? val<NowValue>(e) : { refs: [] };
  const refs = [...was.refs, typed], cut = refs.splice(0, Math.max(0, refs.length - LOG_MAX));
  const upto = Math.max(was.upto ?? 0, ...cut.map((id) => entries.find((x) => x.id === toldId(key, id))?.seq ?? 0));
  const off = v.off ?? was.off, done = v.done ?? was.done;
  return { ...(off === undefined ? {} : { off }), ...(done === undefined ? {} : { done }), refs, ...(upto ? { upto } : {}) };
}

// ---------------------------------------------------------------- words

/** "12 of 20 customers", or whether it is done. A goal that counts down reads "21 questions, goal 5": "21 of 5" says nothing. */
export const whereWords = (g: Pick<Goal, "total" | "target" | "unit" | "down" | "reached">, locale?: string): string =>
  g.target === null ? (g.reached ? "Done" : "Not done yet") : `${shown(g.total, locale)} ${ofWords(g, locale)}`;
/** What follows the number: "of 20 customers", or "questions, goal 5" when fewer is better. */
export const ofWords = (g: Pick<Goal, "target" | "unit" | "down">, locale?: string): string => {
  const to = shown(g.target ?? 0, locale);
  return g.down ? `${g.unit || "now"}, goal ${to}` : `of ${to}${g.unit ? ` ${g.unit}` : ""}`;
};

/** "Reached", also how far it went past; "" while it is not. */
export function reachedWords(g: Goal, locale?: string): string {
  if (!g.reached) return "";
  const past = g.target === null ? 0 : Math.abs(g.total - g.target);
  return g.target === null ? "Done" : past ? `Reached, and ${shown(past, locale)} past it` : "Reached";
}
/** "8 to go" */
export const leftToGo = (g: Goal, locale?: string): string => (g.reached || g.target === null ? "" : `${shown(Math.abs(g.target - g.total), locale)} to go`);

/** "by Sat, Jan 31", in the reader's own way of writing a day, and what that comes to when it is near or over. */
export function byWords(g: Pick<Goal, "day" | "reached">, now: number): string {
  const left = g.day ? daysLeft(g.day, now) : null;
  if (!g.day || left === null) return "";
  if (left < 0 && !g.reached) return `was due ${dayShown(g.day, now)}`;
  return !g.reached && left <= 1 ? (left ? "due tomorrow" : "due today") : `by ${dayShown(g.day, now)}`;
}

const whose = (x: { by: string; name: string }, me: string | undefined) => (x.by === me ? "You" : x.name || "A teammate");
/** Who moved it last and when: "Ben, today at 10:32". Nobody yet: who added it. */
export function movedWords(g: Goal, me: string | undefined, now: number): string {
  const s = g.log[0], when = dayWords(s?.at ?? g.at, now);
  return s ? [whose(s, me), when].filter(Boolean).join(", ") : whoDid(g, me, now);
}
/** Who added or changed the goal itself last, and when. */
export function whoDid(g: Goal, me: string | undefined, now: number): string {
  const when = dayWords(g.at, now), did = g.did === "changed" ? "Last changed" : g.did === "back" ? "Put back" : "Added";
  return `${did} by ${g.by === me ? "you" : g.name || "a teammate"}${when ? `, ${when}` : ""}`;
}

export interface ShownStep { id: string; who: string; what: string; note: string; when: string; pending: boolean }
/** The steps for people to read, the latest first: presses of one person in a row, without a note between them, are one. */
export function stepsShown(g: Goal, me: string | undefined, now: number, locale?: string): ShownStep[] {
  const rows: (Step & { first: number })[] = [];
  for (const s of g.log) {
    const above = rows.at(-1);
    if (above && !above.typed && !s.typed && above.by === s.by && !above.note && !s.note && above.pending === s.pending && above.first - s.at < TOGETHER_MS) { above.from = s.from; above.first = s.at; }
    else rows.push({ ...s, first: s.at });
  }
  return rows.map((s) => ({
    id: s.id, who: whose(s, me), note: s.note, pending: s.pending, when: dayWords(s.at, now),
    what: s.done !== undefined ? (s.done ? "Marked done" : "Marked not done") : `From ${shown(s.from, locale)} to ${shown(s.to, locale)}`,
  }));
}
