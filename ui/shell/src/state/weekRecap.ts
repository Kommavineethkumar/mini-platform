// How a week went in a workspace or project (docs/design/project-starters.md, "How the week went"): what a recap holds, and the lines
// Mini offers for it. Pure. goalsStore.ts reads it for Home, weekRecapStore.ts keeps it, frame/WeekDialog.tsx writes and shows it.
//
// A recap is one entry of the place's core room `goals`, `week-<its Monday>`: a person's own words and the lines they chose, kept as
// text. Mini offers lines from the board, the goals and what was decided (comments, meetings, polls, the board), all of it already shared with this place, and a person
// chooses before anybody reads it. It is about the work: no line says who did a thing or how much anyone did. Any teammate's Mini can
// write the room, so each part is checked, cut, and drawn as text.
import type { CoreEntry } from "@mini/types/coreRoom";
import type { DiscussionEntry } from "@mini/types/discussionIndex";
import { winnerOf } from "@mini/types/itemQuestion";
import { pollsOf } from "@mini/types/teamPolls";
import { farOf, farWords, isLate, type Goal, type Work } from "./goals";
import { leftProblem, type Outcome } from "../../../../apps/schedule/src/cameOfIt";
import { eventProblem, type ScheduleEvent } from "../../../../apps/schedule/src/model";
import { DECISION_LABEL } from "../../../../apps/teamboard/src/decisions";
import { parseBoard } from "./newHere";
import { dayFromKey, dayKey } from "./starterSets";
import { storyOf, weekName, weekOf } from "./storySoFar";

const WEEK = "week-", DAY = 864e5;
export const RECAP_WORDS = 1000;
/** The most lines of one part; more than this is the board itself. */
export const LINES_MAX = 30;
const LINE = 240;
/** What is due within this many days counts as still open; the rest is a number. */
const SOON_DAYS = 7;
const KEPT_MS = 183 * DAY;

export type Part = "goals" | "done" | "decided" | "open";
export type Lines = Record<Part, string[]>;
export const PARTS: readonly (readonly [Part, string])[] = [["goals", "Goals"], ["done", "Finished"], ["decided", "Decided"], ["open", "Still open"]];
export interface RecapWords { words: string; lines: Lines }
export interface Recap extends RecapWords { /** Its Monday, "2026-12-21". */ week: string; /** Who shared it. */ by: string; at: number; seq: number; value: unknown }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");
const linesOf = (v: unknown): string[] => [...new Set((Array.isArray(v) ? v.slice(0, LINES_MAX * 2) : []).map((x) => line(x, LINE)).filter(Boolean))].slice(0, LINES_MAX);
/** Line breaks stay in a person's own words; nothing else that cannot be seen does. */
const wordsOf = (v: unknown): string => (typeof v === "string" ? [...v.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/(?!\n)[\p{Cc}\p{Cf}]/gu, "").replace(/\n{3,}/g, "\n\n").trim()].slice(0, RECAP_WORDS).join("").trim() : "");

export const weekKey = (t: number): string => dayKey(weekOf(t));
/** The Monday a key stands for; null for a day that is no Monday. */
export function weekStart(key: string): number | null { const d = dayFromKey(key); return d && weekOf(d.getTime()) === d.getTime() ? d.getTime() : null; }
export const recapId = (week: string): string => `${WEEK}${week}`;
export function cleanRecap(v: { words?: unknown } & Partial<Record<Part, unknown>>): RecapWords {
  return { words: wordsOf(v.words), lines: { goals: linesOf(v.goals), done: linesOf(v.done), decided: linesOf(v.decided), open: linesOf(v.open) } };
}
export const saysNothing = (r: RecapWords): boolean => !r.words && PARTS.every(([p]) => !r.lines[p].length);
export function parseRecap(e: CoreEntry): Recap | null {
  const week = e.id.startsWith(WEEK) ? e.id.slice(WEEK.length) : "", v = e.value;
  if (!week || weekStart(week) === null || !isObj(v) || v.v !== 1) return null;
  const said = cleanRecap(v);
  return saysNothing(said) ? null : { week, ...said, by: line(v.by, 60) || "A teammate", at: e.at, seq: e.seq, value: v };
}
export const recapValue = (r: RecapWords, by: string): Record<string, unknown> => { const c = cleanRecap({ words: r.words, ...r.lines }); return { v: 1, by, words: c.words, ...c.lines }; };

/** The recaps of a place, the latest week first. */
export const recapsOf = (entries: readonly CoreEntry[]): Recap[] => entries.flatMap((e) => parseRecap(e) ?? []).sort((a, b) => b.week.localeCompare(a.week));
export const oldRecaps = (entries: readonly CoreEntry[], now: number): Recap[] => recapsOf(entries).filter((r) => now - (weekStart(r.week) ?? now) > KEPT_MS).slice(0, 20);
/** The one that is news on Home: of this week or the last one. */
export const latestRecap = (all: readonly Recap[], now: number): Recap | null => all.find((r) => r.week <= weekKey(now) && r.week >= weekKey(weekOf(now) - 3 * DAY)) ?? null;

/** The week somebody most likely means: on a Monday or Tuesday the one that is over. */
export const likelyWeek = (now: number): string => { const day = new Date(now).getDay(); return weekKey(day === 1 || day === 2 ? weekOf(now) - 3 * DAY : now); };
/** The weeks to choose from: this one, the last one, and every earlier one that has a recap. */
export function weekChoices(all: readonly Recap[], now: number): { value: string; label: string }[] {
  const near = [weekKey(now), weekKey(weekOf(now) - 3 * DAY)];
  return [...near, ...all.map((r) => r.week).filter((w) => w < near[1])].map((w) => ({ value: w, label: weekName(weekStart(w) ?? now, now) }));
}

// ------------------------------------------------------------------ the lines that are offered

export interface Offered {
  board: unknown; milestones: unknown; work: Work; goals: { open: readonly Goal[]; reached: readonly Goal[] };
  /** What people talk about here, with what was marked as decided. */ items: readonly Pick<DiscussionEntry, "title" | "decided">[];
  /** Schedule's events here, and what its meetings came to. */ events?: readonly CoreEntry[]; talk?: readonly CoreEntry[];
  /** The polls here. */ asked?: readonly CoreEntry[];
}
interface Said { at: number; text: string }
/** What was decided in the meetings here, as Schedule keeps it. One of an event that is gone is left out, as Schedule does. */
function saidInMeetings(events: readonly CoreEntry[], talk: readonly CoreEntry[]): Said[] {
  const titles = new Map(events.flatMap((e) => (eventProblem(e.value) === null ? [[e.id, line((e.value as ScheduleEvent).title, 80)] as const] : [])));
  return talk.flatMap((e) => {
    if (!e.id.startsWith("o~") || leftProblem(e.id, e.value) !== null) return [];
    const v = e.value as Outcome, title = titles.get(v.event);
    return title === undefined ? [] : [{ at: v.at, text: title ? `${title}: ${v.text}` : v.text }];
  });
}
/** What polls came to, once they closed. One where two answers are level, or nobody answered, decided nothing. */
const saidInPolls = (asked: readonly CoreEntry[], now: number): Said[] => pollsOf(asked, now).over.flatMap(({ poll, tally, ended }) => {
  const won = winnerOf(tally);
  return won === null || ended === undefined ? [] : [{ at: ended, text: `Poll: ${line(poll.question.text, 170)} ${poll.question.answers[won]}` }];
});
/**
 * The decisions on the board, by the task's id: a task labelled as one, once it says what was decided. That is when it came from a note
 * ("Decided on Dec 24 in …") or a workshop, or is in the last column. One that is still a question stays an open task.
 */
function saidOnBoard(raw: unknown): ReadonlyMap<string, Said> {
  const { done } = parseBoard(raw), all = isObj(raw) && Array.isArray(raw.tasks) ? raw.tasks.filter(isObj) : [], num = (v: unknown) => (typeof v === "number" ? v : 0);
  return new Map(all.flatMap((t): [string, Said][] => {
    const labels = Array.isArray(t.labels) ? t.labels.map((l) => line(l, 60).toLowerCase()) : [], text = line(t.title, 200);
    if (typeof t.id !== "string" || !text || !labels.includes(DECISION_LABEL.toLowerCase())) return [];
    if (labels.includes("workshop") || /^Decided\b/m.test(typeof t.notes === "string" ? t.notes : "")) return [[t.id, { at: num(t.createdAt), text }]];
    return t.column === done ? [[t.id, { at: num(t.updatedAt), text }]] : [];
  }));
}
/** A day that still reads right next week: never "tomorrow". */
const on = (key: string): string => dayFromKey(key)?.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) ?? key;
const first = (all: string[]): string[] => linesOf(all);

/** What Mini can say of a week from the work itself. What is open, and how far a goal is, are as they stand now. */
export function linesFor(o: Offered, week: string, now: number): Lines {
  const start = weekStart(week) ?? weekOf(now), end = weekOf(start + 10 * DAY), inWeek = (t: number) => t >= start && t < end;
  const story = storyOf({ board: o.board, milestones: o.milestones, updates: null, notes: [], events: [], sessions: [], shelf: [], started: null, names: new Map() }, now);
  const board = saidOnBoard(o.board), done = (story.weeks.find((w) => w.start === start)?.moments ?? []).filter((m) => m.kind === "milestone" || (m.kind === "task" && !board.has(m.key.replace(/^task:/, "")))).sort((a, b) => Number(b.kind === "milestone") - Number(a.kind === "milestone") || b.at - a.at);
  const talks = o.items.flatMap((i) => (i.decided ?? []).map((d) => ({ at: d.at, text: i.title ? `${line(i.title, 80)}: ${d.text}` : d.text })));
  const decided = [...talks, ...saidInMeetings(o.events ?? [], o.talk ?? []), ...saidInPolls(o.asked ?? [], now), ...board.values()].filter((d) => inWeek(d.at)).sort((a, b) => a.at - b.at);

  const today = dayKey(now), soon = dayKey(now + SOON_DAYS * DAY), due = (x: { title: string; due: string | null }) => `${line(x.title, 180)}, ${(x.due ?? "") < today ? "was due" : "due"} ${on(x.due ?? "")}`;
  const near = <T extends { done: boolean; due: string | null }>(all: Iterable<T>): T[] => [...all].filter((x) => !x.done && x.due !== null && x.due <= soon).sort((a, b) => (a.due ?? "").localeCompare(b.due ?? ""));
  const left = [...o.work.tasks].flatMap(([id, t]) => (t.done || board.has(id) ? [] : [t])), tasks = near(left), rest = left.length - tasks.length;
  const open = [...near(o.work.milestones.values()).map((m) => `Milestone: ${due(m)}`), ...tasks.map(due)].slice(0, LINES_MAX - 1);
  if (rest > 0) open.push(`${rest} ${tasks.length ? "more " : ""}open ${rest === 1 ? "task" : "tasks"} on the board`);
  return {
    goals: first([
      ...o.goals.reached.filter((g) => inWeek(g.reached ?? 0)).map((g) => `${g.title}: reached`),
      ...o.goals.open.map((g) => { const far = farOf(g, o.work); return [far.total ? `${g.title}: ${farWords(far).replace(/^[AND]/, (c) => c.toLowerCase())}` : g.title, ...(isLate(g, now) && g.day ? [`was due ${on(g.day)}`] : [])].join(", "); }),
    ]),
    done: first(done.map((m) => (m.kind === "milestone" ? `Milestone: ${m.title}` : m.title))),
    decided: first(decided.map((d) => d.text)),
    open: first(open),
  };
}

/** What stands in the form: the lines of a recap that is there, then what Mini offers beside them. */
export function mergeLines(kept: Lines | null, offered: Lines): Lines {
  if (!kept) return offered;
  return Object.fromEntries(PARTS.map(([p]) => [p, [...new Set([...kept[p], ...offered[p]])].slice(0, LINES_MAX * 2)])) as Lines;
}
/** The tick of a line, by its part and words. */
export const tickOf = (part: Part, text: string): string => `${part} ${text}`;
/** Beside a recap that is there, what Mini offers starts out unticked: somebody has chosen already. */
export const startOff = (kept: Lines | null, offered: Lines): ReadonlySet<string> => new Set(kept ? PARTS.flatMap(([p]) => offered[p].filter((x) => !kept[p].includes(x)).map((x) => tickOf(p, x))) : []);
export const chosen = (all: Lines, off: ReadonlySet<string>): Lines => Object.fromEntries(PARTS.map(([p]) => [p, all[p].filter((x) => !off.has(tickOf(p, x)))])) as Lines;
