// "Review your week" (Labs, this app's `labsWeekReview` setting, off by default): which week it is about, what each of its steps
// holds, and what is kept of it. Pure: reviewSources.ts asks the other apps, useReview.ts keeps it and ReviewPage.tsx draws it.
//
// A review is the person's own. It is kept in this app's storage on this device under who they are, never sent anywhere; only the
// check-in they post at the end goes further, with the words they left in its three boxes.
import { lineKey, taskNamed } from "./blockerTasks";
import { parseCheckin, sameWords, saysNothing, withoutNote, type Entry } from "./checkinBody";
import { isBlocked, type Health, type Task, type Update } from "./core";
import { dateWords, dayStart, dayString, localDay, plusDays } from "./days";
import type { Words } from "./draftStep";
import { lateWords, stateOf, taskFor, type BoardTasks } from "./boardTasks";
import { waitsOn, waitWords } from "./inTheWay";
import { lengthWords, line, NO_TITLE, wallTime } from "./yourDay";
import { weekStart } from "./weeks";

const DAY = 86_400_000;
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const listed = (words: readonly string[]): string => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

// ------------------------------------------------------------------ which week

/** `week` and `ahead`: the Mondays of the week being closed and of the one being opened. `offered`: the button stands by the tabs. */
export interface ReviewWeek { week: string; ahead: string; offered: boolean }
/** From Thursday noon a review closes this week; before that it is still last week's. Offered until Monday at 9 in the evening. */
export function reviewWeek(now: number): ReviewWeek {
  const d = new Date(now), day = (d.getDay() + 6) % 7, closing = day > 3 || (day === 3 && d.getHours() >= 12);
  const week = dayString(weekStart(now, closing ? 0 : -1));
  return { week, ahead: plusDays(week, 7), offered: closing || (day === 0 && d.getHours() < 21) };
}
export const weekday = (day: string, short = false): string => new Date(dayStart(day)).toLocaleDateString(undefined, { weekday: short ? "short" : "long" });
/** "Monday, Dec 28". Always a day close by, so its year goes without saying. */
export const dayName = (day: string): string => `${weekday(day)}, ${dateWords(dayStart(day), dayStart(day))}`;

// ------------------------------------------------------------------ what is kept

export const STEPS = ["done", "slipped", "way", "ahead", "say"] as const;
export type StepId = (typeof STEPS)[number];
/** One of the three things that matter most. `due`: the task's date when it was picked. `done`: ticked by hand, for one that is no task. */
export interface Thing { text: string; task?: string; due?: string; done?: true }
export interface Review {
  week: string; step: StepId;
  /** Something of their own that got done, and the tasks they starred. */
  line: string; starred: string[];
  picks: Thing[]; note: string;
  /** The check-in as it reads, and as it was last drafted: a box nobody has typed in follows the review. */
  words?: Words; drafted?: Words; health?: Health;
  doneAt?: number; postedAt?: number;
}
/** `solved`: blockers of their own check-ins marked solved, by lineKey(), and when. */
export interface Kept { now: Review | null; last: Review | null; solved: Record<string, number> }
export const MOST_PICKS = 3;
const KEEP_SOLVED = 100;

export const fresh = (week: string): Review => ({ week, step: "done", line: "", starred: [], picks: [], note: "" });

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const when = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const day = (v: unknown): string => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
const words = (v: unknown): Words | undefined => { const w = rec(v); return w ? { done: text(w.done, 20_000), next: text(w.next, 20_000), blockers: text(w.blockers, 20_000) } : undefined; };
function readReview(v: unknown): Review | null {
  const r = rec(v), week = day(r?.week);
  if (!r || !week) return null;
  const said = words(r.words), drafted = words(r.drafted), doneAt = when(r.doneAt), postedAt = when(r.postedAt);
  return {
    week, step: STEPS.find(s => s === r.step) ?? "done", line: text(r.line, 500), note: text(r.note, 5000),
    starred: Array.isArray(r.starred) ? r.starred.filter((s): s is string => typeof s === "string").slice(0, 200) : [],
    picks: (Array.isArray(r.picks) ? r.picks : []).flatMap((x): Thing[] => {
      const p = rec(x), title = line(p?.text, 200), due = day(p?.due);
      return p && title ? [{ text: title, ...(typeof p.task === "string" && p.task ? { task: p.task } : {}), ...(due ? { due } : {}), ...(p.done === true ? { done: true as const } : {}) }] : [];
    }).slice(0, MOST_PICKS),
    ...(said ? { words: said } : {}), ...(drafted ? { drafted } : {}),
    ...(r.health === "on_track" || r.health === "at_risk" || r.health === "off_track" ? { health: r.health } : {}),
    ...(doneAt === undefined ? {} : { doneAt }), ...(postedAt === undefined ? {} : { postedAt }),
  };
}
export function readKept(v: unknown): Kept {
  const k = rec(v);
  return { now: readReview(k?.now), last: readReview(k?.last), solved: Object.fromEntries(Object.entries(rec(k?.solved) ?? {}).filter((e): e is [string, number] => when(e[1]) !== undefined)) };
}
/** What is kept, with a review for this week. One of an earlier week that was finished is the last one now. */
export function forWeek(kept: Kept, week: string): Kept & { now: Review } {
  if (kept.now?.week === week) return { ...kept, now: kept.now };
  return { solved: kept.solved, now: fresh(week), last: kept.now?.doneAt && kept.now.week < week ? kept.now : kept.last };
}
export const withSolved = (solved: Kept["solved"], key: string, at: number | null): Kept["solved"] => {
  const { [key]: _, ...rest } = solved;
  return Object.fromEntries((at === null ? Object.entries(rest) : [...Object.entries(rest), [key, at] as const]).sort((a, b) => b[1] - a[1]).slice(0, KEEP_SOLVED));
};
/** The moment this review looks back from: where the last one ended when that was inside its own week, else this week's Monday. */
export function lookBackFrom(week: string, last: Review | null): number {
  const monday = dayStart(week);
  return last?.doneAt && last.week === plusDays(week, -7) && last.doneAt < monday && last.doneAt >= dayStart(last.week) ? last.doneAt : monday;
}

// ------------------------------------------------------------------ the three things

export type Became = "done" | "moved" | "open" | "gone";
/** What a pick is by now. Without a board only what was ticked by hand is known. */
export function becameOf(pick: Thing, week: string, board: BoardTasks | null): Became | null {
  if (pick.done) return "done";
  if (!board) return pick.task ? null : "open";
  const task = pick.task ? board.tasks.find(t => t.id === pick.task) : undefined;
  if (!task) return pick.task ? "gone" : "open";
  if (stateOf(task, board) === "done") return "done";
  // It was picked for the week after the one that was reviewed; a date after that week is another plan.
  return task.due && task.due !== pick.due && task.due > plusDays(week, 13) ? "moved" : "open";
}
export const BECAME: Record<Became, string> = { done: "done", moved: "moved", open: "still open", gone: "no longer on the board" };
const NUMBERS = ["no", "one", "two", "three"];
/** "Last week you picked three things: 2 done, 1 moved." */
export function recapWords(last: Review, week: string, board: BoardTasks | null): string {
  const n = last.picks.length, start = `${last.week === plusDays(week, -7) ? "Last week you" : "In your last review you"} picked ${NUMBERS[n] ?? n} ${n === 1 ? "thing" : "things"}`;
  const all = last.picks.map(p => becameOf(p, last.week, board));
  if (all.includes(null)) return `${start}.`;
  const parts = (["done", "moved", "open", "gone"] as const).flatMap(b => { const k = all.filter(a => a === b).length; return k ? [{ k, words: BECAME[b] }] : []; });
  const [only] = parts;
  return parts.length === 1 && only ? `${start}: ${n === 1 ? "" : n === 2 ? "both " : "all "}${only.words}.` : `${start}: ${parts.map(p => `${p.k} ${p.words}`).join(", ")}.`;
}
/** The review whose three things stand at the top of Check-ins now: the newest finished one, until its week is over. */
export function standing(kept: Kept, now: number): Review | null {
  const today = dayString(now);
  return [kept.now, kept.last].find((r): r is Review => !!r?.doneAt && r.picks.length > 0 && today < plusDays(r.week, 14)) ?? null;
}

// ------------------------------------------------------------------ 1. what got done

/** The person's tasks that were finished in that time, oldest first. A board keeps no finish time, so the last change counts. */
export const finishedTasks = (board: BoardTasks, from: number, until: number): Task[] =>
  board.tasks.filter(t => stateOf(t, board) === "done" && (t.updatedAt ?? 0) >= from && (t.updatedAt ?? 0) < until).sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0));

export interface TimeOn { key: string; title: string; minutes: number; task?: string }
/** Time focused by task (`focus.digest.list.v1`), the longest first. Blocks without a task go by their title. Null when it cannot be used. */
export function timeByTask(out: unknown, board: BoardTasks | null, from: number, until: number): TimeOn[] | null {
  const digests = rec(out)?.digests;
  if (!Array.isArray(digests)) return null;
  const by = new Map<string, TimeOn>();
  for (const x of digests) {
    const d = rec(x), title = line(d?.title), ended = typeof d?.completedAt === "string" ? Date.parse(d.completedAt) : NaN, spent = when(d?.focusedMin) ?? 0;
    if (!d || !title || !(ended >= from && ended < until) || spent <= 0) continue;
    const task = board?.tasks.find(t => t.id === d.linkedTaskId) ?? taskNamed(board?.tasks ?? [], { text: title, more: [] });
    const name = task?.title ?? title, key = task?.id ?? sameWords(title), had = by.get(key);
    by.set(key, { key, title: name, minutes: (had?.minutes ?? 0) + spent, ...(task ? { task: task.id } : {}) });
  }
  return [...by.values()].sort((a, b) => b.minutes - a.minutes);
}

export interface Happening { title: string; start: number; end: number; /** Schedule gave no title for it. */ unnamed: boolean }
/** The person's own time blocks (`schedule.blocks.list.v1`). Null when there is no such list. */
export interface Block { title: string; start: number; end: number; day: string; task?: string }
export function readBlocks(out: unknown): Block[] | null {
  const list = rec(out)?.blocks;
  return !Array.isArray(list) ? null : list.flatMap((x): Block[] => {
    const b = rec(x), start = when(b?.start), end = when(b?.end), title = line(b?.title, 120);
    return b && title && start !== undefined && end !== undefined && end > start ? [{ title, start, end, day: dayString(start), ...(typeof b.taskId === "string" && b.taskId ? { task: b.taskId } : {}) }] : [];
  });
}
/** The person's events (`schedule.events.list.v1`), soonest first. `shared`: a team's schedule, where only events that are theirs count. */
export function readEvents(out: unknown, shared: boolean): Happening[] | null {
  const answer = rec(out);
  if (!answer || !Array.isArray(answer.events) || typeof answer.problem === "string" || (shared && answer.own !== true)) return null;
  return answer.events.flatMap((x): Happening[] => {
    const e = rec(x), title = line(e?.title, 120), start = wallTime(e?.start), end = wallTime(e?.end);
    if (!e || start === null || end === null || end <= start) return [];
    const unnamed = e.busy === true || !title || NO_TITLE.has(title.toLocaleLowerCase());
    return [{ title: unnamed ? "" : title, start, end, unnamed }];
  }).sort((a, b) => a.start - b.start);
}
const isBlock = (e: Happening, blocks: readonly Block[]) => blocks.find(b => b.start === e.start && b.end === e.end);
/** What was held in that time, without the time set aside for tasks: that is counted as focus, or as a task that slipped. */
export const heldEvents = (events: readonly Happening[], blocks: readonly Block[], from: number, until: number): Happening[] =>
  events.filter(e => e.end > from && e.end <= until && !isBlock(e, blocks));

/** "Design review, Budget check (2 times) and 3 private events". */
export function heldWords(held: readonly Happening[], most = 6): string {
  const by = new Map<string, { title: string; n: number }>();
  for (const e of held) if (!e.unnamed) { const k = sameWords(e.title), had = by.get(k); by.set(k, { title: had?.title ?? e.title, n: (had?.n ?? 0) + 1 }); }
  const named = [...by.values()].map(x => (x.n > 1 ? `${x.title} (${x.n} times)` : x.title)), hidden = held.filter(e => e.unnamed).length, more = named.length - most;
  return listed([...named.slice(0, most), ...(more > 0 ? [`${more} more`] : []), ...(hidden ? [some(hidden, "private event")] : [])]);
}

// ------------------------------------------------------------------ 2. what slipped

export interface Slip { task: Task; why: string }
/** Tasks past their date, then those that had time set aside on an earlier day and were not finished or planned again. */
export function slippedTasks(board: BoardTasks, blocks: readonly Block[], now: number): Slip[] {
  const today = dayString(now), open = board.tasks.filter(t => stateOf(t, board) !== "done");
  const late = open.filter(t => t.due && t.due < today).sort((a, b) => (a.due ?? "").localeCompare(b.due ?? "")).map(task => ({ task, why: cap(lateWords(task, today)) }));
  const planned = open.filter(t => !t.due).flatMap((task): Slip[] => {
    const mine = blocks.filter(b => b.task === task.id), last = mine.filter(b => b.day < today).sort((a, b) => a.start - b.start).at(-1);
    return last && !mine.some(b => b.day >= today) ? [{ task, why: `Planned for ${weekday(last.day)}, not finished` }] : [];
  });
  return [...late, ...planned];
}
const cap = (s: string) => s.replace(/^./, c => c.toUpperCase());

// ------------------------------------------------------------------ 3. what is in the way

/** `task`: a blocked task, or the task that blocks as the person wrote it. `label`: it is blocked by its label, which can be taken off here. */
export interface Obstacle { key: string; text: string; why: string; entry?: Entry; task?: Task; label?: true; /** The open blocker of a shared project it is. */ way?: string; /** When the check-in that says it was written. */ at: number }
export const isLabelled = (t: Task): boolean => !waitsOn(t).length && (t.labels ?? []).some(l => l.toLowerCase() === "blocked");

/** The blockers of the person's own latest check-in that they have not marked solved. */
export function ownBlockers(last: Update | null, solved: Kept["solved"]): Entry[] {
  return last ? (parseCheckin(last.body)?.blockers ?? []).filter(e => !saysNothing(e.text) && (solved[lineKey(e.text)] ?? -Infinity) < last.createdAt) : [];
}
/** Written blockers and blocked tasks, each thing once: a line that means a blocked task is that task. */
export function obstacles(said: readonly { entry: Entry; way?: string; since: number; at: number }[], board: BoardTasks | null, now: number): Obstacle[] {
  const blocked = (board?.tasks ?? []).filter(t => board && stateOf(t, board) === "blocked"), named = new Set<string>();
  const written = said.map(({ entry, way, since, at }): Obstacle => {
    const task = taskFor(entry.lines[0] ?? entry.text, blocked), ago = localDay(now) - localDay(since);
    if (task) named.add(task.id);
    return { key: `said:${lineKey(entry.text)}`, text: withoutNote(entry.text), at, entry, ...(way ? { way } : {}), ...(task ? { task } : {}),
      why: ago < 1 ? "From your check-in today" : `In the way since ${ago === 1 ? "yesterday" : ago < 7 ? weekday(dayString(since)) : dateWords(since, now)}` };
  });
  return [...written, ...blocked.filter(t => !named.has(t.id)).map((task): Obstacle => ({ key: `task:${task.id}`, text: task.title, at: 0, task, why: cap(waitWords(task)) || "Blocked on the board", ...(isLabelled(task) ? { label: true as const } : {}) }))];
}

// ------------------------------------------------------------------ 4. the week ahead

export interface DayAhead { day: string; events: { title: string; at: number; /** Runs over a day or longer. */ long: boolean }[]; unnamed: number; minutes: number; due: Task[] }
/** The days still to come of that week, a day off only when something is on it. */
export function daysAhead(ahead: string, events: readonly Happening[], blocks: readonly Block[], board: BoardTasks | null, now: number): DayAhead[] {
  const today = dayString(now), open = (board?.tasks ?? []).filter(t => board && t.due && stateOf(t, board) !== "done");
  return Array.from({ length: 7 }, (_, i) => plusDays(ahead, i)).filter(d => d >= today).flatMap((d): DayAhead[] => {
    const start = dayStart(d), end = dayStart(plusDays(d, 1));
    const mine = events.filter(e => e.start < end && e.end > start).map(e => ({ ...e, title: e.title || isBlock(e, blocks)?.title || "", long: e.end - e.start >= DAY }));
    let minutes = 0, until = start;
    for (const e of mine) if (!e.long) { const s = Math.max(e.start, until), f = Math.min(e.end, end); if (f > s) { minutes += (f - s) / 60_000; until = f; } }
    const due = open.filter(t => t.due === d), out: DayAhead = { day: d, minutes: Math.round(minutes), due, unnamed: mine.filter(e => !e.title).length, events: mine.filter(e => e.title).map(e => ({ title: e.title, at: e.start, long: e.long })) };
    const off = [0, 6].includes(new Date(start).getDay());
    return off && !mine.length && !due.length ? [] : [out];
  });
}
export const eventCount = (d: DayAhead): number => d.events.length + d.unnamed;
/** "5 events, 6 h · 2 due", or "Open". `schedule`: whether events are known at all. */
export function dayLoad(d: DayAhead, schedule: boolean): string {
  const n = eventCount(d), parts = [...(n ? [`${some(n, "event")}${d.minutes ? `, ${lengthWords(d.minutes)}` : ""}`] : []), ...(d.due.length ? [`${d.due.length} due`] : [])];
  return parts.join(" · ") || (schedule ? "Open" : "Nothing due");
}
const FULL_MIN = 300, FULL_EVENTS = 5;
/** One or two sentences about the shape of the week: its full days, and the ones that are open. */
export function aheadWords(days: readonly DayAhead[], schedule: boolean): string {
  if (!days.length) return "";
  const full = days.filter(d => d.minutes >= FULL_MIN || eventCount(d) >= FULL_EVENTS || d.due.length >= FULL_EVENTS).sort((a, b) => b.minutes - a.minutes || eventCount(b) - eventCount(a));
  const free = schedule ? days.filter(d => !eventCount(d) && !d.due.length) : [], names = (list: readonly DayAhead[]) => listed([...list].sort((a, b) => a.day.localeCompare(b.day)).map(d => weekday(d.day)));
  if (free.length === days.length) return days.length > 1 ? "Nothing is planned yet, so the week is yours to shape." : `${weekday(days[0]?.day ?? "")} is open.`;
  const [first] = full, busy = !first ? "" : full.length === 1 ? `${weekday(first.day)} is full: ${dayLoad(first, schedule).replace(" · ", ", and ")}.` : `${names(full)} are full.`;
  const open = !free.length ? "" : free.length === 1 ? `${names(free)} is open.` : `${names(free)} are open.`;
  return [busy, open].filter(Boolean).join(" ") || (schedule ? "No day is overfull." : "");
}
/** Open tasks to pick from: due in that week, under way, then the rest with a date first. */
export function toPickFrom(board: BoardTasks | null, ahead: string): Task[] {
  if (!board) return [];
  const last = plusDays(ahead, 6), rank = (t: Task) => (t.due && t.due <= last ? 0 : stateOf(t, board) === "underway" ? 1 : t.due ? 2 : 3);
  return board.tasks.filter(t => !["done", "blocked"].includes(stateOf(t, board))).map((t, i) => ({ t, i, r: rank(t) })).sort((a, b) => a.r - b.r || (a.t.due ?? "9").localeCompare(b.t.due ?? "9") || a.i - b.i).map(x => x.t);
}
/** A pick from what was typed: the open task it names, else the words themselves. */
export function pickOf(typed: string, tasks: readonly Task[]): Thing | null {
  const title = line(typed, 200), named = title ? taskNamed(tasks, { text: title, more: [] })?.id : undefined, task = tasks.find(t => t.id === named);
  return !title ? null : task ? pickTask(task) : { text: title };
}
export const pickTask = (t: Task): Thing => ({ text: t.title, task: t.id, ...(t.due ? { due: t.due } : {}) });

// ------------------------------------------------------------------ 5. say it

const NEXT_MOST = 7, DONE_MOST = 20;
export interface DraftFrom { finished: readonly Task[]; line: string; starred: readonly string[]; picks: readonly Thing[]; days: readonly DayAhead[]; way: readonly Obstacle[]; late: number }
/** The check-in the review makes: what they starred first, then their own line; the three things first; what still stands in the way. */
export function reviewDraft({ finished, line: own, starred, picks, days, way, late }: DraftFrom): Words & { health: Health } {
  const star = new Set(starred), bullets = (list: readonly string[]) => {
    const seen = new Set<string>();
    return list.map(l => l.replace(/\s+/g, " ").trim()).filter(l => { const w = sameWords(l); if (!l || seen.has(w)) return false; seen.add(w); return true; }).map(l => `- ${l}`).join("\n");
  };
  const titles = [...finished.filter(t => star.has(t.id)).map(t => t.title), own, ...finished.filter(t => !star.has(t.id)).map(t => t.title)].slice(0, DONE_MOST);
  const next = [...picks.map(p => p.text), ...days.flatMap(d => d.due).filter(t => !isBlocked(t)).map(t => t.title)].slice(0, NEXT_MOST);
  const waits = (o: Obstacle) => { const on = o.entry ? "" : o.task ? waitWords(o.task) : ""; return on ? `${o.text} (${on})` : o.text; };
  return { done: bullets(titles), next: bullets(next), blockers: bullets(way.map(waits)), health: way.some(o => o.task) ? "off_track" : way.length || late ? "at_risk" : "on_track" };
}
const BOXES = ["done", "next", "blockers"] as const;
/** The check-in as it was left, where a box nobody has typed in follows what the review says now. */
export function redraft(kept: Pick<Review, "words" | "drafted">, now: Words): Words {
  const out = { ...now };
  for (const b of BOXES) { const said = kept.words?.[b]; if (said !== undefined && said !== kept.drafted?.[b]) out[b] = said; }
  return out;
}
