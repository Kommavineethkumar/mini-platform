// Plan the day in one go (Labs, Capital's own `labsPlanDayHours` setting, off by default). What can go on the day comes from
// the Board, the backlog and days already planned; what is ticked is laid into the free working hours, one hour each, and can
// be shifted before anything is saved. Pure: PlanDayPanel.tsx asks and draws. The Board is only read, never changed.
import { categories, type Row, USUAL_CATEGORY } from "./core";
import { type Busy, startIn } from "./day/around";
import { COMMON_WORK, dayHours, freeGaps, HOUR, takenStarts, toMinutes, toTime, type Work, WORK_START } from "./dayTime";
import { addDays } from "./planTimes";

export const PLAN_DAY_KEY = "labsPlanDayHours";
export const planDayOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[PLAN_DAY_KEY] === true;

/** The tasks the person picked for today, when their Board has that; and every task, when it does not. */
export const TODAY_TASKS = "teamboard.today.list.v1", ALL_TASKS = "teamboard.tasks.list.v1";
/** A due date counts this many days ahead. */
export const DUE_DAYS = 7;
const TITLE_MAX = 200, TASKS_MAX = 100;

/** Something that can take an hour of the day. `key` is its own among all sources. */
export interface Idea {
  key: string;
  title: string;
  /** Known for the backlog and earlier hours; a Board task has none. */
  category?: string;
  expectedOutput?: string;
  workMode?: string;
  /** What to say beside it: "Due today", "45 minutes". */
  note?: string;
  /** Where in the day it was before, kept when that hour is free. */
  prefer?: number;
}

export const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
export const str = (v: unknown): string => (typeof v === "string" ? v : "");
export const title = (v: unknown): string => str(v).replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
export const knownCategory = (v: unknown): string | undefined => ((categories as readonly string[]).includes(str(v)) ? str(v) : undefined);

/** The ids of the actions installed apps offer (`actions.invoke/list`). */
export function actionIds(listing: unknown): ReadonlySet<string> {
  const list = Array.isArray(listing) ? listing : rec(listing)?.actions;
  return new Set((Array.isArray(list) ? list : []).flatMap(a => { const id = str(rec(a)?.id); return id ? [id] : []; }));
}

/** A due date in words, seen from `today`; "" for none. */
export function dueNote(due: string, today: string): string {
  if (!due) return "";
  if (due < today) return "Overdue";
  if (due === today) return "Due today";
  if (due === addDays(today, 1)) return "Due tomorrow";
  const [y = 0, m = 1, d = 1] = due.split("-").map(Number);
  // A picked task can be due weeks from now: a weekday alone would be read as the next one.
  return `Due ${new Date(y, m - 1, d).toLocaleDateString([], due <= addDays(today, DUE_DAYS) ? { weekday: "short" } : { month: "short", day: "numeric" })}`;
}
export const dueOf = (v: unknown): string => /^\d{4}-\d{2}-\d{2}/.exec(str(v))?.[0] ?? "";

/** What `teamboard.today.list.v1` answers, in the person's own order, without what is done. Null when it has another shape. */
export function pickedTasks(answer: unknown, today: string): Idea[] | null {
  const tasks = rec(answer)?.tasks;
  if (!Array.isArray(tasks)) return null;
  return unique(tasks.flatMap(x => {
    const t = rec(x), name = title(t?.title);
    if (!t || !str(t.id) || !name || t.done === true) return [];
    const note = [Number.isInteger(t.minutes) && Number(t.minutes) > 0 ? `${String(t.minutes)} minutes` : "", dueNote(dueOf(t.due), today)].filter(Boolean).join(" · ");
    return [{ key: `task:${str(t.id)}`, title: name, ...(note ? { note } : {}) }];
  }));
}

/** The column whose tasks are done in what `teamboard.tasks.list.v1` answers: the one it names, or the last; a board with a single column has none. */
export function boardDone(answer: Record<string, unknown>): string {
  const board = rec(answer.board);
  const columns = (Array.isArray(board?.columns) ? board.columns : []).map(c => str(rec(c)?.id)).filter(Boolean);
  return str(board?.doneColumn) || (columns.length > 1 ? columns[columns.length - 1] ?? "" : "");
}

/** The open tasks in what `teamboard.tasks.list.v1` answers that are late or due within a week, by date. */
export function dueTasks(answer: unknown, today: string, personal: boolean): Idea[] | null {
  const r = rec(answer);
  if (!r || !Array.isArray(r.tasks)) return null;
  const done = boardDone(r);
  const until = addDays(today, DUE_DAYS);
  const rows = r.tasks.flatMap(x => {
    const t = rec(x), name = title(t?.title), due = dueOf(t?.due);
    if (!t || !str(t.id) || !name || !due || due > until || (done && str(t.columnId) === done)) return [];
    // A personal board is read whole, since its cards are the person's without saying so: only a bot's are left out.
    if (personal && /^(?:bot|agent):/.test(str(t.assignee))) return [];
    return [{ due, idea: { key: `task:${str(t.id)}`, title: name, note: dueNote(due, today) } satisfies Idea }];
  });
  return unique(rows.sort((a, b) => a.due.localeCompare(b.due)).map(x => x.idea));
}

/** The open backlog, the newest first, as the Backlog page shows it. */
export function backlogIdeas(backlog: readonly Row[]): Idea[] {
  return unique([...backlog].filter(b => b.status === "open" && title(b.title))
    .sort((a, b) => str(b.createdAt).localeCompare(str(a.createdAt)))
    .map(b => ({ key: `backlog:${b.id}`, title: title(b.title), category: knownCategory(b.category), expectedOutput: str(b.expectedOutput), ...(Number(b.minutes) > 0 ? { note: `${Number(b.minutes)} minutes` } : {}) })));
}

export interface SameAs { day: string; label: string; ideas: Idea[] }

/** Yesterday, and the same weekday last week, when anything was planned on them. */
export function sameAs(hours: readonly Row[], today: string): SameAs[] {
  const [y = 0, m = 1, d = 1] = today.split("-").map(Number);
  const weekday = new Date(y, m - 1, d).toLocaleDateString([], { weekday: "long" });
  return [{ day: addDays(today, -1), label: "Same as yesterday" }, { day: addDays(today, -7), label: `Same as last ${weekday}` }].flatMap(({ day, label }) => {
    const ideas = unique(dayHours(hours, day).filter(h => title(h.intention)).map((h, i) => ({
      key: `hour:${day}:${i}`, title: title(h.intention), category: knownCategory(h.category), expectedOutput: str(h.expectedOutput),
      ...(["human", "agent", "oversight"].includes(str(h.workMode)) ? { workMode: str(h.workMode) } : {}),
      ...(toMinutes(h.startTime) === null ? {} : { prefer: toMinutes(h.startTime) as number }),
    })), false);
    return ideas.length ? [{ day, label, ideas }] : [];
  });
}

/** The first few usual days (usual/), each at its own times where those are free. */
export const usualIdeas = (days: readonly { id: string; name: string; hours: readonly { id: string; startTime: string; intention: string; category: string; workMode: string; expectedOutput: string }[] }[]): SameAs[] =>
  days.slice(0, 3).map(d => ({ day: d.id, label: d.name, ideas: d.hours.map(h => ({ key: `usual:${d.id}:${h.id}`, title: h.intention, category: h.category, expectedOutput: h.expectedOutput, workMode: h.workMode, prefer: toMinutes(h.startTime) as number })) }));

/** One of each; hours of a day may repeat a name (two hours on one thing), other sources may not. */
function unique(ideas: Idea[], byName = true): Idea[] {
  const seen = new Set<string>();
  return ideas.filter(i => { const k = byName ? i.title.toLowerCase() : i.key; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, TASKS_MAX);
}

/** Without what already has an hour today: it is on the day, so it is not offered again. */
export function notYetToday(ideas: Idea[], hours: readonly Row[], today: string): Idea[] {
  const on = new Set(hours.filter(h => h.date === today).map(h => title(h.intention).toLowerCase()));
  return ideas.filter(i => !on.has(i.title.toLowerCase()));
}

/** The category of the hour planned last: the best guess for something that does not say. */
export function lastCategory(hours: readonly Row[]): string {
  let best = "", category: string = USUAL_CATEGORY;
  for (const h of hours) { const c = knownCategory(h.category), at = str(h.createdAt); if (c && at > best) { best = at; category = c; } }
  return category;
}

// ------------------------------------------------------------------ laying it out

/** A ticked idea with its hour; `start` null when the working day has no room for it. */
export interface Placed { idea: Idea; category: string; start: number | null }

/** From when a working day can still take an hour. */
export const planFrom = (now: number, work: Work = COMMON_WORK): number => Math.max(work[0]?.start ?? WORK_START, Math.ceil(now / HOUR) * HOUR);
const starts = (taken: readonly number[], now: number, busy: readonly Busy[], work: Work): number[] =>
  work.flatMap(w => freeGaps(taken, Math.max(planFrom(now, work), w.start), w.end, busy))
    .flatMap(g => { const first = startIn(g, busy); return Array.from({ length: Math.floor((g.end - first) / HOUR) }, (_, i) => first + i * HOUR); });
/** Whether an hour from `at` can stand there: still ahead, and all of it worked. */
const works = (at: number, now: number, work: Work): boolean => at >= planFrom(now, work) && work.some(w => at >= w.start && at + HOUR <= w.end);
/** An hour from `start` runs into nothing: no other hour, no event. */
const clear = (start: number, taken: readonly number[], busy: readonly Busy[]) => taken.every(t => Math.abs(t - start) >= HOUR) && !busy.some(e => e.start < start + HOUR && e.end > start);

/** Every hour of today that could take one: what is free around the hours already planned and the day's events (`busy`). */
export const openStarts = (hours: readonly Row[], today: string, now: number, busy: readonly Busy[] = [], work: Work = COMMON_WORK): number[] => starts(takenStarts(hours, today), now, busy, work);

/** The same list with each unplaced one given the first free hour, its own old hour when that is free. Placed ones stay. */
export function layOut(list: readonly Placed[], hours: readonly Row[], today: string, now: number, busy: readonly Busy[] = [], work: Work = COMMON_WORK): Placed[] {
  const taken = takenStarts(hours, today);
  // One whose hour has passed, was planned over meanwhile, or is not worked after all, is placed again.
  const out = list.map(p => {
    const keep = p.start !== null && works(p.start, now, work) && clear(p.start, taken, busy);
    if (keep) taken.push(p.start as number);
    return keep ? p : { ...p, start: null };
  });
  return out.map(p => {
    if (p.start !== null) return p;
    const at = p.idea.prefer;
    const own = at !== undefined && works(at, now, work) && clear(at, taken, busy);
    const start = own ? at : starts(taken, now, busy, work)[0];
    if (start === undefined) return p;
    taken.push(start);
    return { ...p, start };
  });
}

/** In clock order, those without an hour last. */
export const inOrder = (list: readonly Placed[]): Placed[] => [...list].sort((a, b) => (a.start ?? 1e6) - (b.start ?? 1e6));

/** The hours one of them can be shifted to: its own, every free one, and the others', which it changes places with. */
export function shiftChoices(list: readonly Placed[], key: string, hours: readonly Row[], today: string, now: number, busy: readonly Busy[] = [], work: Work = COMMON_WORK): number[] {
  const others = list.filter(p => p.idea.key !== key && p.start !== null).map(p => p.start as number);
  const mine = list.find(p => p.idea.key === key)?.start;
  return [...new Set([...(mine == null ? [] : [mine]), ...others, ...starts([...takenStarts(hours, today), ...others], now, busy, work)])].sort((a, b) => a - b);
}

/** Shift one to `start`; one that stands there takes its old hour. */
export function shift(list: readonly Placed[], key: string, start: number): Placed[] {
  const from = list.find(p => p.idea.key === key)?.start ?? null;
  return list.map(p => p.idea.key === key ? { ...p, start } : p.start === start ? { ...p, start: from } : p);
}

/** What to save, in clock order: one hour each for those that have a place. */
export function hoursToPlan(list: readonly Placed[], today: string) {
  return inOrder(list).filter(p => p.start !== null).map(p => ({
    intention: p.idea.title, category: p.category, workMode: p.idea.workMode ?? "human", expectedOutput: p.idea.expectedOutput ?? "", date: today, startTime: toTime(p.start as number),
  }));
}
