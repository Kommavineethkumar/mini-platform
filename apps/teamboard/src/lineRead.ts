// One line as a task (Labs, Board's own `labsTaskLine` setting, off by default): "Write the launch post, 2 hours tomorrow at 3,
// due Friday" typed in the box a new task is typed in. Pure, on this device, and worked out again with every letter.
//
// Only the end of the line is read, one piece after another from the back: "@name" and "due Fri" as a pasted list reads them
// (listTasks.ts), "#label" and "!high" for the board's labels and its Priority field, and a time as Schedule's own "Type an event" reads it (typeEvent.ts). There is no reader of days or times here,
// only what makes a piece certain enough to take off a title. Anything that may be part of the title stays in it, and the first
// piece that is not certain ends the reading. A day the box reads without this switch too ("Call the dentist tomorrow", dayWords.ts)
// is still its due date, unless a clock time or a date that could be two stands in what is left. TaskLine.tsx draws what was understood and asks Schedule about the time.
import { atMinute, dayKey } from "../../schedule/src/model";
import { readLine } from "../../schedule/src/typeEvent";
import { visibleFields, type FieldDef, type Person, type Task } from "./core";
import { readDue } from "./dayWords";
import { LOOSE_BEFORE, dayWords, parseDay, takeDue, takeWho } from "./listTasks";
import { dayWord, startClock, type Slot } from "@mini/kit/src/planTimeModel";
import { lengthWords } from "./todayPicks";

export type Part = "who" | "due" | "time" | "label" | "priority";
/** The board's own Priority field, the one "!high" sets. */
export interface PriorityField { id: string; name: string; options: { id: string; label: string }[] }
/** A piece the person took off again: its words stay in the title, also when a letter is added to them or taken away. */
export interface Left { part: Part; words: string }
export interface TaskLine {
  /** What the task will be called. */
  title: string;
  who: { id: string; name: string; words: string } | null;
  /** `words` is empty for a day that did not stand at the end ("Tomorrow call Ana"): all of the line is the title without it. */
  due: { day: string; words: string } | null;
  time: (Slot & { minutes: number; words: string }) | null;
  /** "#launch": in the order they were typed. Absent when none was read. `fresh`: nobody on this board has used it yet. */
  labels?: { label: string; words: string; fresh?: true }[];
  /** "!high": an option of the board's Priority field. */
  priority?: { field: string; name: string; option: string; label: string; words: string };
}
export interface LineContext {
  now: number; people: readonly Person[]; meId: string;
  /** How long a time without a length is: what "Plan time" was last set to. */
  minutes: number;
  /** Whether a time can be set aside at all. Without Schedule its words are title like any others. */
  times: boolean;
  left: readonly Left[];
  /** The labels the board has. Without the list no "#label" is read. */
  labels?: readonly string[];
  /** Without it no "!priority" is read. */
  priority?: PriorityField | null;
}

const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
export const LABEL_MAX = 40;
/** Labels taken from one line. */
const LABELS_AT_ONCE = 8;

export function priorityField(defs: readonly FieldDef[]): PriorityField | null {
  const picks = visibleFields([...defs]).filter((d) => d.type === "select" && d.options?.length);
  const def = picks.find((d) => fold(d.name) === "priority") ?? picks.find((d) => d.id === "priority") ?? picks.find((d) => /\bpriority\b/i.test(d.name));
  return def ? { id: def.id, name: def.name, options: (def.options ?? []).map((o) => ({ id: o.id, label: o.label })) } : null;
}

/** The labels on these tasks, the most used first. */
export function boardLabels(tasks: readonly Pick<Task, "labels">[]): string[] {
  const seen = new Map<string, { label: string; n: number }>();
  for (const t of tasks) for (const l of t.labels ?? []) {
    const label = l.trim(), at = seen.get(label.toLowerCase());
    if (at) at.n++; else if (label) seen.set(label.toLowerCase(), { label, n: 1 });
  }
  return [...seen.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)).map((x) => x.label);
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

function whoOff(text: string, c: Pick<LineContext, "people" | "meId">): Piece<{ id: string; name: string }> | null {
  const t = takeWho(text, { today: "", people: c.people, meId: c.meId });
  if (!t || "hint" in t) return null;
  const before = lastWord(t.text), apart = /^\s*[,;–—-]/.test(t.words);
  if (!/[\p{L}\p{N}]/u.test(t.text) || HOLDS.has(before) || (!apart && TO_PERSON.has(before))) return null;
  return { rest: t.text, words: t.words, found: { id: t.id, name: t.name } };
}

/** "Borrow ten tables @Tom", "@Tom borrow ten tables": who a new task is for, by a name that stands at its end or before all of it, without
 *  One line as a task. Null for a name nobody here has or two have, and for one the sentence is about ("Talk to @Tom"). */
export function readWho(text: string, c: Pick<LineContext, "people" | "meId">): { title: string; id: string; name: string; words: string } | null {
  const end = whoOff(text.trim(), c);
  if (end) return { title: end.rest, ...end.found, words: end.words.replace(/^[\s,;:(–—-]+/, "") };
  const first = /^\s*@(\S.*)$/su.exec(text)?.[1];
  if (!first) return null;
  // The longest name first: "Tom Reed" before "Tom".
  const named = c.people.flatMap((p) => [...new Set([p.name.trim(), p.name.trim().split(/\s+/)[0] ?? ""])].filter(Boolean).map((name) => ({ p, name })))
    .filter((x) => fold(first.slice(0, x.name.length)) === fold(x.name) && /^(?:[\s,:;–—-]|$)/.test(first.slice(x.name.length)));
  const size = Math.max(0, ...named.map((x) => x.name.length)), found = named.filter((x) => x.name.length === size), [one] = found;
  const title = first.slice(size).replace(/^[\s,:;–—-]+/, "").trim();
  return one && found.length === 1 && /[\p{L}\p{N}]/u.test(title) ? { title: `${title.charAt(0).toUpperCase()}${title.slice(1)}`, id: one.p.id, name: one.p.name, words: `@${one.name}` } : null;
}

/** The people a name still being typed at the end of a line could be: "Borrow ten tables @to". None once it is a whole name. */
export function whoCouldBe(text: string, people: readonly Person[]): { at: number; people: Person[] } | null {
  const m = /(?:^|[\s,;(])@([\p{L}\p{N}][^@()]*)?$/u.exec(text);
  if (!m) return null;
  const typed = fold(m[1] ?? ""), at = text.lastIndexOf("@");
  if (people.some((p) => fold(p.name) === typed)) return null;
  const could = people.filter((p) => { const name = fold(p.name); return name.startsWith(typed) || name.split(" ").some((w) => w.startsWith(typed)); });
  // One first name that only one person has is read as it stands.
  return could.length && !(could.length === 1 && fold(could[0]?.name ?? "").split(" ")[0] === typed) ? { at, people: could.slice(0, 5) } : null;
}

/** "Getting started" is written "#Getting started" or "#getting-started". */
const labelKey = (s: string): string => fold(s).replace(/[\s_-]+/g, "-");
/** A label nobody has used yet: one word that starts with a letter, so "#3" is a number. */
const newLabel = (s: string): boolean => /^\p{L}[\p{L}\p{M}\p{N}_-]*$/u.test(s) && s.length <= LABEL_MAX;

function labelOff(text: string, c: LineContext): Piece<{ label: string; fresh?: true }> | null {
  const at = text.lastIndexOf("#");
  if (!c.labels || at < 1 || !/[\s,;(]/.test(text.charAt(at - 1))) return null;
  const typed = text.slice(at + 1).replace(/[).,;\s]+$/, "");
  if (!/\p{L}/u.test(typed)) return null;
  const known = c.labels.find((l) => labelKey(l) === labelKey(typed)), { rest, words } = cutAt(text, at);
  // "Post in #general" names a place, unless the board has that label.
  if (!/[\p{L}\p{N}]/u.test(rest) || (!known && (!newLabel(typed) || HOLDS.has(lastWord(rest))))) return null;
  return { rest, words, found: known ? { label: known } : { label: typed, fresh: true } };
}

function priorityOff(text: string, c: LineContext): Piece<{ field: string; name: string; option: string; label: string }> | null {
  const m = c.priority ? /[\s,;(]!(\p{L}[^!@#]*?)[).,;]*$/u.exec(text) : null;
  if (!m?.[1] || !c.priority) return null;
  const typed = fold(m[1]), option = c.priority.options.find((o) => fold(o.label) === typed || fold(o.id) === typed);
  if (!option) return null;
  const { rest, words } = cutAt(text, m.index + 1);
  return /[\p{L}\p{N}]/u.test(rest) ? { rest, words, found: { field: c.priority.id, name: c.priority.name, option: option.id, label: option.label } } : null;
}

/** Reads the end of one line. With nothing understood the title is the line as it was typed. */
export function readTaskLine(text: string, c: LineContext): TaskLine {
  const line: TaskLine = { title: text.trim(), who: null, due: null, time: null };
  const today = dayKey(c.now), taken = new Set<Part>();
  const labels: NonNullable<TaskLine["labels"]> = [];
  let rest = line.title, back = "";
  /** Its words go back to the title when the person took it off. */
  const put = (part: Part, p: Piece<unknown>): boolean => {
    taken.add(part);
    rest = p.rest;
    const words = same(p.words), off = c.left.some((l) => { const w = same(l.words); return l.part === part && w && (w.startsWith(words) || words.startsWith(w)); });
    if (off) back = p.words + back;
    return !off;
  };
  /** One "#label" or "!priority" off the end. */
  const tags = (): boolean => {
    const label = labels.length < LABELS_AT_ONCE ? labelOff(rest, c) : null;
    if (label) { if (put("label", label) && !labels.some((l) => l.label.toLowerCase() === label.found.label.toLowerCase())) labels.unshift({ ...label.found, words: label.words }); return true; }
    const priority = taken.has("priority") ? null : priorityOff(rest, c);
    if (priority) { if (put("priority", priority)) line.priority = { ...priority.found, words: priority.words }; return true; }
    return false;
  };
  for (let more = true; more;) {
    more = false;
    const due = taken.has("due") ? null : dueOff(rest, today);
    if (due) { if (put("due", due)) line.due = { ...due.found, words: due.words }; more = true; continue; }
    const who = taken.has("who") ? null : whoOff(rest, c);
    if (who) { if (put("who", who)) line.who = { ...who.found, words: who.words }; more = true; continue; }
    const time = !c.times || taken.has("time") ? null : timeOff(rest, c);
    if (time) { if (put("time", time)) line.time = { ...time.found, words: time.words }; more = true; continue; }
    more = tags();
  }
  if (!taken.has("due") && !c.left.some((l) => l.part === "due" && !l.words) && !CLEAR.test(rest) && !TWO_DAYS.test(rest)) {
    const day = readDue(rest, c.now);
    if (day) {
      const ended = rest.startsWith(day.title);
      rest = day.title; line.due = { day: day.due, words: "" };
      // "Fix the login #bug tomorrow": what stood before the day is at the end now.
      if (ended) while (tags()) { /* one after another */ }
    }
  }
  if (labels.length) line.labels = labels;
  if (line.who || line.due || line.time || line.labels || line.priority) line.title = `${rest}${back}`;
  return line;
}

// ------------------------------------------------------------------ words

/** "2 hr tomorrow at 3:00 PM", "30 min Fri, Jan 8, at 9:00 AM". */
export const timeSaid = (s: Slot, today: string): string =>
  `${lengthWords(Math.round((s.end - s.start) / 60_000))} ${dayWord(s.day, today).replace(/^To(?=day|morrow)/, "to")} at ${startClock(s)}`;
export const dueSaid = (day: string, today: string): string => `Due ${dayWords(day, today)}`;
