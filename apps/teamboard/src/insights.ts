// Insights: what the tasks shown say about how the work goes. Pure: the numbers, the words for them, and the same numbers as text and
// as a CSV file. InsightsView.tsx draws them.
//
// Where a number comes from:
//  - when a task was added: the board says so (`createdAt`), for every task that is still on it;
//  - when it was moved, started and finished: the record this device keeps (boardHistory.ts), from the day it began;
//  - a task that was finished before that day: only that it is finished, and that it has not changed since `updatedAt`. It counts on
//    that day, is drawn lighter, and how long it took is "at most".
// A number that none of these gives is left out, and how many were left out is said.
import { toCsv } from "@mini/bring/csv";
import { assigneeName, assigneeKind, dayString, type Column, type Task } from "./core";
import { changedAt, columnAt, type BoardHistory } from "./boardHistory";
import { addDays, dayLabel, isDay, shortDay, weekStart } from "./plan";
import { BY_LABEL, lanesOf, type Lane, type RowBy, type RowFacts } from "./rows";

const DAY = 86_400_000, HOUR = 3_600_000;
export const tasksWord = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"}`;
/** The first moment of a day here. */
export function dayStart(day: string): number { const [y = 0, m = 1, d = 1] = day.split("-").map(Number); return new Date(y, m - 1, d).getTime(); }
const dayOf = (at: number): string => dayString(new Date(at));

// ---------------------------------------------------------------- the range

export type RangeId = "2w" | "6w" | "3m" | "1y";
export const RANGES: readonly { id: RangeId; label: string; words: string }[] = [
  { id: "2w", label: "2 weeks", words: "the last 2 weeks" }, { id: "6w", label: "6 weeks", words: "the last 6 weeks" },
  { id: "3m", label: "3 months", words: "the last 3 months" }, { id: "1y", label: "1 year", words: "the last 12 months" },
];
/** `label` stands under the chart, `words` are the days it holds. `to` is its last day. */
export interface Bucket { from: string; to: string; label: string; words: string }

const months = (day: string, n: number): string => { const [y = 0, m = 1] = day.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10); };
const daysWords = (from: string, to: string): string => (from === to ? dayLabel(from, { weekday: "short", month: "short", day: "numeric" }) : `${shortDay(from)} to ${shortDay(to)}`);

/** The days, weeks or months of a range, oldest first. The last one is under way. */
export function bucketsOf(range: RangeId, today: string): Bucket[] {
  if (range === "2w") return Array.from({ length: 14 }, (_, i) => { const d = addDays(today, i - 13); return { from: d, to: d, label: shortDay(d), words: daysWords(d, d) }; });
  if (range === "1y") return Array.from({ length: 12 }, (_, i) => {
    const from = months(today, i - 11), end = addDays(months(today, i - 10), -1);
    return { from, to: end > today ? today : end, label: dayLabel(from, { month: "short" }), words: dayLabel(from, { month: "long", year: "numeric" }) };
  });
  const n = range === "6w" ? 6 : 13, monday = weekStart(today);
  return Array.from({ length: n }, (_, i) => { const from = addDays(monday, (i - n + 1) * 7), end = addDays(from, 6), to = end > today ? today : end; return { from, to, label: shortDay(from), words: daysWords(from, to) }; });
}

// ---------------------------------------------------------------- one task

export interface Fact {
  task: Task; added: number; done: boolean;
  /** When it was finished. `sure` is false when only its last change is known: it was finished then, or before. */
  finished: { at: number; sure: boolean } | null;
  /** When it first went into a column where work is done. "none": it went straight to Done, or waits. "unknown": before the record. */
  started: number | "none" | "unknown";
}
export interface BoardFacts { columns: readonly Column[]; doneColumn: string | undefined; /** The columns before work begins (waiting.ts). */ waiting: ReadonlySet<string>; history: BoardHistory | null; now: number }

export function factOf(task: Task, b: BoardFacts): Fact {
  const moves = b.history?.tasks[task.id]?.m ?? [], last = moves[moves.length - 1], done = task.column === b.doneColumn;
  const finished = !done ? null : last && last[0] === task.column && last[1] > 0 ? { at: last[1], sure: true } : { at: Math.min(changedAt(task), b.now), sure: false };
  let started: Fact["started"] = moves.length ? "none" : "unknown";
  for (const [column, at] of moves) {
    if (b.waiting.has(column)) continue;
    // Seen for the first time in the middle of things, or already finished: when it was begun is not known.
    if (column === "" || at === 0) { started = "unknown"; break; }
    if (column !== b.doneColumn) { started = at; break; }
  }
  return { task, added: task.createdAt, done, finished, started };
}

// ---------------------------------------------------------------- added and finished

export interface FlowBucket extends Bucket { added: Fact[]; finished: Fact[]; /** Of the finished ones: on the day of their last change. */ about: Fact[] }
export interface Flow { buckets: FlowBucket[]; added: Fact[]; finished: Fact[]; about: Fact[]; /** How many were added in the same time before. */ addedBefore: number; /** How many were finished in the same time before, or null when that is not known. */ finishedBefore: number | null }

export function flowOf(facts: readonly Fact[], range: RangeId, today: string, history: BoardHistory | null): Flow {
  const buckets: FlowBucket[] = bucketsOf(range, today).map((b) => ({ ...b, added: [], finished: [], about: [] }));
  const from = (buckets[0] as FlowBucket).from, days = Math.round((dayStart(today) - dayStart(from)) / DAY) + 1, before = addDays(from, -days);
  const put = (at: number, into: (b: FlowBucket) => Fact[], f: Fact): string => { const day = dayOf(at), b = buckets.find((x) => day >= x.from && day <= x.to); if (b) into(b).push(f); return day; };
  let addedBefore = 0, finishedBefore = 0;
  for (const f of facts) {
    const day = put(f.added, (b) => b.added, f);
    if (day >= before && day < from) addedBefore++;
    if (!f.finished) continue;
    const { sure, at } = f.finished, end = put(at, (b) => (sure ? b.finished : b.about), f);
    if (end >= before && end < from) finishedBefore++;
  }
  return { buckets, added: buckets.flatMap((b) => b.added), finished: buckets.flatMap((b) => b.finished), about: buckets.flatMap((b) => b.about), addedBefore, finishedBefore: history && dayOf(history.from) < before ? finishedBefore : null };
}

// ---------------------------------------------------------------- how work builds up

/** A column no longer on the board, and a task nobody saw in one yet. */
export const ELSEWHERE = "";
export interface PileColumn { id: string; name: string }
export interface PileDay { day: string; /** The moment it is counted at: the end of the day, or now. */ at: number; counts: number[]; total: number }
/** Open work by column at the end of each day the record holds. Columns are in the board's order, without Done. */
export interface Pile { columns: PileColumn[]; days: PileDay[]; /** The first day of the range, which may be before the record. */ from: string; /** The day the record began. */ since: string | null }

export function pileOf(facts: readonly Fact[], b: BoardFacts, range: RangeId, today: string): Pile {
  const from = (bucketsOf(range, today)[0] as Bucket).from, open = b.columns.filter((c) => c.id !== b.doneColumn), since = b.history ? dayOf(b.history.from) : null;
  const first = since && since > from ? since : from, span = since ? Math.max(0, Math.round((dayStart(today) - dayStart(first)) / DAY)) : 0;
  // A year of days would be a line of 365 steps nobody can point at: then it is counted once a week.
  const step = span > 100 ? 7 : 1, days: string[] = [];
  for (let i = span; i >= 0; i -= step) days.push(addDays(today, -i));
  if (days[days.length - 1] !== today) days.push(today);
  const at = days.map((d) => Math.min(dayStart(addDays(d, 1)) - 1, b.now)), index = new Map(open.map((c, i) => [c.id, i])), other = open.length;
  const counts = days.map(() => new Array<number>(open.length + 1).fill(0));
  for (const f of facts) for (const [i, when] of at.entries()) {
    const c = i === at.length - 1 ? f.task.column : columnAt(f.task, b.history?.tasks[f.task.id], when);
    if (c === null || c === b.doneColumn) continue;
    const row = counts[i] as number[], k = index.get(c) ?? other;
    row[k] = (row[k] ?? 0) + 1;
  }
  const strays = counts.some((r) => (r[other] ?? 0) > 0);
  const columns: PileColumn[] = [...open.map((c) => ({ id: c.id, name: c.name })), ...(strays ? [{ id: ELSEWHERE, name: "Not seen where" }] : [])];
  return { columns, from, since, days: days.map((day, i) => { const row = (counts[i] as number[]).slice(0, columns.length); return { day, at: at[i] as number, counts: row, total: row.reduce((a, n) => a + n, 0) }; }) };
}
/** The tasks behind one day of the chart, by column. */
export function pileTasks(facts: readonly Fact[], b: BoardFacts, pile: Pile, day: PileDay): { column: PileColumn; tasks: Task[] }[] {
  const last = day === pile.days[pile.days.length - 1], known = new Set(b.columns.map((c) => c.id));
  const where = (f: Fact): string | null => { const c = last ? f.task.column : columnAt(f.task, b.history?.tasks[f.task.id], day.at); return c === null || known.has(c) ? c : ELSEWHERE; };
  return pile.columns.map((column) => ({ column, tasks: facts.filter((f) => where(f) === column.id).map((f) => f.task) }));
}

// ---------------------------------------------------------------- how long tasks take

export type TookFrom = "start" | "added";
export const TOOK_STEPS: readonly { label: string; under: number }[] = [
  { label: "Same day", under: DAY }, { label: "1 to 2 days", under: 3 * DAY }, { label: "3 to 6 days", under: 7 * DAY }, { label: "1 to 2 weeks", under: 14 * DAY },
  { label: "2 to 4 weeks", under: 28 * DAY }, { label: "1 to 3 months", under: 91 * DAY }, { label: "Longer", under: Number.POSITIVE_INFINITY },
];
export interface Took { fact: Fact; ms: number; /** It took this long, or less. */ atMost: boolean }
export interface TookStep { label: string; took: Took[] }
export interface TookAll { steps: TookStep[]; all: Took[]; /** Half of them took this long or less. */ half: number | null; /** Nine in ten took this long or less, with ten or more to go by. */ most: number | null; atMost: number;
  /** Finished in the range, and left out: begun before the record, and never seen in progress. */ unknown: Fact[]; straight: Fact[] }

/** The value that `part` of a sorted list is at or below. */
const at = (sorted: readonly number[], part: number): number | null => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * part) - 1)] ?? null : null);

export function tookOf(flow: Flow, from: TookFrom): TookAll {
  const all: Took[] = [], unknown: Fact[] = [], straight: Fact[] = [];
  for (const fact of [...flow.finished, ...flow.about]) {
    if (!fact.finished) continue;
    const { at: end, sure } = fact.finished;
    if (from === "added") { all.push({ fact, ms: Math.max(0, end - fact.added), atMost: !sure }); continue; }
    if (fact.started === "none") straight.push(fact);
    else if (fact.started === "unknown" || !sure) unknown.push(fact);
    else all.push({ fact, ms: Math.max(0, end - fact.started), atMost: false });
  }
  all.sort((a, b) => a.ms - b.ms);
  const sorted = all.map((t) => t.ms), steps = TOOK_STEPS.map((s, i) => ({ label: s.label, took: all.filter((t) => t.ms < s.under && t.ms >= (TOOK_STEPS[i - 1]?.under ?? 0)) }));
  return { steps, all, half: at(sorted, 0.5), most: sorted.length >= 10 ? at(sorted, 0.9) : null, atMost: all.filter((t) => t.atMost).length, unknown, straight };
}

/** "40 minutes", "5 hours", "12 days", "3 months". */
export function lengthWords(ms: number): string {
  const say = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (ms < HOUR) return say(Math.max(1, Math.round(ms / 60_000)), "minute");
  if (ms < DAY) return say(Math.max(1, Math.round(ms / HOUR)), "hour");
  if (ms < 91 * DAY) return say(Math.round(ms / DAY), "day");
  if (ms < 730 * DAY) return say(Math.round(ms / (30.44 * DAY)), "month");
  return say(Math.round(ms / (365.25 * DAY)), "year");
}

// ---------------------------------------------------------------- the oldest open tasks

export interface Aged { task: Task; /** Since it was added. */ ms: number; /** Since it last changed. */ still: number }
export const agedOf = (facts: readonly Fact[], now: number): Aged[] => facts.filter((f) => !f.done).map((f) => ({ task: f.task, ms: Math.max(0, now - f.added), still: Math.max(0, now - changedAt(f.task)) })).sort((a, b) => b.ms - a.ms || a.task.title.localeCompare(b.task.title));

// ---------------------------------------------------------------- work by person, label…

export interface Share { lane: Lane; open: Task[]; finished: Fact[] }
/** Who and what the open work and the work finished in the range belong to. A task with several labels counts for each. */
export function sharesOf(by: RowBy, facts: readonly Fact[], flow: Flow, f: RowFacts): Share[] {
  const done = new Map([...flow.finished, ...flow.about].map((x) => [x.task.id, x])), counted = facts.filter((x) => !x.done || done.has(x.task.id)).map((x) => x.task);
  const has = (t: Task, key: string): boolean => t.labels.some((l) => l.trim().toLowerCase() === key);
  return lanesOf(by, counted, f).map((lane) => {
    const tasks = by.id === BY_LABEL && lane.key ? counted.filter((t) => has(t, lane.key)) : lane.tasks;
    return { lane, open: tasks.filter((t) => !done.has(t.id)), finished: tasks.flatMap((t) => done.get(t.id) ?? []) };
  }).filter((s) => s.open.length + s.finished.length > 0).sort((a, b) => Number(!a.lane.key) - Number(!b.lane.key) || b.open.length + b.finished.length - (a.open.length + a.finished.length));
}

// ---------------------------------------------------------------- in words

export interface Insights { range: RangeId; flow: Flow; pile: Pile; took: TookAll; tookFrom: TookFrom; aged: Aged[]; shares: Share[]; by: RowBy | undefined; open: number; late: Task[]; today: string }

const cut = (title: string, max = 60): string => (title.length > max ? `${title.slice(0, max - 1).trimEnd()}…` : title);
export const rangeWords = (id: RangeId): string => RANGES.find((r) => r.id === id)?.words ?? "";

/** How things stand: one plain sentence, and one or two more that say where to look. */
export function summaryOf(i: Insights): { first: string; more: string } {
  const about = i.flow.about.length, finished = i.flow.finished.length + about, added = i.flow.added.length, words = rangeWords(i.range);
  const n = `${about && finished ? "About " : ""}${tasksWord(finished)}`;
  const first = !finished && !added ? `Nothing was added or finished in ${words}, and ${tasksWord(i.open)} ${i.open === 1 ? "is" : "are"} open.`
    : !finished ? `Nothing was finished in ${words}, while ${tasksWord(added)} ${added === 1 ? "was" : "were"} added.`
    : !added ? `${n} ${finished === 1 ? "was" : "were"} finished in ${words}, and nothing new was added.`
    : `${n} ${finished === 1 ? "was" : "were"} finished and ${added} added in ${words}${about ? "" : added > finished ? ", so open work is growing" : added < finished ? ", so open work is shrinking" : ", so open work holds steady"}.`;
  // Whether open work grows is only said when every one of them was seen to finish.
  const more: string[] = [], now = i.pile.days[i.pile.days.length - 1], top = now ? Math.max(0, ...now.counts) : 0, tops = now?.counts.filter((c) => c === top).length ?? 0;
  const at = now && top > 1 && tops === 1 ? i.pile.columns[now.counts.indexOf(top)] : undefined;
  if (at && now && i.pile.columns.length > 1) more.push(`Most open work is in ${at.name}, ${top} of ${tasksWord(now.total)}.`);
  if (i.took.half !== null && i.took.all.length >= 3) more.push(`Half of ${i.took.all.length} finished tasks took ${lengthWords(i.took.half)} or less from ${i.tookFrom === "start" ? "start" : "being added"} to done.`);
  const old = i.aged[0];
  if (old && old.ms >= 14 * DAY && more.length < 2) more.push(`The oldest open task is “${cut(old.task.title)}”, added ${lengthWords(old.ms)} ago.`);
  if (i.late.length && more.length < 2) more.push(`${tasksWord(i.late.length)} ${i.late.length === 1 ? "is" : "are"} past the due date.`);
  return { first, more: more.join(" ") };
}

/** What a reader has to know to trust the numbers: from which day they count. */
export function basisOf(i: Pick<Insights, "pile" | "flow">): string {
  const { since } = i.pile;
  if (!since) return "This device could not read its record of moves, so a finished task counts on the day it last changed.";
  const day = dayLabel(since, { month: "short", day: "numeric", year: "numeric" });
  return i.flow.about.length ? `Moves are counted on this device since ${day}. A task finished before that counts on the day it last changed.` : `Moves are counted on this device since ${day}.`;
}

/** Which finished tasks the chart of how long they take leaves out, and why. */
export const leftOutWords = (i: Pick<Insights, "took">): string => [
  i.took.unknown.length ? `${tasksWord(i.took.unknown.length)} left out: when ${i.took.unknown.length === 1 ? "it was" : "they were"} started is not known.` : "",
  i.took.straight.length ? `${tasksWord(i.took.straight.length)} left out: ${i.took.straight.length === 1 ? "it" : "they"} went straight to done.` : "",
].filter(Boolean).join(" ");

/** The numbers as text to paste into a message. */
export function insightsText(i: Insights, title: string, filters: string): string {
  const s = summaryOf(i), now = i.pile.days[i.pile.days.length - 1], line = (name: string, value: string): string => `• ${name}: ${value}`;
  const out = [`${title}, ${rangeWords(i.range)}${filters ? ` (${filters})` : ""}`, "", s.first, ...(s.more ? [s.more] : []), "", "Open now"];
  for (const [k, c] of i.pile.columns.entries()) out.push(line(c.name, String(now?.counts[k] ?? 0)));
  if (i.took.half !== null) out.push("", "How long tasks took", line("Half of them", `${lengthWords(i.took.half)} or less`), ...(i.took.most !== null ? [line("Nine in ten", `${lengthWords(i.took.most)} or less`)] : []));
  if (i.aged.length) { out.push("", "Oldest open tasks"); for (const a of i.aged.slice(0, 5)) out.push(line(cut(a.task.title.replace(/\s+/g, " "), 90), `${lengthWords(a.ms)}${assigneeKind(a.task) ? `, ${assigneeName(a.task)}` : ""}`)); }
  if (i.by && i.shares.length) { out.push("", `By ${i.by.name.toLowerCase()}`); for (const x of i.shares.slice(0, 12)) out.push(line(x.lane.label, `${x.open.length} open, ${x.finished.length} finished`)); }
  out.push("", basisOf(i));
  return out.join("\n");
}

/** The numbers behind every chart, one to a line, so that a spreadsheet can sort and total them. */
export function insightsCsv(i: Insights): string {
  const rows: string[][] = [["Chart", "What", "From", "To", "Measure", "Number"]];
  for (const b of i.flow.buckets) for (const [m, n] of [["Added", b.added.length], ["Finished", b.finished.length], ["Finished, by last change", b.about.length]] as const) rows.push(["Added and finished", "", b.from, b.to, m, String(n)]);
  for (const d of i.pile.days) for (const [k, c] of i.pile.columns.entries()) rows.push(["Open work by column", c.name, d.day, d.day, "Open tasks", String(d.counts[k] ?? 0)]);
  const { from } = i.flow.buckets[0] as FlowBucket;
  for (const s of i.took.steps) rows.push(["How long tasks take", s.label, from, i.today, i.tookFrom === "start" ? "Tasks, from start to done" : "Tasks, from added to done", String(s.took.length)]);
  for (const a of i.aged) rows.push(["Open tasks by age", a.task.title, dayOf(a.task.createdAt), i.today, "Days since added", String(Math.floor(a.ms / DAY))]);
  for (const s of i.shares) for (const [m, n] of [["Open", s.open.length], ["Finished", s.finished.length]] as const) rows.push([`Work by ${i.by?.name.toLowerCase() ?? ""}`, s.lane.label, from, i.today, m, String(n)]);
  return toCsv(rows);
}

export interface InsightsInput { tasks: readonly Task[]; range: RangeId; tookFrom: TookFrom; by: RowBy | undefined; facts: BoardFacts; rows: RowFacts; today: string }
export function insightsOf(p: InsightsInput): { all: Insights; facts: Fact[] } {
  const facts = p.tasks.map((t) => factOf(t, p.facts)), flow = flowOf(facts, p.range, p.today, p.facts.history), open = facts.filter((f) => !f.done);
  return { facts, all: { range: p.range, flow, pile: pileOf(facts, p.facts, p.range, p.today), took: tookOf(flow, p.tookFrom), tookFrom: p.tookFrom, aged: agedOf(facts, p.facts.now), by: p.by,
    shares: p.by ? sharesOf(p.by, facts, flow, p.rows) : [], open: open.length, late: open.filter((f) => isDay(f.task.due) && f.task.due < p.today).map((f) => f.task), today: p.today } };
}

/** A round number at or above `n` for the top of an axis, and the lines under it: always whole tasks. */
export function axisOf(n: number): { top: number; lines: number[] } {
  if (n <= 4) { const top = Math.max(1, n); return { top, lines: Array.from({ length: top }, (_, i) => i + 1) }; }
  const raw = n / 4, pow = 10 ** Math.floor(Math.log10(raw)), step = Math.max(1, [1, 2, 2.5, 5, 10].map((k) => k * pow).find((k) => k >= raw && Number.isInteger(k)) ?? 10 * pow);
  const lines: number[] = [];
  for (let v = step; v < n + step; v += step) lines.push(v);
  return { top: lines[lines.length - 1] ?? n, lines };
}
