// Walk the board (Labs, Board's own `labsWalkBoard` setting, off by default): a stand-up that goes one person at a time
// through the tasks already on the board. Pure: who is walked and in which order, what each stop shows, the clock's words and
// the summary. WalkBoard.tsx draws it. It only reads tasks: nothing here changes one.
//
// The board says when a task last changed, not when it was finished, so "done" is worded by that: a finished task that
// somebody relabels today shows again, and the words say so.
import { assignedUserId, assigneeKind, assigneeName, assigneeValue, dueInfo } from "./core";
import type { Column, Person, Task } from "./core";
import { byName, namesById } from "./boardPeople";
import { isBlocked, isOverdue, openBlockers } from "./triage";
import { waitingColumns } from "./waiting";

export type StopKind = "person" | "unassigned" | "bot";
/** Who a stop is for. `mark` is what the assignee's picture is drawn from. */
export interface StopHead { key: string; kind: StopKind; name: string; mark: Pick<Task, "assignee" | "assigneeLabel"> }
export interface Stop extends StopHead { progress: Task[]; held: Task[]; done: Task[]; next: Task[] }
export type Section = "progress" | "held" | "done" | "next";

export const UNASSIGNED = "unassigned";

export interface WalkInput {
  tasks: readonly Task[]; columns: readonly Column[]; doneColumn: string | undefined; people: readonly Person[]; meId: string;
  /** A personal board: every task without a bot is the reader's own, assigned or not. */
  personal: boolean;
  /** Local `YYYY-MM-DD`, and the moment "recently" starts. */
  today: string; since: number;
  /** Stops already in this walk. They keep their place when a refresh leaves them with nothing. */
  known?: readonly StopHead[];
}

/**
 * Where "recently" starts: the beginning of yesterday, or of Friday on a Sunday or Monday, so a Monday stand-up covers the
 * end of last week. Counted on the calendar, so a daylight saving change never moves it.
 */
export function recentSince(now: number): { from: number; words: string } {
  const d = new Date(now);
  const back = d.getDay() === 1 ? 3 : d.getDay() === 0 ? 2 : 1;
  return { from: new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime(), words: back === 1 ? "yesterday" : "Friday" };
}

const RANK: Record<StopKind, number> = { person: 0, unassigned: 1, bot: 2 };

/** People first (by name), then the tasks nobody has, then bots and agents. Only those with something to go over. */
export function walkStops(i: WalkInput): Stop[] {
  const names = namesById(i.people, i.meId);
  const waiting = waitingColumns(i.columns, i.doneColumn);
  const order = new Map(i.columns.map((c, n) => [c.id, n]));
  const stops = new Map<string, Stop>();
  for (const h of i.known ?? []) stops.set(h.key, { ...h, progress: [], held: [], done: [], next: [] });
  const headOf = (t: Task): StopHead => {
    const kind = assigneeKind(t);
    const mine: StopHead = { key: `user:${i.meId}`, kind: "person", name: names.get(i.meId) ?? "You", mark: { assignee: null, assigneeLabel: null } };
    if (kind === null) return i.personal ? mine : { key: UNASSIGNED, kind: "unassigned", name: "Unassigned", mark: { assignee: null, assigneeLabel: null } };
    const mark = { assignee: t.assignee, assigneeLabel: t.assigneeLabel };
    if (kind !== "user") return { key: assigneeValue(t), kind: "bot", name: assigneeName(t), mark };
    const id = assignedUserId(t);
    if (i.personal && id === i.meId) return mine;
    return { key: assigneeValue(t), kind: "person", name: (id ? names.get(id) : undefined) ?? assigneeName(t), mark };
  };
  for (const t of i.tasks) {
    if (!order.has(t.column)) continue; // not on the board as drawn
    const finished = t.column === i.doneColumn;
    if (finished && !(t.updatedAt >= i.since)) continue;
    const head = headOf(t);
    let stop = stops.get(head.key);
    if (!stop) { stop = { ...head, progress: [], held: [], done: [], next: [] }; stops.set(head.key, stop); }
    else if (stop.name !== head.name) stop.name = head.name;
    const into: Section = finished ? "done" : isBlocked(t) || isOverdue(t, i.today) ? "held" : waiting.has(t.column) ? "next" : "progress";
    stop[into].push(t);
  }
  const place = (a: Task, b: Task) => (order.get(a.column) ?? 0) - (order.get(b.column) ?? 0) || a.order - b.order || a.createdAt - b.createdAt;
  const out = [...stops.values()];
  for (const s of out) {
    s.progress.sort(place);
    // the longest overdue first; what is only blocked follows, in board order
    s.held.sort((a, b) => (isOverdue(a, i.today) ? a.due ?? "" : "~").localeCompare(isOverdue(b, i.today) ? b.due ?? "" : "~") || place(a, b)); s.next.sort(place);
    s.done.sort((a, b) => b.updatedAt - a.updatedAt);
  }
  return out.sort((a, b) => RANK[a.kind] - RANK[b.kind] || byName(a, b) || a.key.localeCompare(b.key));
}

/** The next stop from `at` that is not away (`dir` 1 or -1), or null at the end. An unknown `at` starts from that end. */
export function stepStop(stops: readonly StopHead[], at: string | null, away: ReadonlySet<string>, dir: 1 | -1): string | null {
  const from = at === null ? -1 : stops.findIndex((s) => s.key === at);
  for (let n = from < 0 ? (dir === 1 ? 0 : stops.length - 1) : from + dir; n >= 0 && n < stops.length; n += dir) {
    const s = stops[n];
    if (s && !away.has(s.key)) return s.key;
  }
  return null;
}

/** "2 in progress, 1 blocked or overdue, 3 next". What is zero is left out; nothing at all is said in words. */
export function stopWords(s: Pick<Stop, Section>): string {
  const part = (n: number, what: string) => (n ? [`${n} ${what}`] : []);
  return [...part(s.progress.length, "in progress"), ...part(s.held.length, "blocked or overdue"), ...part(s.done.length, "done recently"), ...part(s.next.length, "next")].join(", ")
    || "Nothing to go over on this board";
}

// ---------------------------------------------------------------- the clock

/** How long to aim for with each person, in minutes. 0 is no guide. */
export const GUIDES = [0, 1, 2, 3, 5] as const;
export type Guide = (typeof GUIDES)[number];
export const DEFAULT_GUIDE: Guide = 2;
export const WALK_KEY = "teamboard.walk";
/** The guide as remembered on this device. Anything unexpected is the usual two minutes. */
export function parseGuide(raw: unknown): Guide {
  const g = raw && typeof raw === "object" ? (raw as { guide?: unknown }).guide : undefined;
  return GUIDES.find((x) => x === g) ?? DEFAULT_GUIDE;
}

const MINUTE = 60_000;
/** Whole minutes, in words: "Just started", "1 min", "12 min". */
export function clockWords(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / MINUTE);
  return m < 1 ? "Just started" : `${m} min`;
}
/** How far along the guide this person is (0 to 1), and the words for it. Null with no guide. */
export function guideState(ms: number, guide: Guide): { share: number; words: string } | null {
  if (!guide) return null;
  const share = Math.max(0, ms) / (guide * MINUTE);
  return share < 1 ? { share, words: `About ${guide} min each` } : { share: 1, words: `Past ${guide} min` };
}

// ---------------------------------------------------------------- the summary

/** Why a task is on the blocked list, in words: `waits on “API keys”`, `overdue 2 days`. */
export function heldReasons(t: Task, today: string): string[] {
  const out: string[] = [];
  const blockers = openBlockers(t);
  if (blockers.length) out.push(`waits on ${blockers.map((b) => `“${b.title}”`).join(", ")}`);
  else if (isBlocked(t)) out.push("blocked");
  if (isOverdue(t, today)) out.push((dueInfo(t.due, today)?.label ?? "Overdue").toLowerCase());
  return out;
}

export interface WalkSummary {
  counts: Record<Section, number>;
  held: { task: Task; who: string; why: string[] }[];
  /** Names of the stops shown in this walk, and of those marked away. */
  seen: string[]; away: string[];
}
export function walkSummary(stops: readonly Stop[], seen: ReadonlySet<string>, away: ReadonlySet<string>, today: string): WalkSummary {
  const sum = (s: Section) => stops.reduce((n, x) => n + x[s].length, 0);
  return {
    counts: { progress: sum("progress"), held: sum("held"), done: sum("done"), next: sum("next") },
    held: stops.flatMap((s) => s.held.map((task) => ({ task, who: s.name, why: heldReasons(task, today) }))),
    seen: stops.filter((s) => seen.has(s.key) && !away.has(s.key)).map((s) => s.name),
    away: stops.filter((s) => away.has(s.key)).map((s) => s.name),
  };
}

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
/** The summary as plain text, for a message or a note. `date` and `where` are already in words. */
export function summaryText(s: WalkSummary, o: { where: string; date: string; elapsed: number; since: string }): string {
  const lines = [
    `Stand-up${o.where ? `, ${oneLine(o.where)}` : ""}, ${o.date}`,
    `Time: ${o.elapsed < MINUTE ? "under a minute" : clockWords(o.elapsed)}`,
    ...(s.seen.length ? [`Went through: ${s.seen.map(oneLine).join(", ")}`] : []),
    ...(s.away.length ? [`Away: ${s.away.map(oneLine).join(", ")}`] : []),
    `In progress: ${s.counts.progress}`,
    `Blocked or overdue: ${s.counts.held}`,
    `Done, changed since ${o.since}: ${s.counts.done}`,
    `Next: ${s.counts.next}`,
  ];
  if (s.held.length) lines.push("", "Blocked or overdue:", ...s.held.map((h) => `- ${oneLine(h.task.title)} (${oneLine(h.who)}): ${h.why.map(oneLine).join("; ")}`));
  return lines.join("\n");
}
