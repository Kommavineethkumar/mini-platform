// Tasks that come round (Labs, Board's own `labsComesRound` setting, off by default): work that comes back every week or
// month. Pure: the rules as they are kept, which day comes next, and the words. roundOnce.ts adds a copy, useRounds.ts keeps
// the rules, ComesRound.tsx draws them.
//
// A rule is this person's own: it stays in `storage.kv` on this device, for one board, and nothing is made without a press.
// Days are calendar days counted from the first one, so a clock change never moves them and the 31st stays the 31st.
import { cannotRead } from "./boardParts";
import { bare } from "./core";
import type { Ctx, Task } from "./core";
import { addDays, dayLabel } from "./plan";

/** How often: every `n` days, or every month on the first day's date. */
export type Every = { unit: "day"; n: number } | { unit: "month" };
/** What a copy is made from: the task as this device last saw it, for when it is no longer on the board. */
export type Seed = Pick<Task, "title" | "notes" | "column" | "assignee" | "assigneeLabel" | "labels" | "fields" | "updatedAt"> & Partial<Pick<Task, "milestoneId" | "risk">>;
/** A copy that was on its way: which window made it, when, and how to know it on the board. */
export interface Trying { by: string; at: number; title: string; due: string }
export interface Rule {
  id: string;
  /** The task that comes round: the first one, then each copy in its turn. */
  task: string;
  every: Every;
  /** The day it counts from. */
  from: string;
  /** The first day that is not dealt with yet. */
  next: string;
  seed: Seed;
  trying?: Trying;
}
export interface Rules { v: 1; rules: Rule[] }

export const MAX_RULES = 40;
export const MAX_DAYS = 365;
export const WEEK: Every = { unit: "day", n: 7 };
export const TWO_WEEKS: Every = { unit: "day", n: 14 };
export const MONTH: Every = { unit: "month" };

/** One list for each board: a project's, or the workspace's own (the personal board is the workspace's). */
export const roundKey = (ctx: Pick<Ctx, "project">): string => `teamboard.round.${bare(ctx.project) || "workspace"}`;

// ---------------------------------------------------------------- days

const parts = (day: string): [number, number, number] => { const [y = 0, m = 1, d = 1] = day.split("-").map(Number); return [y, m, d]; };
/** A day that is on the calendar: not Feb 31. */
export const realDay = (v: unknown): v is string => typeof v === "string" && /^[12]\d{3}-\d{2}-\d{2}$/.test(v) && Number(v.slice(5, 7)) <= 12 && v.slice(5, 7) !== "00" && addDays(v, 0) === v;
const number = (day: string): number => { const [y, m, d] = parts(day); return Math.round(Date.UTC(y, m - 1, d) / 86_400_000); };

/** The `k`th time after the first day. In a month that is too short it is that month's last day. */
export function timeOf(every: Every, from: string, k: number): string {
  if (every.unit === "day") return addDays(from, k * every.n);
  const [y, m, d] = parts(from), last = new Date(Date.UTC(y, m + k, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + k, Math.min(d, last))).toISOString().slice(0, 10);
}
/** How many times have come by the end of `day`, the first day itself not counted. */
function timesBy(every: Every, from: string, day: string): number {
  if (day <= from) return 0;
  if (every.unit === "day") return Math.floor((number(day) - number(from)) / every.n);
  const [y, m] = parts(from), [y2, m2] = parts(day), months = (y2 - y) * 12 + m2 - m;
  return timeOf(every, from, months) <= day ? months : months - 1;
}
/** The first time after `day`, and never the first day itself: that is the task there already is. */
export const nextAfter = (every: Every, from: string, day: string): string => timeOf(every, from, timesBy(every, from, day) + 1);
/** The first time a new rule offers something: today counts, but not the day the task itself is `due`, which would make it twice. */
export function firstTime(every: Every, from: string, today: string, due: string | null): string {
  const first = nextAfter(every, from, addDays(today, -1));
  return first === due ? nextAfter(every, from, first) : first;
}

/** What a rule asks for today: one time, however many went by. Null while its day is still to come. */
export function dueRound(r: Rule, today: string): { on: string; missed: number } | null {
  if (r.next > today) return null;
  const upTo = timesBy(r.every, r.from, today), on = timeOf(r.every, r.from, upTo);
  // Kept by a clock that ran ahead, or not one of its days: then the kept day is the one.
  if (on < r.next) return { on: r.next, missed: 0 };
  return { on, missed: Math.max(0, upTo - Math.max(1, timesBy(r.every, r.from, r.next))) };
}

// ---------------------------------------------------------------- what is kept

const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.length <= max ? v : null);
const id = (v: unknown): string | null => text(v, 200) || null;

export function parseEvery(v: unknown): Every | null {
  const o = record(v);
  if (o?.unit === "month") return MONTH;
  return o?.unit === "day" && Number.isInteger(o.n) && Number(o.n) >= 1 && Number(o.n) <= MAX_DAYS ? { unit: "day", n: Number(o.n) } : null;
}
function parseSeed(v: unknown): Seed | null {
  const o = record(v), title = text(o?.title, 500), column = id(o?.column);
  if (!o || !title?.trim() || !column) return null;
  return {
    title, column, notes: text(o.notes, 20_000) ?? "", assignee: id(o.assignee) as Task["assignee"], assigneeLabel: id(o.assigneeLabel),
    labels: Array.isArray(o.labels) ? o.labels.filter((l): l is string => typeof l === "string" && !!l && l.length <= 200).slice(0, 100) : [],
    fields: (record(o.fields) ?? {}) as Task["fields"], updatedAt: Number.isFinite(o.updatedAt) ? Number(o.updatedAt) : 0,
    ...(id(o.milestoneId) ? { milestoneId: id(o.milestoneId) } : {}), ...(o.risk === "low" || o.risk === "medium" || o.risk === "high" ? { risk: o.risk } : {}),
  };
}
function parseTrying(v: unknown): Trying | null {
  const o = record(v), by = id(o?.by), title = text(o?.title, 500);
  return o && by && title && realDay(o.due) && Number.isFinite(o.at) ? { by, title, due: o.due, at: Number(o.at) } : null;
}
/** What is kept, as it can be trusted: a rule with anything unexpected in it is left out. */
export function parseRules(raw: unknown): Rules {
  const o = record(raw), rules: Rule[] = [], seen = new Set<string>();
  for (const v of o?.v === 1 && Array.isArray(o.rules) ? o.rules : []) {
    const r = record(v), rid = id(r?.id), task = id(r?.task), every = parseEvery(r?.every), seed = parseSeed(r?.seed), trying = parseTrying(r?.trying);
    if (!r || !rid || !task || !every || !seed || !realDay(r.from) || !realDay(r.next) || seen.has(rid) || rules.length >= MAX_RULES) continue;
    seen.add(rid);
    rules.push({ id: rid, task, every, from: r.from, next: r.next, seed, ...(trying ? { trying } : {}) });
  }
  return { v: 1, rules };
}

/** What to store in place of `raw`: a rule that could not be read stays with the rest. Throws when none could, so none is lost. */
export function rulesOver(raw: unknown, next: Rules): Rules {
  const o = record(raw);
  if (raw !== undefined && raw !== null && (o?.v !== 1 || !Array.isArray(o.rules))) throw cannotRead("What comes round on this board");
  const read = new Set<unknown>(parseRules(raw).rules.map((r) => r.id)), rest = (Array.isArray(o?.rules) ? o.rules : []).filter((r) => r !== null && !read.has(record(r)?.id));
  return rest.length ? { ...next, rules: [...next.rules, ...rest] } : next;
}

export function seedOf(t: Task): Seed {
  return { title: t.title, notes: t.notes, column: t.column, assignee: t.assignee, assigneeLabel: t.assigneeLabel, labels: t.labels, fields: t.fields, updatedAt: t.updatedAt,
    ...(t.milestoneId ? { milestoneId: t.milestoneId } : {}), ...(t.risk ? { risk: t.risk } : {}) };
}
/** The task as it was kept, to copy from when it is gone. */
export const fromSeed = (r: Rule): Task => ({ ...r.seed, id: r.task, boardId: "", workspaceId: "", projectId: null, order: 0, due: null, createdBy: { id: "", name: "" }, via: null, createdAt: 0, commentCount: 0 });

export const ruleOf = (k: Rules, taskId: string): Rule | undefined => k.rules.find((r) => r.task === taskId);
/** The rule in place of the one it had, or at the end. Null when there is no room for one more. */
export function withRule(k: Rules, r: Rule): Rules | null {
  const at = k.rules.findIndex((x) => x.id === r.id);
  if (at < 0 && k.rules.length >= MAX_RULES) return null;
  return { v: 1, rules: at < 0 ? [...k.rules, r] : k.rules.map((x, i) => (i === at ? r : x)) };
}
export const withoutRule = (k: Rules, ruleId: string): Rules => ({ v: 1, rules: k.rules.filter((r) => r.id !== ruleId) });
/** This time is dealt with: skipped, or made as `made`, which is the one that comes round from now on. */
export function dealtWith(r: Rule, today: string, made?: Task): Rule {
  const { trying: _done, ...rest } = r;
  return { ...rest, next: nextAfter(r.every, r.from, today), ...(made ? { task: made.id, seed: seedOf(made) } : {}) };
}
/** Keeps what the tasks look like now, in case one is gone when its day comes. The same object when nothing is newer. */
export function refreshed(k: Rules, tasks: readonly Task[]): Rules {
  const now = new Map(tasks.map((t) => [t.id, t]));
  const newer = (r: Rule) => { const t = now.get(r.task); return t && t.updatedAt > r.seed.updatedAt ? t : null; };
  return k.rules.some(newer) ? { v: 1, rules: k.rules.map((r) => { const t = newer(r); return t ? { ...r, seed: seedOf(t) } : r; }) } : k;
}

/** The copy of this time if it is on the board already, whoever added it: the same title and day, and no other rule's task. */
export function thereAlready(tasks: readonly Task[], r: Rule, k: Rules, wanted: readonly { title: string; due: string }[]): Task | undefined {
  const others = new Set(k.rules.flatMap((x) => (x.id === r.id ? [] : [x.task])));
  return tasks.find((t) => t.id !== r.task && !others.has(t.id) && wanted.some((w) => t.due === w.due && t.title.trim() === w.title.trim()));
}

// ---------------------------------------------------------------- words

export const longDay = (day: string): string => dayLabel(day, { weekday: "short", month: "short", day: "numeric" });
export function everyWords(e: Every): string {
  if (e.unit === "month") return "Every month";
  return e.n === 7 ? "Every week" : e.n === 14 ? "Every two weeks" : e.n === 1 ? "Every day" : `Every ${e.n} days`;
}
/** The one line at the top of the board. */
export function roundLine(due: readonly { on: string }[], today: string): string {
  const n = due.length, now = due.every((d) => d.on === today);
  return now ? `${n} ${n === 1 ? "task comes" : "tasks come"} round today` : `${n} ${n === 1 ? "task has" : "tasks have"} come round`;
}
/** Why its day is not today, or "". */
export function missedWords(d: { on: string; missed: number }, today: string): string {
  if (d.on === today && !d.missed) return "";
  const before = d.missed ? `${d.missed} earlier ${d.missed === 1 ? "time" : "times"} went by, and ${d.missed === 1 ? "is" : "are"} left out` : "";
  if (d.on === today) return `${before}.`;
  return `Its day was ${longDay(d.on)}${before ? `. ${before}` : ""}.`;
}
/** Who sees the rule. */
export const whoKnows = (personal: boolean): string => (personal ? "Kept on this device, for this board only." : "Kept on this device, for this board only. Your team does not see it.");
