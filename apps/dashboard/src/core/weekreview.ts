// Your week in review (Labs, `labsWeekreview`). Pure: from when to when the card shows, what was done, decided and worked on in the
// week that ends, what is still open, the one sentence on top, and the text of the note. weekReviewState.ts reads the apps and makes
// the note, WeekReviewCard.tsx draws it.
//
// Rules:
//   - It shows from noon of the last day the person works in a week (their own hours in Schedule, else the weekend where they are)
//     until noon of the first day of the next week, and holds that week alone.
//   - Only the person's own: on a team's board the tasks given to them, the meetings they were on, their own next steps.
//   - Nothing is made up. A line is a title, a count or a date an app gave. Board keeps no finish time, so a task counts when it
//     is in the last column and last changed in the week, and the card says so.
//   - The note holds what is on the card: the ticked lines in sight, and how many more a folded group has.
import type { WorkingDays } from "@mini/kit";
import { dayOf } from "./days";
import { tickedOf } from "./finished";
import { BOARD_APP, boardOf, daysOff, noon } from "./settle";
import type { OpenTarget } from "./types";
import { SCHEDULE_APP, daysOf, hours, listWords, missingWords, onDay, plural, shortDate, usable, workOn } from "./weekahead";
import { TASKS_ASKED, problemOf, type WrapSource } from "./wrapup";

export const REVIEW_KEY = "weekreview.v1";
export const NOTES_APP = "dev.mini.notes", FOCUS_APP = "dev.mini.focus", CAPITAL_APP = "dev.mini.capital";
/** Lines of a group before "4 more". */
export const LINES = 5;
const HOUR_MINUTES = 60;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 200): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max).replace(/[\ud800-\udbff]$/, "") : "");
const same = (t: string): string => t.normalize("NFC").toLocaleLowerCase();
/** A short mark of some words, so that what is kept of a line that was left out does not hold the words. */
const markOf = (t: string): string => { let h = 5381; for (const c of same(t)) h = (Math.imul(h, 33) ^ (c.codePointAt(0) ?? 0)) >>> 0; return h.toString(36); };
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

// ---------------------------------------------------------------- which week

/** `first` to `last`: the seven days of the week. `until`: the last of them that is worked. */
export interface ReviewWeek { first: string; last: string; until: string }
const NOON = 12;
const weekdayOf = (day: string): number => noon(day).getDay() || 7;
/** The first day of the week `day` is in: the one after the days off where the person is. */
function weekStart(day: string, off: readonly number[]): string {
  const first = [1, 2, 3, 4, 5, 6, 7].find((d) => !off.includes(d) && off.includes(d === 1 ? 7 : d - 1)) ?? 1;
  return onDay(day, -((weekdayOf(day) - first + 7) % 7));
}
/** The week whose review it is or would be next: until noon of its first day, a week still belongs to the one before. */
export function weekInHand(now: number, off: readonly number[] = daysOff()): { first: string; last: string } {
  const today = dayOf(now), start = weekStart(today, off), first = today === start && new Date(now).getHours() < NOON ? onDay(start, -7) : start;
  return { first, last: onDay(first, 6) };
}
/** The week to look back on, or null while it is still going on. */
export function reviewWeek(now: number, working: WorkingDays, off: readonly number[] = daysOff()): ReviewWeek | null {
  const { first, last } = weekInHand(now, off), days = daysOf(first, last);
  const until = days.filter((d) => workOn(d, working, off).length > 0).at(-1) ?? days.filter((d) => !off.includes(weekdayOf(d))).at(-1) ?? last;
  const from = noon(until);
  return now >= from.getTime() ? { first, last, until } : null;
}

// ---------------------------------------------------------------- what is kept

/** For one week, on this device: that it was hidden, the note that was made, and the lines left out (their ids). */
export interface Kept { week: string; hidden: boolean; note: string; off: string[] }
const OFF_MOST = 300;
export function keptFor(v: unknown, week: string): Kept {
  if (!isObj(v) || v.week !== week) return { week, hidden: false, note: "", off: [] };
  return { week, hidden: v.hidden === true, note: text(v.note), off: (Array.isArray(v.off) ? v.off : []).filter((x): x is string => typeof x === "string" && x.length <= 400).slice(0, OFF_MOST) };
}

// ---------------------------------------------------------------- the decisions in a note

/** The words "Write a follow-up" and "Add to Board" in Notes go by (apps/notes/src/followup/model.ts), in short. */
const DECIDED_HEAD = /^(?:(?:key|main|our|the) )?(?:decisions?|agreements?)(?: (?:made|taken|reached))?$|^(?:what (?:we|was|we have|we've) )?(?:decided|agreed)(?: on)?$/;
const DECIDED_LEAD = /^(?:\*\*|__|\*|_)?(?:decisions?|decided|agreed|agreement|we decided|we agreed)(?:\*\*|__|\*|_)?\s*:\s*(?:\*\*|__|\*|_)?\s*/i;
/** What to look for in Notes: every heading or line above that says "decision" or "decided" has it. */
export const DECIDED_QUERY = "deci";
const plain = (s: string): string => text(s
  .replace(/!?\[\[([^[\]|]+)\|([^[\]]+)\]\]/g, "$2").replace(/!?\[\[([^[\]]+)\]\]/g, "$1").replace(/!?\[([^[\]]*)\]\([^()\s]*(?:\s+"[^"]*")?\)/g, "$1")
  .replace(/(\*\*|__|~~|==|`)(\S(?:.*?\S)?)\1/g, "$2").replace(/(^|[^\w*])\*(\S(?:[^*]*\S)?)\*(?![\w*])/g, "$1$2"));

/** The lines a note says were decided: those under a heading like Decisions, and those that begin with "Decided:". A line under another is part of it. */
export function decisionsIn(markdown: string): string[] {
  const out: string[] = [];
  let level = 0, fence = false, indent = -1, first = true;
  for (const line of markdown.split("\n", 2000)) {
    if (/^\s*(?:```|~~~)/.test(line)) { fence = !fence; continue; }
    const words = line.trim();
    if (fence || !words) continue;
    if (first) { first = false; continue; }
    const heading = /^(#{1,6})\s+(.*)$/.exec(words), label = /^(?:\*\*|__)?([^*_:]{1,40}?)(?::(?:\*\*|__)?|(?:\*\*|__):?)$/.exec(words);
    if (heading || (label && !/^[-*+]\s/.test(words))) {
      const size = heading ? (heading[1] ?? "").length : 7, says = plain((heading?.[2] ?? label?.[1] ?? "").toLowerCase().replace(/’/g, "'")).replace(/[\s:.]+$/, "");
      if (DECIDED_HEAD.test(says)) { level = size; indent = -1; continue; }
      if (heading && (!level || size <= level)) level = 0;
      if (!heading && level === 7) level = 0;
      if (heading) continue;
    }
    if (/^[|]|^<!--/.test(words) || /^(?:[-*_]\s*){3,}$/.test(words)) continue;
    const item = /^(\s*)(?:[-*+]|\d{1,9}[.)])\s+(\[[ xX]\]\s+)?(.*)$/.exec(line), body = (item?.[3] ?? words).replace(/^(?:>\s*)+/, "");
    const lead = DECIDED_LEAD.exec(body);
    if (!level && !lead) continue;
    // An open box is something to do, a question is not decided yet.
    if (/^\[ \]/.test(item?.[2] ?? "") || /\?$/.test(body.trim())) continue;
    const deep = (item?.[1] ?? "").replace(/\t/g, "    ").length;
    if (item && indent >= 0 && deep > indent && !lead) continue;
    indent = item ? deep : -1;
    const said = plain(lead ? body.slice(lead[0].length) : body);
    if (said && !out.some((x) => same(x) === same(said))) out.push(said);
  }
  return out;
}

// ---------------------------------------------------------------- the card

export type GroupId = "done" | "decided" | "time" | "open";
export interface ReviewLine {
  /** The same as long as the thing is the same: a line left out stays left out. */
  id: string;
  text: string;
  /** Where it is from, by when, how long: said after the words, in the note as well. */
  note: string;
  open: OpenTarget;
  /** For the sentence. */
  kind: "task" | "todo" | "meeting" | "note" | "time" | "open";
  focus?: number; logged?: number;
}
export interface ReviewGroup { id: GroupId; title: string; lines: ReviewLine[] }
export interface ReviewInput { board: WrapSource; notes: WrapSource; /** `notes.todos.ticked.v1`, or null. */ ticked?: unknown; focus: WrapSource; capital: WrapSource; meetings: WrapSource }
export interface Review {
  title: string;
  /** "Dec 21 to Dec 25". */
  when: string;
  groups: ReviewGroup[];
  /** How a task is counted, in one line; empty when none is. */
  basis: string;
  /** What could not be read, one sentence each. */
  missing: string[];
  /** None of the apps it reads is here. */
  bare: boolean;
}
const TITLES: Record<GroupId, string> = { done: "Done", decided: "Decided", time: "Time", open: "Still open for next week" };

/** The note's first line, which is its title. */
export const reviewTitle = (week: ReviewWeek): string => `Week of ${shortDate(week.first)}`;
const lengthOf = (minutes: number): string => (minutes < 5 ? "under 5 min" : hours(minutes));

interface Spent { key: string; text: string; task: string; focus: number; logged: number; at: number }
/** Focus blocks of the week by what they were for, and the hours of Capital under the same name. Neither app keeps a project. */
function timeOf(focus: unknown, capital: unknown, inside: (at: number) => boolean, week: ReviewWeek): Spent[] {
  const by = new Map<string, Spent>(), counted = new Set<string>();
  const add = (name: string, task: string, focused: number, logged: number, at: number) => {
    const key = [...by.values()].find((s) => (task && s.task === task) || (same(s.text) === same(name) && (!task || !s.task)))?.key ?? (task || same(name));
    const had = by.get(key) ?? { key, text: name, task, focus: 0, logged: 0, at };
    by.set(key, { ...had, task: had.task || task, focus: had.focus + focused, logged: had.logged + logged });
  };
  for (const d of isObj(focus) && Array.isArray(focus.digests) ? focus.digests.slice(0, 200).filter(isObj) : []) {
    const at = typeof d.completedAt === "string" ? Date.parse(d.completedAt) : Number.NaN, minutes = d.focusedMin;
    if (!Number.isFinite(at) || !inside(at) || typeof minutes !== "number" || !Number.isFinite(minutes) || minutes < 1) continue;
    const hour = text(d.linkedHourId);
    if (hour) counted.add(hour);
    add(text(d.title) || "Focus with no name", text(d.linkedTaskId), Math.min(minutes, 1440), 0, at);
  }
  for (const h of isObj(capital) && Array.isArray(capital.hours) ? capital.hours.filter(isObj) : []) {
    // An hour that was a focus block as well is one hour, told as focus.
    if (h.status !== "completed" || !isDay(h.date) || h.date < week.first || h.date > week.last || counted.has(text(h.id))) continue;
    add(text(h.actualActivity) || text(h.intention) || "An hour with no name", "", 0, HOUR_MINUTES, noon(h.date).getTime());
  }
  return [...by.values()].sort((a, b) => b.focus + b.logged - a.focus - a.logged || a.text.localeCompare(b.text));
}

export function buildReview(input: ReviewInput, week: ReviewWeek): Review {
  const from = noon(week.first).setHours(0, 0, 0, 0), end = noon(onDay(week.last, 1)).setHours(0, 0, 0, 0), inside = (at: number) => at >= from && at < end;
  const missing: string[] = [], silent = (s: WrapSource, name: string, bad: boolean, why = "") => { const said = missingWords(s, name, bad, why); if (said && !missing.includes(said)) missing.push(said); };
  const task = (id: string): OpenTarget => ({ app: BOARD_APP, view: "main", params: { task: id } });

  // ---- what was finished
  const board = usable(input.board) ? boardOf(input.board.out) : null, mine = (board?.tasks ?? []).filter((t) => !t.bot);
  silent(input.board, "Board", board === null);
  if (board && board.held >= TASKS_ASKED) missing.push("There are more tasks than could be read, so some may be missing.");
  const done: ReviewLine[] = mine.filter((t) => t.done && inside(t.changed)).sort((a, b) => b.changed - a.changed).map((t) => ({ id: `task:${t.id}`, text: t.title, note: "", open: task(t.id), kind: "task" }));
  const tasks = done.length, known = new Set(done.map((l) => same(l.text)));
  if (usable(input.notes)) (tickedOf(input.ticked) ?? []).forEach((t) => {
    if (known.has(same(t.text))) return;
    known.add(same(t.text));
    done.push({ id: `todo:${t.id}:${markOf(t.text)}`, text: plain(t.text), note: t.note ? `to-do in ${t.note}` : "to-do", open: { app: NOTES_APP, view: "main", params: { noteId: t.id } }, kind: "todo" });
  });

  // ---- what was decided: in the team's meetings, then in the person's own notes
  const decided: ReviewLine[] = [], told = new Set<string>(), steps: ReviewLine[] = [];
  const problem = problemOf(input.meetings.out), held = usable(input.meetings) && !problem && isObj(input.meetings.out) && Array.isArray(input.meetings.out.meetings) ? input.meetings.out.meetings.filter(isObj) : null;
  silent(input.meetings, "Schedule", held === null, problem);
  for (const m of held ?? []) {
    const title = text(m.title, 120), day = isDay(m.day) ? m.day : "", open: OpenTarget = { app: SCHEDULE_APP, view: "main", params: { eventId: text(m.event), ...(day ? { day } : {}) } };
    for (const d of (Array.isArray(m.decided) ? m.decided : []).filter(isObj)) {
      const words = text(d.text), about = text(d.about);
      if (!words || told.has(same(words))) continue;
      told.add(same(words));
      decided.push({ id: `said:${text(d.id, 300)}`, text: about ? `${about}: ${words}` : words, note: title, open, kind: "meeting" });
    }
    for (const s of (Array.isArray(m.steps) ? m.steps : []).filter(isObj)) {
      const words = text(s.text), on = mine.find((t) => t.id === s.task);
      // Made a task: the Board says whether it is done, and one it lists as due is not told twice.
      if (!words || on?.done || (on?.due && on.due <= week.last)) continue;
      const due = on ? on.due : isDay(s.due) ? s.due : "";
      steps.push({ id: `step:${text(s.id, 300)}`, text: words, note: [title && `next step from ${title}`, due && `due ${shortDate(due)}`].filter(Boolean).join(", "), open: on ? task(on.id) : open, kind: "open" });
    }
  }
  const found = usable(input.notes) && isObj(input.notes.out) && Array.isArray(input.notes.out.notes) ? input.notes.out.notes.filter(isObj) : null;
  silent(input.notes, "Notes", found === null);
  // Notes' own meeting notes end their title with the day, in the order that was used where the person was when it was written.
  const says = daysOf(week.first, week.last).flatMap((d) => [undefined, "en-GB", "en-US"].map((l) => `, ${noon(d).toLocaleDateString(l, { day: "numeric", month: "long", year: "numeric" })}`));
  for (const n of [...(found ?? [])].sort((a, b) => Number(a.createdAt) - Number(b.createdAt))) {
    const body = typeof n.text === "string" ? n.text : "", title = text(n.title, 120), dated = says.find((d) => title.endsWith(d));
    // A review holds what was decided too: it is no source for itself.
    if (!text(n.id) || !(dated || inside(Number(n.createdAt))) || title.startsWith("Week of ")) continue;
    decisionsIn(body).forEach((words) => {
      if (told.has(same(words))) return;
      told.add(same(words));
      decided.push({ id: `note:${text(n.id)}:${markOf(words)}`, text: words, note: dated ? title.slice(0, -dated.length) : title, open: { app: NOTES_APP, view: "main", params: { noteId: text(n.id) } }, kind: dated ? "meeting" : "note" });
    });
  }

  // ---- time
  silent(input.focus, "Focus", !isObj(input.focus.out) || !Array.isArray(input.focus.out.digests));
  silent(input.capital, "Capital", !isObj(input.capital.out) || !Array.isArray(input.capital.out.hours));
  const time = timeOf(usable(input.focus) ? input.focus.out : null, usable(input.capital) ? input.capital.out : null, inside, week).map((s): ReviewLine => ({
    id: `time:${markOf(s.key)}`, text: s.text, note: [s.focus ? `${lengthOf(s.focus)} of focus` : "", s.logged ? `${hours(s.logged)} in Capital` : ""].filter(Boolean).join(", "),
    open: s.task && mine.some((t) => t.id === s.task) ? task(s.task) : { app: s.focus ? FOCUS_APP : CAPITAL_APP, view: "main" }, kind: "time", focus: s.focus, logged: s.logged,
  }));

  // ---- what goes along: what was due by the end of the week, the latest first, then their own next steps
  const carried = mine.filter((t) => !t.done && t.due && t.due <= week.last).sort((a, b) => b.due.localeCompare(a.due)).map((t): ReviewLine => ({ id: `open:${t.id}`, text: t.title, note: `due ${shortDate(t.due)}`, open: task(t.id), kind: "open" }));

  const all: Record<GroupId, ReviewLine[]> = { done, decided, time, open: [...carried, ...steps] };
  return {
    title: reviewTitle(week), when: week.first === week.until ? shortDate(week.first) : `${shortDate(week.first)} to ${shortDate(week.until)}`,
    groups: (["done", "decided", "time", "open"] as const).filter((id) => all[id].length > 0).map((id) => ({ id, title: TITLES[id], lines: all[id] })),
    basis: tasks ? `A task counts when it is in ${board?.doneName ?? "Done"} and was last changed this week.` : "",
    missing, bare: ![input.board, input.notes, input.focus, input.capital, input.meetings].some((s) => s.installed),
  };
}

// ---------------------------------------------------------------- the words

/** "finished 9 tasks, decided 3 things in meetings and focused for 6 hr", from the lines that are not left out; empty when none of it is there. */
export function weekWords(r: Pick<Review, "groups">, off: ReadonlySet<string>): string {
  const lines = r.groups.flatMap((g) => g.lines).filter((l) => !off.has(l.id)), of = (k: ReviewLine["kind"]) => lines.filter((l) => l.kind === k).length;
  const sum = (k: "focus" | "logged") => lines.reduce((n, l) => n + (l[k] ?? 0), 0);
  const tasks = of("task"), todos = of("todo"), met = of("meeting"), at = new Set(lines.filter((l) => l.kind === "meeting").map((l) => l.note)).size, noted = of("note"), focus = sum("focus"), logged = sum("logged");
  const finished = [...(tasks ? [plural(tasks, "task")] : []), ...(todos ? [plural(todos, "to-do")] : [])];
  return listWords([
    ...(finished.length ? [`finished ${finished.join(" and ")}`] : []),
    ...(met + noted ? [`decided ${plural(met + noted, "thing")}${noted ? "" : ` in ${at === 1 ? "a meeting" : "meetings"}`}`] : []),
    ...(focus >= 5 ? [`focused for ${hours(focus)}`] : []),
    ...(logged ? [`logged ${hours(logged)} in Capital`] : []),
  ]);
}

/** The lines of a group in sight, and how many are folded away. */
export const inSight = (g: ReviewGroup, whole: boolean): { lines: ReviewLine[]; more: number } => ({ lines: whole ? g.lines : g.lines.slice(0, LINES), more: whole ? 0 : Math.max(0, g.lines.length - LINES) });

/** People's words as one line of a list: they never become a ticked box, or a picture that is fetched when the note is opened. */
const safe = (s: string): string => s.replace(/^\[([ xX])\](?=\s)/, "($1)").replace(/\](?=\()/g, "] ");

/** What stands on the card, as text. `markdown`: with headings, for the note; else as it is pasted into a message. */
export function reviewText(r: Review, o: { off: ReadonlySet<string>; whole: ReadonlySet<GroupId>; markdown: boolean }): string {
  const words = weekWords(r, o.off);
  const parts = r.groups.flatMap((g) => {
    const { lines, more } = inSight(g, o.whole.has(g.id)), kept = lines.filter((l) => !o.off.has(l.id));
    if (!kept.length) return [];
    const rows = [...kept.map((l) => `- ${safe(l.text)}${l.note ? ` (${safe(l.note)})` : ""}`), ...(more ? [`- and ${more} more`] : [])];
    return [`${o.markdown ? `## ${g.title}\n` : g.title}\n${rows.join("\n")}`];
  });
  return [r.title, ...(words ? [`${words.charAt(0).toUpperCase()}${words.slice(1)}.`] : []), ...parts].join("\n\n") + (o.markdown ? "\n" : "");
}
