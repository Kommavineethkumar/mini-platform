// One line as a task (Labs, Board's own `labsTaskLine` setting, off by default): "Write the launch post, 2 hours tomorrow at 3,
// due Friday" typed in the box a new task is typed in. Pure, on this device, and worked out again with every letter.
//
// Only the end of the line is read, one piece after another from the back: "@name" and "due Fri" as a pasted list reads them
// (listTasks.ts), and a time as Schedule's own "Type an event" reads it (typeEvent.ts). There is no reader of days or times here,
// only what makes a piece certain enough to take off a title. Anything that may be part of the title stays in it, and the first
// piece that is not certain ends the reading. A day the box reads without this switch too ("Call the dentist tomorrow", dayWords.ts)
// is still its due date, unless a clock time or a date that could be two stands in what is left. TaskLine.tsx draws what was understood and asks Schedule about the time.
import { atMinute, dayKey } from "../../schedule/src/model";
import { readLine } from "../../schedule/src/typeEvent";
import type { Person } from "./core";
import { readDue } from "./dayWords";
import { LOOSE_BEFORE, dayWords, parseDay, takeDue, takeWho } from "./listTasks";
import { dayWord, startClock, type Slot } from "@mini/kit/src/planTimeModel";
import { lengthWords } from "./todayPicks";

export type Part = "who" | "due" | "time";
/** A piece the person took off again: its words stay in the title, also when a letter is added to them or taken away. */
export interface Left { part: Part; words: string }
export interface TaskLine {
  /** What the task will be called. */
  title: string;
  who: { id: string; name: string; words: string } | null;
  /** `words` is empty for a day that did not stand at the end ("Tomorrow call Ana"): all of the line is the title without it. */
  due: { day: string; words: string } | null;
  time: (Slot & { minutes: number; words: string }) | null;
}
export interface LineContext {
  now: number; people: readonly Person[]; meId: string;
  /** How long a time without a length is: what "Plan time" was last set to. */
  minutes: number;
  /** Whether a time can be set aside at all. Without Schedule its words are title like any others. */
  times: boolean;
  left: readonly Left[];
}

const YEAR_MS = 365 * 86_400_000;
/** How many words from the end are looked at for a time: "for 1 hour 30 min on Friday, 5 March at 3:00 pm". */
const REACH = 11;
/** Words before a time or a day that make it part of what is said: "slides for Tuesday at 3pm", "every Monday at 9:00", "Black Friday". */
const HOLDS = new Set([...LOOSE_BEFORE, ..."a an the this that these those our my your his her their its every each all both next last past yesterday due deadline than then when if between about around within per over under via as is are was were be starts start starting ends end ending opens closes begins beginning lands leaves arrives happens mornings afternoons evenings nights daily weekly monthly mondays tuesdays wednesdays thursdays fridays saturdays sundays weekdays weekends good black cyber easter".split(" ")]);
/** What such a title is about has a time of its own: "Book a table Saturday at 8pm". After a comma or with a length it is the task's. */
const OF_ITS_OWN = new Set("book reserve invite reschedule schedule move cancel confirm postpone announce rsvp change shift push rebook delay remind".split(" "));
/** "Slides for the call Tuesday at 3pm": the call may be at three, and not the work on the slides. */
const FOR_SOMETHING = /\s(?:for|before|after|until|till|about)\s/i;
/** Whoever stands after one of these is what the title is about: "Thank @Asha". */
const TO_PERSON = new Set("ask thank call ping tell remind email message chase nudge meet invite congratulate help pay text dm phone welcome interview onboard like".split(" "));
/** A time nobody can take for something else. A bare "10-11" or "Mon 10" is not one. */
const CLEAR = /(?:\bat|@)\s*\d|\d\s*[ap]\.?m\b|\d:\d\d|\b(?:noon|midday|midnight)\b/i;

/** "5/3": the third of May or the fifth of March. */
const TWO_DAYS = /(?<![\d/.])(?:0?[1-9]|1[0-2])[/.](?:0?[1-9]|1[0-2])(?![\d/])/;

const lastWord = (s: string): string => /([\p{L}\p{N}'’.:/-]+)[^\p{L}\p{N}]*$/u.exec(s)?.[1]?.toLowerCase() ?? "";
const firstWord = (s: string): string => /^[^\p{L}\p{N}]*([\p{L}\p{N}'’]+)/u.exec(s)?.[1]?.toLowerCase() ?? "";
const same = (s: string): string => s.replace(/^[\s,;:(–—-]+/, "").replace(/\s+/g, " ").toLowerCase();

interface Piece<T> { rest: string; words: string; found: T }

/** Off the end of `text`, with the comma or dash before it. `apart`: there was one. */
function cutAt(text: string, at: number): { rest: string; words: string; apart: boolean } {
  const rest = text.slice(0, at).replace(/[\s,;–—|-]+$/u, ""), words = text.slice(rest.length);
  return { rest, words, apart: /^\s*[,;–—|-]/.test(words) };
}

function timeOff(text: string, c: LineContext): Piece<Omit<NonNullable<TaskLine["time"]>, "words">> | null {
  const starts = [...text.matchAll(/\S+/g)].map((m) => m.index).slice(1).slice(-REACH);
  if (!starts.length || !CLEAR.test(text.slice(starts[0]))) return null;
  for (const at of starts) {
    const said = text.slice(at);
    if (/^[^\p{L}\p{N}@]+(?:\s|$)/u.test(said)) continue; // a dash by itself goes with the comma before it
    const t = readLine(said, { now: c.now, weekStart: 1, names: [] });
    if (t.title) continue;
    // From here on every word has a meaning. The longest such end counts, and it is all of it or nothing.
    if (t.day === null || t.start === null || t.notes.length || t.repeat !== "none" || t.people.length || !CLEAR.test(said)) return null;
    const { rest, words, apart } = cutAt(text, at), before = lastWord(rest), first = firstWord(said);
    if (!/[\p{L}\p{N}]/u.test(rest) || HOLDS.has(before) || /^in\b/i.test(said) || !readLine(rest, { now: c.now, weekStart: 1, names: [] }).title) return null;
    // "for 2 hours" and "from 3 to 5pm" say how long. "for Friday at 3" and "by 3pm" say what the title is about.
    if (HOLDS.has(first) && first !== "on" && first !== "at" && !(first === "for" && t.length !== null && !t.ends && /^for\s+(?:about\s+)?(?:\d|half|an?\b|one|two|three|four)/i.test(said)) && !(first === "from" && t.ends) && !/^(?:this\s|next\s|an?\s+hour)/i.test(said)) return null;
    // "Tomorrow morning" is no hour to go by, unless one stands beside it.
    if (/\b(?:morning|afternoon|evening|night|tonight)\b/i.test(said) && readLine(said.replace(/\b(?:morning|afternoon|evening|night)\b/gi, "").replace(/\btonight\b/gi, "today"), { now: c.now, weekStart: 1, names: [] }).start === null) return null;
    if (!apart) {
      // Neither a day nor a length: "Find out why it restarts at 3am".
      if (!t.dayNamed && t.length === null) return null;
      if (t.length === null && (OF_ITS_OWN.has(firstWord(rest)) || FOR_SOMETHING.test(rest))) return null;
      // A number right before a clock time, or a clock time with nothing that leads to it: "5/3 at 3pm", "John 3:16 tomorrow".
      if (/^(?:at\b|@|\d)/i.test(said) && t.length === null && (/^[\d.:/-]+$/.test(before) || /^\d{1,2}:\d\d(?!\s*[ap]\.?m)/i.test(said))) return null;
    }
    // A second day before it, which was not read: "5/3 at 3pm", "Friday, 5/3, at 3pm".
    if (!t.dayNamed && (/^\d{1,2}[./]\d{1,2}(?:[./]\d+)?$/.test(before) || parseDay(before, dayKey(c.now)))) return null;
    const minutes = t.length ?? c.minutes, start = atMinute(t.day, t.start), end = start + minutes * 60_000;
    // Gone by, or further away than Schedule takes an event.
    if (start <= c.now || start - c.now > YEAR_MS) return null;
    const d = new Date(start), two = (n: number) => String(n).padStart(2, "0"), day = dayKey(start);
    return { rest, words, found: { day, stamp: `${day}T${two(d.getHours())}:${two(d.getMinutes())}`, start, end, minutes } };
  }
  return null;
}

function dueOff(text: string, today: string): Piece<{ day: string }> | null {
  const t = takeDue(text, today);
  if (!t || "hint" in t || t.day < today) return null;
  const before = lastWord(t.text);
  if (!/[\p{L}\p{N}]/u.test(t.text) || HOLDS.has(before)) return null;
  // With no "due" before it, only after a comma, and not as the last of several: "Lunch orders for Mon, Wed".
  if (!/\b(?:due|by)\b/i.test(t.words) && (!/^\s*,/.test(t.words) || parseDay(before, today))) return null;
  return { rest: t.text, words: t.words, found: { day: t.day } };
}

function whoOff(text: string, c: LineContext): Piece<{ id: string; name: string }> | null {
  const t = takeWho(text, { today: "", people: c.people, meId: c.meId });
  if (!t || "hint" in t) return null;
  const before = lastWord(t.text), apart = /^\s*[,;–—-]/.test(t.words);
  if (!/[\p{L}\p{N}]/u.test(t.text) || HOLDS.has(before) || (!apart && TO_PERSON.has(before))) return null;
  return { rest: t.text, words: t.words, found: { id: t.id, name: t.name } };
}

/** Reads the end of one line. With nothing understood the title is the line as it was typed. */
export function readTaskLine(text: string, c: LineContext): TaskLine {
  const line: TaskLine = { title: text.trim(), who: null, due: null, time: null };
  const today = dayKey(c.now), taken = new Set<Part>();
  let rest = line.title, back = "";
  /** Its words go back to the title when the person took it off. */
  const put = (part: Part, p: Piece<unknown>): boolean => {
    taken.add(part);
    rest = p.rest;
    const words = same(p.words), off = c.left.some((l) => { const w = same(l.words); return l.part === part && w && (w.startsWith(words) || words.startsWith(w)); });
    if (off) back = p.words + back;
    return !off;
  };
  for (let more = true; more;) {
    more = false;
    const due = taken.has("due") ? null : dueOff(rest, today);
    if (due) { if (put("due", due)) line.due = { ...due.found, words: due.words }; more = true; continue; }
    const who = taken.has("who") ? null : whoOff(rest, c);
    if (who) { if (put("who", who)) line.who = { ...who.found, words: who.words }; more = true; continue; }
    const time = !c.times || taken.has("time") ? null : timeOff(rest, c);
    if (time) { if (put("time", time)) line.time = { ...time.found, words: time.words }; more = true; }
  }
  if (!taken.has("due") && !c.left.some((l) => l.part === "due" && !l.words) && !CLEAR.test(rest) && !TWO_DAYS.test(rest)) {
    const day = readDue(rest, c.now);
    if (day) { rest = day.title; line.due = { day: day.due, words: "" }; }
  }
  if (line.who || line.due || line.time) line.title = `${rest}${back}`;
  return line;
}

// ------------------------------------------------------------------ words

/** "2 hr tomorrow at 3:00 PM", "30 min Fri, Jan 8, at 9:00 AM". */
export const timeSaid = (s: Slot, today: string): string =>
  `${lengthWords(Math.round((s.end - s.start) / 60_000))} ${dayWord(s.day, today).replace(/^To(?=day|morrow)/, "to")} at ${startClock(s)}`;
export const dueSaid = (day: string, today: string): string => `Due ${dayWords(day, today)}`;
