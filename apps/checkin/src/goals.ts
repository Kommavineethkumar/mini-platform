// "Goals": a few things to reach in a month, a quarter or a year, each with what done looks like, who looks after it and one measure.
// Whoever checks in says in one step how a goal moved and how sure they are of it, and which of their lines were part of it. Pure:
// useGoals.ts keeps them, GoalsPage.tsx and GoalPage.tsx show them, and GoalSays.tsx is the step in the check-in form.
//
// In a project they live in its shared room "goals" (this app's own); on one's own the same entries are kept on this device
// (ownGoals.ts). A goal is everybody's to change, so its entry is written over the one its writer read. What somebody said of it is
// their own word: its id ends in who wrote it, and it counts only when the Portal recorded it from them (`by`).
//
//   g:<goal>              the goal. `gone`: deleted, kept a week for Undo with everything that was said of it.
//   m:<goal>:<of>~<who>   what one person said of it at one time. `of` is the check-in it came with, or an id of its own.
//
// A goal is where its latest word puts it. Nobody is counted or compared: the page tells how a goal moved, never who moved it most.
// Milestones (service.ts) are something else: they count the tasks and sign-offs one release still waits for.
import { authorId, entryLines, newestFirst, parseCheckin, sameWords, writtenParts } from "./checkinBody";
import { cut, type Update } from "./core";
import { dateWords, dayStart, dayString, localDay, plusDays } from "./days";
import { takenAway } from "./highlights";
import { blockersOf } from "./replies";
import type { Person } from "./round";

export const ROOM = "goals";
export const ONLY_ME = "only-me";
export const TITLE_MAX = 120, DONE_MAX = 600, UNIT_MAX = 24, NOTE_MAX = 280, TIED_MAX = 20;
/** Words are cut where the list of open blockers cuts them (replies.ts), so the two meet. */
const NAME_MAX = 80, ID_MAX = 200, LINE_MAX = 600, WORDS_MAX = 400, AMOUNT_MAX = 1e12;
/** A goal nobody has said anything of for this long is pointed out, once. */
export const QUIET_DAYS = 14;
/** How long a deleted goal can still be put back. */
const GONE_MS = 7 * 86_400_000;

export type Sure = "likely" | "maybe" | "unlikely";
/** How sure somebody is that a goal is reached in its time. The words say it, the color only helps. */
export const SURES: readonly { id: Sure; label: string; kind: "ok" | "warn" | "danger" }[] = [
  { id: "likely", label: "Likely", kind: "ok" }, { id: "maybe", label: "Not sure", kind: "warn" }, { id: "unlikely", label: "Unlikely", kind: "danger" },
];
const LIKELY = SURES[0] as (typeof SURES)[number];
export const sureOf = (s: Sure) => SURES.find(x => x.id === s) ?? LIKELY;

/** `done`: it is either done or it is not. The others go from a number to a number, up or down. */
export type Measure = { type: "number"; start: number; target: number; unit: string } | { type: "percent"; start: number; target: number } | { type: "done" };
export type Ending = "reached" | "stopped" | "carried";
export interface End { how: Ending; note: string; at: number; name: string; /** The goal it goes on as. */ to?: string }
/** The goal of the same project that it stands for, on Home or on the Dashboard, as somebody picked it (otherGoals.ts). */
export interface GoalLink { app: "home" | "dashboard"; id: string; title: string }
/** `from` and `to`: its first and last day. `born`: when it was added. `was`: the goal it carries on from. `name`: who wrote this last. */
export interface GoalValue { kind: "goal"; title: string; done: string; who: Person | null; measure: Measure; from: string; to: string; born: number; name: string; end?: End; was?: string; link?: GoalLink; gone?: number }
export interface Tied { words: string; line: string }
/** `at`: when it was said, which for one that came with a check-in is when that was posted. `value`: for `done`, 1 once it is. */
export interface SaidValue { kind: "said"; goal: string; at: number; on?: string; value: number; sure: Sure; note: string; lines: Tied[]; blockers: Tied[]; name: string }
export type GoalsValue = GoalValue | SaidValue;
export interface GoalEntry { id: string; value: GoalsValue; seq: number; by: string; at: number; pending?: true }

export const goalId = (goal: string): string => `g:${goal}`;
export const saidId = (goal: string, of: string, by: string): string => `m:${goal}:${of}~${by}`;

const text = (v: unknown, max: number, min = 1): v is string => typeof v === "string" && v.trim().length >= min && v.length <= max;
const time = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && Math.abs(v) < 8.64e15;
export const isAmount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= AMOUNT_MAX;
export const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00Z`)) && new Date(`${v}T00:00Z`).toISOString().startsWith(v);
const isGoalId = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,64}$/.test(v);
const isTied = (v: unknown): v is Tied[] => Array.isArray(v) && v.length <= TIED_MAX && v.every(t => !!t && typeof t === "object" && text(t.words, LINE_MAX) && text(t.line, LINE_MAX));
export { cut } from "./core";

function isMeasure(v: unknown): v is Measure {
  const m = v as Partial<Record<string, unknown>> | null;
  if (!m || typeof m !== "object") return false;
  if (m.type === "done") return true;
  return (m.type === "percent" || (m.type === "number" && text(m.unit, UNIT_MAX, 0))) && isAmount(m.start) && isAmount(m.target) && m.start !== m.target;
}
function isEnd(v: unknown): v is End {
  const e = v as Partial<Record<string, unknown>> | null;
  return !!e && typeof e === "object" && (e.how === "reached" || e.how === "stopped" || e.how === "carried") && text(e.note, NOTE_MAX, 0) && time(e.at) && text(e.name, NAME_MAX, 0) && (e.to === undefined || isGoalId(e.to));
}
function isLink(v: unknown): v is GoalLink {
  const l = v as Partial<GoalLink> | null;
  return !!l && typeof l === "object" && (l.app === "home" || l.app === "dashboard") && typeof l.id === "string" && /^[\w.-]{1,100}$/.test(l.id) && text(l.title, TITLE_MAX);
}
/** Why a value cannot be kept, or null. What does not fit is refused on the way out and left out on the way in. */
export function goalsProblem(id: string, value: unknown): string | null {
  const v = value as Partial<Record<string, unknown>> | null;
  if (!v || typeof v !== "object" || !text(v.name, NAME_MAX, 0)) return "not a goal";
  if (v.kind === "goal") {
    const who = v.who as Partial<Person> | null, key = id.slice(2);
    if (id !== goalId(key) || !isGoalId(key) || !text(v.title, TITLE_MAX) || !text(v.done, DONE_MAX, 0) || !time(v.born)) return "a goal needs its words";
    if (who !== null && (typeof who !== "object" || !text(who.id, ID_MAX) || !text(who.name, NAME_MAX, 0))) return "not somebody who can look after it";
    if (!isDay(v.from) || !isDay(v.to) || v.to < v.from) return "a goal needs its first and last day";
    return isMeasure(v.measure) && (v.end === undefined || isEnd(v.end)) && (v.was === undefined || isGoalId(v.was)) && (v.link === undefined || isLink(v.link)) && (v.gone === undefined || time(v.gone)) ? null : "a goal needs a measure";
  }
  if (v.kind !== "said" || !isGoalId(v.goal) || !id.startsWith(`m:${v.goal}:`) || !id.slice(id.lastIndexOf("~") + 1) || !id.includes("~")) return "not about a goal";
  return time(v.at) && isAmount(v.value) && SURES.some(s => s.id === v.sure) && text(v.note, NOTE_MAX, 0) && isTied(v.lines) && isTied(v.blockers) && (v.on === undefined || text(v.on, ID_MAX)) ? null : "it needs where the goal is and how sure you are";
}

// ------------------------------------------------------------------ what a goal is, as it stands

export interface Said { entry: string; id: string; name: string; mine: boolean; at: number; on?: string; /** The check-in is in the list, so it can be opened. */ listed: boolean; waiting: boolean; before: number; value: number; sure: Sure; note: string; lines: Tied[]; blockers: Tied[] }
export interface Goal {
  id: string; title: string; done: string; who: Person | null; mine: boolean; measure: Measure; from: string; to: string; born: number;
  end?: End; was?: string; link?: GoalLink; /** Of its entry, to write over the one that was read. */ seq: number; value: GoalValue; waiting: boolean;
  /** The oldest first. */
  said: Said[]; last: Said | null;
  /** Where it is, and how much of the way that is, 0 to 1. */
  now: number; share: number;
  /** When somebody last said something of it, or added it. */
  talked: number;
}
export interface Look { feed: readonly Update[] | null; me: string; shared: boolean; nameOf(id: string): string | undefined }

export const startOf = (m: Measure): number => m.type === "done" ? 0 : m.start;
export const shareOf = (m: Measure, v: number): number => {
  const part = m.type === "done" ? v : (v - m.start) / (m.target - m.start);
  return Math.max(0, Math.min(1, part));
};
export const reachedBy = (m: Measure, v: number): boolean => shareOf(m, v) >= 1;

export function goalsOf(entries: readonly GoalEntry[], { feed, me, shared, nameOf }: Look): Goal[] {
  const said = new Map<string, GoalEntry[]>(), listed = new Map(feed?.map(u => [u.id, u]));
  for (const e of entries) {
    const v = e.value;
    if (v.kind !== "said" || !e.id.endsWith(`~${e.by}`)) continue;
    // What came with a check-in that was taken back goes with it.
    const post = v.on ? listed.get(v.on) : undefined;
    if (post ? shared && authorId(post) !== e.by : !!v.on && !!feed && takenAway(v.at, feed, shared)) continue;
    said.set(v.goal, [...(said.get(v.goal) ?? []), e]);
  }
  const person = (p: Person): Person => ({ id: p.id, name: nameOf(p.id) || p.name || "Someone" });
  return entries.flatMap((e): Goal[] => {
    const v = e.value;
    if (v.kind !== "goal" || v.gone !== undefined) return [];
    const id = e.id.slice(2), { measure } = v;
    let before = startOf(measure);
    /** One's own check-in can be worded anew: a line it no longer has was not finished for this goal after all. */
    const kept = (s: SaidValue): Pick<SaidValue, "lines" | "blockers"> => {
      const post = !shared && s.on && s.lines.length + s.blockers.length ? listed.get(s.on) : undefined, parts = post && writtenParts(post.body);
      if (!parts) return s;
      const has = (list: Tied[], part: string[]) => { const now = tiedIn(part.join("\n")); return list.flatMap(t => now.find(n => n.words === t.words) ?? []); };
      return { lines: has(s.lines, parts.done), blockers: has(s.blockers, parts.blockers) };
    };
    const words = (said.get(id) ?? []).map(x => ({ x, v: x.value as SaidValue })).map(({ x, v: s }) => ({ x, s, at: x.pending ? s.at : Math.min(s.at, x.at) }))
      .sort((a, b) => a.at - b.at || a.x.seq - b.x.seq || a.x.id.localeCompare(b.x.id)).map(({ x, s, at }): Said => {
        const tied = kept(s), one: Said = { entry: x.id, id: x.by, name: nameOf(x.by) || s.name || "Someone", mine: x.by === me, at, ...(s.on ? { on: s.on } : {}), listed: !!s.on && listed.has(s.on), waiting: x.pending === true, before, value: s.value, sure: s.sure, note: s.note.trim(), lines: tied.lines, blockers: tied.blockers };
        before = s.value;
        return one;
      });
    const last = words.at(-1) ?? null, now = last?.value ?? startOf(measure);
    return [{ id, title: v.title, done: v.done.trim(), who: v.who && person(v.who), mine: v.who?.id === me, measure, from: v.from, to: v.to, born: v.born, ...(v.end ? { end: v.end } : {}), ...(v.was ? { was: v.was } : {}), ...(v.link ? { link: v.link } : {}),
      seq: e.seq, value: v, waiting: e.pending === true, said: words, last, now, share: shareOf(measure, now), talked: Math.max(v.born, last?.at ?? 0) }];
  }).sort((a, b) => a.to.localeCompare(b.to) || a.born - b.born || a.id.localeCompare(b.id));
}

/** Still on the way: neither finished, stopped nor carried on as another. */
export const isOpen = (g: Goal): boolean => !g.end;
/** On the way today, so a check-in can say something of it. One whose time is over stays until somebody finishes it. */
export const isUnderWay = (g: Goal, today: string): boolean => isOpen(g) && g.from <= today;
export const isOver = (g: Goal, today: string): boolean => isOpen(g) && g.to < today;
export const daysQuiet = (g: Goal, now: number): number => Math.max(0, localDay(now) - localDay(Math.max(g.talked, dayStart(g.from))));
export const isQuiet = (g: Goal, now: number): boolean => isUnderWay(g, dayString(now)) && !g.waiting && daysQuiet(g, now) >= QUIET_DAYS;

// ------------------------------------------------------------------ the words

/** "1,200 signups", "55%", "Done". */
export function amount(m: Measure, v: number): string {
  if (m.type === "done") return v >= 1 ? "Done" : "Not done yet";
  const n = v.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return m.type === "percent" ? `${n}%` : m.unit ? `${n} ${m.unit}` : n;
}
/** The same without its unit, where that has just been said. */
export const bareAmount = (m: Measure, v: number): string => m.type === "number" ? amount({ ...m, unit: "" }, v) : amount(m, v);
/** What stands after the number a goal is at: "of 14 shops", or "hours (goal: 2)" for one that goes down. */
export const aimWords = (m: Measure): string => m.type === "done" ? "" : m.target < m.start ? `${m.type === "number" && m.unit ? `${m.unit} ` : ""}(goal: ${bareAmount(m, m.target)})` : `of ${amount(m, m.target)}`;
/** "55% of 60%", "9 hours (goal: 2)", or "Not done yet". */
export const nowWords = (g: Pick<Goal, "measure" | "now">): string => g.measure.type === "done" ? amount(g.measure, g.now) : `${bareAmount(g.measure, g.now)} ${aimWords(g.measure)}`;
/** "40% to 55%", or "Still 40%". */
export const movedWords = (m: Measure, before: number, value: number): string => m.type === "done" ? amount(m, value) : before === value ? `Still ${amount(m, value)}` : `${bareAmount(m, before)} to ${amount(m, value)}`;
/** "From 40% to 60%", said of what a goal is about. */
export const measureWords = (m: Measure): string => m.type === "done" ? "Done or not done" : `From ${bareAmount(m, m.start)} to ${amount(m, m.target)}`;

const parts = (day: string): [number, number, number] => { const [y = 0, m = 1, d = 1] = day.split("-").map(Number); return [y, m, d]; };
const two = (n: number): string => String(n).padStart(2, "0");
const firstOf = (y: number, month: number): string => { const at = new Date(Date.UTC(y, month, 1)); return `${at.getUTCFullYear()}-${two(at.getUTCMonth() + 1)}-01`; };
/** The months from the first of one, `n` long, with the day before the next as the last. */
const months = (y: number, month: number, n: number): { from: string; to: string } => ({ from: firstOf(y, month), to: plusDays(firstOf(y, month + n), -1) });
/** How many whole months a period is, 0 when it is none. */
function wholeMonths({ from, to }: { from: string; to: string }): number {
  const [y, m, d] = parts(from), [ty, tm] = parts(to), n = (ty - y) * 12 + tm - m + 1;
  return d === 1 && n > 0 && months(y, m - 1, n).to === to ? n : 0;
}
const monthName = (y: number, m: number, year: boolean): string => new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", ...(year ? { year: "numeric" } : {}) });
/** "October to December", "January 2027", "2027", or "3 Dec to 14 Jan". */
export function periodWords(p: { from: string; to: string }, now: number): string {
  const n = wholeMonths(p), [y, m] = parts(p.from), [ty, tm] = parts(p.to), here = new Date(now).getFullYear();
  if (n === 12 && m === 1) return String(y);
  if (n) return n === 1 ? monthName(y, m, y !== here) : `${monthName(y, m, y !== ty)} to ${monthName(ty, tm, ty !== here || y !== ty)}`;
  return `${dateWords(dayStart(p.from), now)} to ${dateWords(dayStart(p.to), now)}`;
}
/** As long again, right after it. */
export function nextPeriod(p: { from: string; to: string }): { from: string; to: string } {
  const n = wholeMonths(p), [y, m] = parts(p.from);
  if (n) return months(y, m - 1 + n, n);
  const long = Math.round((dayStart(p.to) - dayStart(p.from)) / 86_400_000);
  return { from: plusDays(p.to, 1), to: plusDays(p.to, 1 + long) };
}
export interface PeriodChoice { from: string; to: string; label: string }
/** What can be picked for a new goal, the usual one first: this quarter, or the next one in the last week of it, when there is no time left to reach anything. */
export function periodChoices(now: number): PeriodChoice[] {
  const d = new Date(now), y = d.getFullYear(), m = d.getMonth(), q = m - m % 3;
  const quarters = [["This quarter", months(y, q, 3)], ["Next quarter", months(y, q + 3, 3)]] as const, over = dayString(now) > plusDays(quarters[0][1].to, -7);
  return ([...(over ? [...quarters].reverse() : quarters), ["This month", months(y, m, 1)], ["Next month", months(y, m + 1, 1)], ["This year", months(y, 0, 12)], ["Next year", months(y + 1, 0, 12)]] as const)
    .map(([label, p]) => ({ ...p, label: `${label}: ${periodWords(p, now)}` }));
}
const days = (n: number): string => `${n} ${n === 1 ? "day" : "days"}`;
/** "12 days left", "Last day", "Starts 1 Jan", "Time was up 3 days ago". */
export function leftWords(p: { from: string; to: string }, now: number): string {
  const today = dayString(now), left = Math.round((Date.parse(`${p.to}T00:00Z`) - Date.parse(`${today}T00:00Z`)) / 86_400_000);
  return p.from > today ? `Starts ${dateWords(dayStart(p.from), now)}` : left === 0 ? "Last day" : left > 0 ? `${days(left)} left` : `Its time was up ${left === -1 ? "yesterday" : `${days(-left)} ago`}`;
}
/** How much of its time is gone, 0 to 1. */
export function timeGone(p: { from: string; to: string }, now: number): number {
  const from = dayStart(p.from), to = dayStart(plusDays(p.to, 1));
  return Math.max(0, Math.min(1, (now - from) / (to - from)));
}
/** "3 weeks", "16 days". */
export const longWords = (n: number): string => n >= 21 ? `${Math.floor(n / 7)} weeks` : days(n);
export const talkedWords = (g: Goal, now: number): string => {
  const n = localDay(now) - localDay(g.talked), when = n <= 0 ? "today" : n === 1 ? "yesterday" : `${longWords(n)} ago`;
  return g.last ? `Last talked about ${when}` : `Added ${when}, nothing said yet`;
};
export const endWords = (e: End): string => e.how === "reached" ? "Reached" : e.how === "stopped" ? "Stopped" : "Carried on";
export const shortTitle = (s: string, max = 70): string => s.length > max ? `${cut(s, max - 1).trimEnd()}…` : s;

/** The one large line of the page. */
export function goalsHeadline(goals: readonly Goal[], now: number): string {
  const today = dayString(now), way = goals.filter(g => isUnderWay(g, today)).length, ahead = goals.filter(g => isOpen(g) && g.from > today).length, ended = goals.filter(g => g.end).length;
  const n = (k: number) => `${k} ${k === 1 ? "goal" : "goals"}`;
  return way ? `${n(way)} on the way` : ahead ? `${n(ahead)} coming up` : ended ? `${n(ended)} behind you` : "";
}

// ------------------------------------------------------------------ what is in its way

export interface InWay extends Tied { key: string; who: string; name: string; mine: boolean; helpers: string[]; at: number }
/**
 * The blockers somebody said are in this goal's way and that still are. In a project the list of open blockers says so (`open`, null
 * while it cannot be read); on one's own the latest check-in does.
 */
export function inWayOf(g: Goal, { feed, open, shared }: { feed: readonly Update[] | null; open: readonly { who: string; words: string; text: string; helpers: readonly { name: string }[] }[] | null; shared: boolean }): { still: InWay[]; sorted: number } {
  const all = new Map<string, InWay>();
  for (const s of g.said) for (const b of s.blockers) all.set(`${s.id}\n${b.words}`, { ...b, key: `${s.id}\n${b.words}`, who: s.id, name: s.name, mine: s.mine, helpers: [], at: s.at });
  const latest = shared ? undefined : newestFirst(feed ?? []).find(u => parseCheckin(u.body)), own = new Set(latest ? blockersOf(latest).map(b => b.words) : []);
  const still = [...all.values()].flatMap((b): InWay[] => {
    if (!shared) return !feed || own.has(b.words) ? [b] : [];
    if (!open) return [b];
    const o = open.find(x => x.who === b.who && x.words === b.words);
    return o ? [{ ...b, line: o.text, helpers: o.helpers.map(h => h.name) }] : [];
  });
  return { still, sorted: all.size - still.length };
}

// ------------------------------------------------------------------ the step in the check-in form

/** What is being said of a goal, not sent yet. `value` is as it was typed. Lines and blockers are kept by their words, so a line that is reworded is let go. */
export interface Saying { goal: string; value: string; sure: Sure; note: string; lines: string[]; blockers: string[] }
export const newSaying = (g: Goal): Saying => ({ goal: g.id, value: String(g.now), sure: g.last?.sure ?? "likely", note: "", lines: [], blockers: [] });
export function readSayings(v: unknown): Saying[] {
  const words = (x: unknown): string[] => Array.isArray(x) ? x.filter((w): w is string => text(w, LINE_MAX)).slice(0, TIED_MAX) : [];
  return Array.isArray(v) ? v.flatMap((s): Saying[] => s && typeof s === "object" && isGoalId(s.goal) && typeof s.value === "string" && SURES.some(x => x.id === s.sure) && text(s.note, NOTE_MAX, 0)
    ? [{ goal: s.goal, value: s.value, sure: s.sure, note: s.note, lines: words(s.lines), blockers: words(s.blockers) }] : []) : [];
}
/** The number typed, or null when it is none. "1 200,5" is not guessed at. */
export const typedAmount = (typed: string): number | null => { const n = typed.trim() ? Number(typed) : Number.NaN; return isAmount(n) ? Math.round(n * 100) / 100 : null; };
/** The things a box lists, as a goal keeps them. */
export const tiedIn = (written: string): Tied[] => {
  const out: Tied[] = [];
  for (const line of entryLines(written)) { const l = cut(line, LINE_MAX), words = cut(sameWords(l), WORDS_MAX); if (words && !out.some(t => t.words === words)) out.push({ words, line: l }); }
  return out.slice(0, 60);
};
/** What is kept of it. `on`: the check-in it goes with. */
export function saidValue(s: Saying, g: Goal, from: { done: Tied[]; blockers: Tied[] }, at: number, name: string, on?: string): SaidValue | null {
  const value = typedAmount(s.value);
  if (value === null) return null;
  const pick = (all: Tied[], words: string[]) => all.filter(t => words.includes(t.words)).slice(0, TIED_MAX);
  return { kind: "said", goal: g.id, at, ...(on ? { on } : {}), value: g.measure.type === "done" ? (value >= 1 ? 1 : 0) : value, sure: s.sure, note: cut(s.note.trim(), NOTE_MAX), lines: pick(from.done, s.lines), blockers: pick(from.blockers, s.blockers), name };
}

// ------------------------------------------------------------------ writing a goal down

export interface GoalForm { title: string; done: string; who: string; type: Measure["type"]; start: string; target: string; unit: string; from: string; to: string; /** The goal elsewhere it stands for. */ link: GoalLink | null }
export function formOf(g: Goal | null, now: number, me: string): GoalForm {
  const first = periodChoices(now)[0] as PeriodChoice, m = g?.measure;
  return { title: g?.title ?? "", done: g?.done ?? "", who: g ? g.who?.id ?? "" : me, type: m?.type ?? "number", start: m && m.type !== "done" ? String(m.start) : "0", target: m && m.type !== "done" ? String(m.target) : "", unit: m?.type === "number" ? m.unit : "", from: g?.from ?? first.from, to: g?.to ?? first.to, link: g?.link ?? null };
}
/** What is changed as one: half of one person's number and half of another's is nobody's. */
const PARTS: readonly (readonly (keyof GoalForm)[])[] = [["title"], ["done"], ["who"], ["type", "start", "target", "unit"], ["from", "to"], ["link"]];
/**
 * My change of a goal (`mine`, begun from `was`) and somebody else's of the meantime (`theirs`) as one: what I left as it was is
 * theirs. `clash`: we both changed one thing, and mine stands in the form.
 */
export function goalTogether(mine: GoalForm, was: GoalForm, theirs: GoalForm): { form: GoalForm; clash: boolean } {
  const says = (f: GoalForm, part: readonly (keyof GoalForm)[]) => JSON.stringify(part.map(k => f[k]));
  let form = mine, clash = false;
  for (const part of PARTS) {
    const [my, before, their] = [mine, was, theirs].map(f => says(f, part));
    if (my === before) form = { ...form, ...Object.fromEntries(part.map(k => [k, theirs[k]])) };
    else if (their !== before && their !== my) clash = true;
  }
  return { form, clash };
}
/** What still has to be filled in, by its field. */
export function formProblems(f: GoalForm): Partial<Record<"title" | "start" | "target" | "to", string>> {
  const start = typedAmount(f.start), target = typedAmount(f.target), numbers = f.type !== "done";
  return {
    ...(!f.title.trim() ? { title: "Say in a few words what you want to reach." } : f.title.trim().length > TITLE_MAX ? { title: `Shorten it by ${f.title.trim().length - TITLE_MAX}.` } : {}),
    ...(numbers && start === null ? { start: "Where is it now? A number." } : {}),
    ...(numbers && target === null ? { target: "What do you want to reach? A number." } : numbers && start === target ? { target: "This is where it is already." } : {}),
    ...(!isDay(f.from) || !isDay(f.to) ? { to: "Pick a first and a last day." } : f.to < f.from ? { to: "The last day is before the first." } : {}),
  };
}
export function formValue(f: GoalForm, was: Goal | null, people: readonly Person[], name: string, now: number): GoalValue {
  const start = typedAmount(f.start) ?? 0, target = typedAmount(f.target) ?? 0;
  const measure: Measure = f.type === "done" ? { type: "done" } : f.type === "percent" ? { type: "percent", start, target } : { type: "number", start, target, unit: cut(f.unit.trim(), UNIT_MAX) };
  const who = people.find(p => p.id === f.who) ?? (was?.who?.id === f.who ? was.who : null);
  const { link: _, ...kept } = was?.value ?? { kind: "goal", born: now } as GoalValue;
  return { ...kept, ...(f.link ? { link: f.link } : {}), title: f.title.trim(), done: cut(f.done.trim(), DONE_MAX), who: who && { id: who.id, name: cut(who.name, NAME_MAX) }, measure, from: f.from, to: f.to, name };
}
/** The goal as it goes on in the next period, from where it is now. One that is past its number starts there again. */
export function carriedOn(g: Goal, name: string, now: number): GoalValue {
  const m = g.measure, { end: _, ...rest } = g.value;
  return { ...rest, ...nextPeriod(g), measure: m.type === "done" || g.now === m.target ? m : { ...m, start: g.now }, born: now, was: g.id, name };
}

// ------------------------------------------------------------------ in "Sum up this week"

/** Each goal somebody talked about or finished in these days, a line each, with the words said of it under that. */
export function goalLines(goals: readonly Goal[], from: number, to: number, shared: boolean): { text: string; more: string[] }[] {
  return goals.flatMap(g => {
    const said = g.said.filter(s => s.at >= from && s.at < to), first = said[0], last = said.at(-1), ended = g.end && g.end.at >= from && g.end.at < to ? g.end : undefined;
    if (!last && !ended) return [];
    const by = [...new Set(said.map(s => s.name))].join(", ");
    const moved = first && last ? `${movedWords(g.measure, first.before, last.value)}${g.measure.type === "done" ? "" : ` (goal: ${amount(g.measure, g.measure.target)})`}. ${sureOf(last.sure).label}${shared ? ` (${by})` : ""}` : "";
    return [{ text: `${g.title}: ${[ended ? `${endWords(ended)}${ended.note ? `, “${ended.note}”` : ""}` : "", moved].filter(Boolean).join(". ")}`, more: said.flatMap(s => s.note ? [shared ? `${s.name}: ${s.note}` : s.note] : []) }];
  });
}

// ------------------------------------------------------------------ pointed out once, and kept tidy

/** Which quiet goals this person was shown already: the goal, and when it had last been talked about then. */
export type Shown = Record<string, number>;
export const readShown = (v: unknown): Shown => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([k, t]) => isGoalId(k) && time(t))) as Shown : {};
/** Quiet goals to point out, the one that is mine and has been quiet the longest first. Talked about again, and quiet again, is a new time. */
export const quietNews = (goals: readonly Goal[], shown: Shown, now: number): Goal[] => goals.filter(g => isQuiet(g, now) && (shown[g.id] ?? -1) < g.talked).sort((a, b) => Number(b.mine) - Number(a.mine) || a.talked - b.talked);

/** Entries nobody can reach any more: a goal deleted over a week ago, and what was said of it or of one that is not there. */
export function outdated(entries: readonly GoalEntry[], now: number): string[] {
  const goals = new Map(entries.flatMap(e => e.value.kind === "goal" ? [[e.id.slice(2), e.value] as const] : []));
  const old = (v: GoalValue | undefined, at: number) => v ? v.gone !== undefined && now - v.gone > GONE_MS : now - at > GONE_MS;
  return entries.filter(e => !e.pending && (e.value.kind === "goal" ? old(e.value, e.at) : old(goals.get(e.value.goal), e.at))).map(e => e.id);
}
