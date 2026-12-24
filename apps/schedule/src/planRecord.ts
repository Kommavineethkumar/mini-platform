// What "Plan today" (Labs, planDay.ts) keeps on this device: which block on the calendar is for which thing. One book for each
// workspace, with the plans of today and later and the last one before them. It is how a thing that is planned already is not
// offered twice, how an unfinished one comes back, and what `schedule.plan.read.v1` answers for a look back at the day.
//
// Pure, with no DOM and no SDK: the worker reads the same book. The blocks themselves are ordinary events. One that was moved
// is read where it is now, and one that was deleted is no longer part of the plan.
import { MINUTE, dayFromKey, type Span } from "./model";
import type { OpenTarget } from "./overlays";
import { PRIVATE_TITLE } from "./reminders";

export const PLAN_KEY = "schedule.plan.v1";

/** One thing of a plan. Quick things that share a block have the same `event`. */
export interface PlanItem extends Span {
  /** The event on the calendar, and which room of this device it is in: the Only me events, or a local schedule itself. */
  event: string;
  room: "private" | "own";
  source: "board" | "notes";
  /** The id its own app gives it, and the board's project when it has one. */
  id: string;
  project?: string;
  title: string;
  /** It was planned for an earlier time first, and was still open then. */
  carried?: true;
  open: OpenTarget;
}
export interface DayPlan { day: string; items: PlanItem[] }
/** `hidden`: the day on which the person put the line away. */
export interface PlanBook { plans: DayPlan[]; hidden?: string }

export const NO_PLANS: PlanBook = { plans: [] };

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const isDay = (x: unknown): x is string => typeof x === "string" && dayFromKey(x) !== null;

function openOf(v: unknown): OpenTarget | null {
  const o = rec(v);
  if (!o || typeof o.app !== "string" || typeof o.view !== "string") return null;
  const params = Object.fromEntries(Object.entries(rec(o.params) ?? {}).filter((e): e is [string, string] => typeof e[1] === "string"));
  return { app: o.app, view: o.view, ...(Object.keys(params).length > 0 ? { params } : {}) };
}

function itemOf(v: unknown): PlanItem[] {
  const i = rec(v), open = openOf(i?.open);
  if (!i || !open || typeof i.event !== "string" || typeof i.id !== "string" || typeof i.title !== "string" ||
      typeof i.start !== "number" || typeof i.end !== "number" || !(i.end > i.start) ||
      (i.source !== "board" && i.source !== "notes") || (i.room !== "private" && i.room !== "own")) return [];
  return [{ event: i.event, room: i.room, source: i.source, id: i.id, title: i.title, start: i.start, end: i.end, open,
    ...(typeof i.project === "string" ? { project: i.project } : {}), ...(i.carried === true ? { carried: true as const } : {}) }];
}

/** What was stored, with anything this version cannot read left out. */
export function parseBook(v: unknown): PlanBook {
  const b = rec(v);
  const plans = Array.isArray(b?.plans) ? b.plans.flatMap((p): DayPlan[] => {
    const r = rec(p);
    return r && isDay(r.day) && Array.isArray(r.items) ? [{ day: r.day, items: r.items.flatMap(itemOf) }] : [];
  }) : [];
  return { plans: plans.sort((a, b) => (a.day < b.day ? -1 : 1)), ...(isDay(b?.hidden) ? { hidden: b.hidden } : {}) };
}

/** The book with these things added to a day. Of the days gone by, only the last one that was planned is kept. */
export function withItems(book: PlanBook, day: string, items: readonly PlanItem[], today: string): PlanBook {
  const had = book.plans.find((p) => p.day === day)?.items ?? [];
  const plans = [...book.plans.filter((p) => p.day !== day), { day, items: [...had, ...items] }].sort((a, b) => (a.day < b.day ? -1 : 1));
  const past = plans.filter((p) => p.day < today).slice(-1);
  return { ...book, plans: [...past, ...plans.filter((p) => p.day >= today)] };
}

/** The book without the things of these events; a day left empty goes too. */
export const withoutEvents = (book: PlanBook, events: ReadonlySet<string>): PlanBook =>
  ({ ...book, plans: book.plans.map((p) => ({ ...p, items: p.items.filter((i) => !events.has(i.event)) })).filter((p) => p.items.length > 0) });

/** Where a thing is now: its share of the block, moved along with it. */
export function itemNow(items: readonly PlanItem[], item: PlanItem, block: Span): Span {
  const shares = items.filter((i) => i.event === item.event);
  if (shares.length <= 1) return { start: block.start, end: block.end };
  const start = Math.min(block.start + item.start - Math.min(...shares.map((i) => i.start)), block.end - MINUTE);
  return { start, end: Math.min(start + item.end - item.start, block.end) };
}

// ------------------------------------------------------------------ what another app is told

export interface PlanEntry {
  /** The block it is in: things with the same one share it. */
  block: string;
  title: string;
  start: number;
  end: number;
  source?: "board" | "notes";
  sourceId?: string;
  project?: string;
  carried?: true;
  open?: OpenTarget;
  busy?: true;
}
export interface PlanAnswer { day: string; items: PlanEntry[]; private?: true; problem?: string }

/**
 * The plan of a day. `blockNow` gives an event's times as they are, or null when it is gone. Planned blocks are Only me events,
 * so unless the reader is this person's own (`full`) each block is one busy stretch: no title, no app, no id and nothing to open.
 */
export function planAnswer(book: PlanBook, day: string, full: boolean, blockNow: (item: PlanItem) => Span | null): PlanAnswer {
  const all = book.plans.find((p) => p.day === day)?.items ?? [];
  const items = all.flatMap((i): PlanEntry[] => {
    const block = blockNow(i);
    if (!block) return [];
    const { start, end } = full ? itemNow(all, i, block) : block;
    return [{ block: i.event, title: i.title, start, end, source: i.source, sourceId: i.id, ...(i.project ? { project: i.project } : {}),
      ...(i.carried ? { carried: true as const } : {}), open: i.open }];
  }).sort((a, b) => a.start - b.start);
  if (full) return { day, items, ...(items.length > 0 ? { private: true as const } : {}) };
  const blocks = [...new Map(items.map((i) => [i.block, i])).values()];
  // The event ids hold nothing of the thing, but they are of no use here either: a number tells the blocks apart.
  return { day, items: blocks.map((b, n) => ({ block: String(n + 1), title: PRIVATE_TITLE, start: b.start, end: b.end, busy: true as const })) };
}

/** The apps that show this person their own plan. */
const OWN_APPS: ReadonlySet<string> = new Set(["dev.mini.schedule", "dev.mini.dashboard"]);
/** Whether a caller may have the words: the person, or one of those apps on their screen; never an agent's run, whichever app it runs in. */
export const readsPlan = (actor: { kind: string; appId?: string } | undefined, task: string | undefined): boolean =>
  !task && (actor?.kind === "user" || (actor?.kind === "app" && OWN_APPS.has(actor.appId ?? "")));
