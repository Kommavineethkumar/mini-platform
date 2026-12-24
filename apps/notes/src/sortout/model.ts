// "Sort this out…" (labs): what a note from a meeting holds, line by line, and what each line would become: a task on Board, an event
// on Schedule, or nothing, because it is there to be read (a decision, a question). Pure, and by rules that can be read here; no
// model. To-dos are read as "Add to-dos to Board" reads them (board/model.ts), decisions and questions as "Write a follow-up" does
// (followup/model.ts), days and times as Mini reads a line typed anywhere (`whenIn`, @mini/sdk/write-down).
//
// Every row is a proposal the person can change, so an unsure line stays in the note and says why.
import { whenIn } from "@mini/sdk/write-down";
import { TASK_LINE, scanLines } from "../core";
import { readLine, rowsOf, surelySent, type BoardNow, type BoardTask, type Read, type Sent } from "../board/model";
import { personOf, plainLine, readFollowUp } from "../followup/model";
import { addDays, dayOf, daysBetween, dueOf, plainWords } from "../todos/model";

export type Kind = "task" | "event" | "stay";
export interface SortRow {
  /** 0-based line of the note. */
  line: number;
  /** The words after the bullet or box, as written: what Board's record of this note knows the line by. */
  words: string;
  /** What the line is, in a word or two. */
  as: "To-do" | "Decision" | "Open question" | "Date" | "Line";
  is: Kind;
  title: string;
  who: string | null; due: string | null; read: Read;
  /** An event's day, `HH:MM` ("" until it is chosen) and length. */
  date: string; time: string; minutes: number;
  /** Said under the row while it is as proposed. */
  hint: string | null;
  /** On Board or Schedule already: shown, never made again. */
  there: { app: "board"; id: string; column: string } | { app: "schedule"; day: string } | null;
  sent: Sent | null;
}
export interface Sorted { rows: SortRow[]; /** Rows past the first {@link ROWS_MAX}. */ more: number }
/** A time this note has on Schedule already, as `schedule.about.list.v1` says it. */
export interface Planned { id: string; /** Local, `YYYY-MM-DDTHH:MM`. */ start: string }

export const ROWS_MAX = 40;
export const LENGTH = 60;
const TITLE_MAX = 120;
/** A note this old is read as if written today: "Friday" in it is no longer the Friday it meant, but the day is on the row to see. */
const FRESH_DAYS = 14;

const BULLET = /^\s*(?:[-*+•]|\d{1,3}[.)])\s+(.*)$/;
const HEADING = /^#{1,6}\s+(.*)$/;
const LABEL = /^(?:\*\*|__)?([^*_:]{2,40}?)(?:(?:\*\*|__)\s*:?|:(?:\*\*|__)?)$/;
/** Headings whose lines are things to do. */
const DO_HEAD = /^(?:(?:next|our|the|key|open) )?(?:actions?(?: (?:items?|points?))?|next steps?|to-?dos?|tasks?|follow-?ups?|who does what)$/i;
/** "Action:", "TODO:": the words that say a line is something to do. */
const DO_LEAD = /^(?:\*\*|__)?(?:action(?: item)?|to-?do|task|next step|follow-?up)(?:\*\*|__)?\s*:(?:\*\*|__)?\s+/i;
const LATEST = /\b(?:by|before|due|until|till|no later than|deadline)\b/i;

// ---------------------------------------------------------------- times

const CLOCK = "(?:\\d{1,2}(?:[:.]\\d{2})?\\s*[ap]\\.?m\\.?|\\d{1,2}:\\d{2}|noon)";
/** "10:00-11:30", "3 to 4pm": the first may leave its half of the day to the second. */
const RANGE = new RegExp(`(?:\\bfrom\\s+)?(\\d{1,2}(?:[:.]\\d{2})?)\\s*([ap]\\.?m\\.?)?\\s*(?:-|–|—|to|until|till)\\s*(\\d{1,2}(?:[:.]\\d{2})?)\\s*([ap]\\.?m\\.?)?(?![\\d:])`, "i");
const FOR = /\bfor\s+(?:(\d{1,3})\s*(?:min(?:ute)?s?)|(an|one|\d(?:\.5)?)\s*(?:h(?:ou)?rs?))\b/i;
const DAY = "(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|today|tonight|tomorrow)";
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DATE = `(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}(?:st|nd|rd|th)?(?: of)? ${MONTH}(?:,? \\d{4})?|${MONTH} \\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4})?)`;
const WHEN_WORDS = new RegExp(`(?:\\b(?:on|at|by|due|before|from|this|next)\\s+)*(?:\\b${DAY}\\b(?:\\s+(?:morning|afternoon|evening))?|\\b${DATE}|\\b${CLOCK}(?![\\w])|\\bat\\s+\\d{1,2}\\b(?![\\d:.%]))`, "gi");

const minutesOf = (clock: string, half: string | undefined): number | null => {
  const [h = 0, m = 0] = clock.split(/[:.]/).map(Number), p = half?.toLowerCase().startsWith("p");
  if (h > 23 || m > 59 || (half && (h < 1 || h > 12))) return null;
  return (half ? (h % 12) + (p ? 12 : 0) : h) * 60 + m;
};
const stamp = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

interface Clock { time: string; minutes: number; /** The words that said it. */ words: string }
/** A time with an end, or a length: the start comes from here only when the range says it better than one time does. */
function spanOf(text: string): Clock | null {
  const r = RANGE.exec(text);
  if (!r?.[1] || !r[3] || (!r[2] && !r[4] && !(r[1].includes(":") && r[3].includes(":")))) return null;
  const end = minutesOf(r[3], r[4]);
  if (end === null) return null;
  // "10-11am" is in the morning and "11-1pm" begins before noon: the nearest start before the end.
  const starts = (r[2] ? [r[2]] : r[4] ? [r[4], /^p/i.test(r[4]) ? "am" : "pm"] : [undefined]).map((h) => minutesOf(r[1] ?? "", h)).filter((s): s is number => s !== null && s < end);
  const start = starts.length ? Math.max(...starts) : null;
  return start === null ? null : { time: stamp(start), minutes: end - start, words: r[0] };
}
const lengthOf = (text: string): number | null => { const m = FOR.exec(text); if (!m) return null; const n = m[1] ? Number(m[1]) : (/^(?:an|one)$/i.test(m[2] ?? "") ? 1 : Number(m[2])) * 60; return n >= 5 && n <= 1440 ? n : null; };

/** A line without its day and time, or all of it when little else is left. */
export function withoutWhen(text: string, extra = ""): string {
  let s = extra ? text.replace(extra, " ") : text;
  s = s.replace(FOR, " ").replace(WHEN_WORDS, " ").replace(/\(\s*[,;–—-]*\s*\)/g, " ").replace(/\s+([,.;:!?])/g, "$1").replace(/([,;:–—-])(?:\s*[,;:–—-])+/g, "$1").replace(/\s+/g, " ").trim();
  s = s.replace(/^[\s,;:.–—-]+|[\s,;:–—-]+$/g, "").replace(/\s+(?:on|at|from|by|due|until)$/i, "").trim();
  return /\p{L}{2}/u.test(s) ? s.replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase()) : text;
}

const cut = (s: string): string => (s.length > TITLE_MAX ? `${s.slice(0, TITLE_MAX - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…` : s);

// ---------------------------------------------------------------- the note

export interface SortContext {
  /** Now, and when the note was first written: "tomorrow" is the day after that one. */
  now: number; written: number;
  me: string | null; board: BoardNow | null; sent: readonly Sent[];
  /** This note's times on Schedule; null without Schedule here. */
  planned: readonly Planned[] | null;
}

export function sortOut(markdown: string, c: SortContext): Sorted {
  const today = dayOf(new Date(c.now)), from = daysBetween(dayOf(new Date(c.written)), today) <= FRESH_DAYS ? Math.min(c.written, c.now) : c.now;
  const people = c.board?.people ?? [], personal = c.board?.personal ?? true;
  const boxes = new Map(c.board ? rowsOf(markdown, c.board, c.sent, { me: c.me, today }).rows.map((r) => [r.line, r]) : []);
  const byId = new Map(c.board?.tasks.map((t) => [t.id, t]) ?? []);
  const follow = readFollowUp(markdown), said = (list: typeof follow.lines.open) => new Set(list.map((l) => plainLine(l.text)));
  const decided = said(follow.lines.decided), asked = said(follow.lines.open);
  const rows: SortRow[] = [];
  let more = 0, doing = false, titled = false;
  for (const [line, { text, code }] of scanLines(markdown).entries()) {
    if (code || !text.trim()) continue;
    if (!titled) { titled = true; if (!TASK_LINE.test(text)) continue; }
    const head = HEADING.exec(text.trim()) ?? (BULLET.test(text) ? null : LABEL.exec(text.trim()));
    if (head) { doing = DO_HEAD.test(plainWords(head[1] ?? "").replace(/[\s:.#]+$/, "")); continue; }
    if (/^\s*(?:\||<!--|>)/.test(text)) continue;
    const box = TASK_LINE.exec(text);
    if (box && box[2] !== " ") continue; // done
    const words = (box ? (box[3] ?? "").slice(1) : BULLET.exec(text)?.[1] ?? text).trim();
    if (!/\p{L}{2}/u.test(words)) continue;
    const plain = plainLine(words), isDecided = !box && (decided.has(plain) || /^(?:decisions?|decided|agreed)\s*:/i.test(plain));
    const isAsked = asked.has(plain), lead = box ? "" : DO_LEAD.exec(words)?.[0] ?? "";
    const own = words.slice(lead.length), when = whenIn(plain, from), span = spanOf(plain);
    // A date written out is the one it says, year and all; other words ("Tuesday", "tomorrow") are the next such day.
    const date = dueOf(plain, dayOf(new Date(from))), day = date ?? when?.start.slice(0, 10) ?? "", time = span?.time ?? when?.start.slice(11) ?? "";
    const named = !!date || (!!day && whenIn(plain.replace(new RegExp(CLOCK, "gi"), " ").replace(RANGE, " "), from) !== undefined);
    const who = personOf(own).person, theirs = !!who && /^(?:\*\*|__)?\p{Lu}[^:]{0,40}:/u.test(own);
    const toDo = !!box || !!lead || (BULLET.test(text) && (doing || (theirs && !isDecided)));
    // A day and an hour is somewhere to be, unless it is the latest a thing can be done.
    const meets = named && !!time && !isDecided && !LATEST.test(plain);
    const as: SortRow["as"] = isDecided ? "Decision" : isAsked && !toDo ? "Open question" : toDo ? "To-do" : named && (time || day > today) ? "Date" : "Line";
    if (as === "Line") continue;
    if (rows.length >= ROWS_MAX) { more++; continue; }
    const read = readLine(own, { people, me: c.me, personal, today }), due = read.due ?? (named && LATEST.test(plain) ? day : null) ?? (toDo && named && !(meets && c.planned) ? day : null);
    const taskTitle = (r: string) => (due && !read.due ? cut(withoutWhen(r)) : r);
    const r2: Read = { ...read, named: taskTitle(read.named), bare: taskTitle(read.bare), due };
    const row: SortRow = {
      line, words, as, is: "stay", title: "", who: read.who, due, read: r2, hint: null, there: null, sent: null,
      date: day || addDays(today, 1), time, minutes: span?.minutes ?? lengthOf(plain) ?? LENGTH,
    };
    const eventTitle = cut(withoutWhen(plainLine(own), span?.words)), title = read.who ? r2.bare : r2.named;
    if (meets && c.planned) {
      const start = `${day}T${time}`, there = c.planned.find((p) => p.start.slice(0, 16) === start);
      if (there) rows.push({ ...row, title: eventTitle, there: { app: "schedule", day } });
      else if (new Date(start).getTime() <= c.now) rows.push({ ...row, title: eventTitle, hint: "That time has gone by." });
      else rows.push({ ...row, is: "event", title: eventTitle });
      continue;
    }
    if (toDo) {
      const r = boxes.get(line), sent = r?.sent ?? (box ? null : surelySent(words, c.sent, today) ?? null), task: BoardTask | undefined = r?.is === "there" ? r.task ?? undefined : sent?.id ? byId.get(sent.id) : undefined;
      if (task || r?.is === "there") { rows.push({ ...row, title: task?.title ?? title, sent, there: { app: "board", id: task?.id ?? sent?.id ?? "", column: task?.column ?? "" } }); continue; }
      const stays = !c.board || (r && !r.on);
      rows.push({ ...row, is: stays ? "stay" : "task", title, sent, hint: stays ? r?.hint ?? null : r?.hint ?? read.hint });
      continue;
    }
    // A decision is read the way "Add to Board" reads one, so Board's record of the note knows it and marks it as one there.
    const kept = isDecided ? boxes.get(line) : undefined;
    if (kept?.is === "there") { rows.push({ ...row, words: kept.text, title: kept.title, sent: kept.sent, there: { app: "board", id: kept.task?.id ?? kept.sent?.id ?? "", column: kept.task?.column ?? "" } }); continue; }
    if (kept) { rows.push({ ...row, words: kept.text, title: kept.title, read: kept.read, sent: kept.sent, hint: kept.hint }); continue; }
    rows.push({ ...row, title: as === "Date" ? eventTitle : cut(plainLine(own)), hint: as === "Date" && !time && c.planned ? "It names a day and no time. Choose Event to give it one." : null });
  }
  return { rows, more };
}

// ---------------------------------------------------------------- what the person makes of it

/** What stops a row from being made, or null. */
export function rowProblem(r: SortRow, now: number): string | null {
  if (r.is === "stay" || r.there) return null;
  if (!r.title.trim()) return "Give it a name.";
  if (r.is === "task") return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return "Choose a day.";
  if (!/^\d{2}:\d{2}$/.test(r.time)) return "Choose a time.";
  return new Date(`${r.date}T${r.time}`).getTime() <= now ? "That time has gone by." : null;
}

/** A row turned into another kind keeps what the person wrote; what stood for the old kind goes. */
export const turned = (r: SortRow, is: Kind): SortRow => ({ ...r, is, hint: null });

const some = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
/** "3 tasks and 2 events", "1 task", "" for none. */
export const madeWords = (tasks: number, events: number): string => [tasks ? some(tasks, "task") : "", events ? some(events, "event") : ""].filter(Boolean).join(" and ");
