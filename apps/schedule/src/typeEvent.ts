// "Type an event" (Labs, `labsTypeEvent`, off by default): what one line of plain English says about an event, as the fields of
// the New event form. Pure and deterministic, with no model behind it: TypeEventLine.tsx draws the line, and the form it opens
// is where the event is looked at and saved.
//
// How a line is read. Each part that is understood is cut out of the text, and what is left is the title. Where words can mean
// more than one time, the next future one is taken, a clock hour without AM or PM is read between 7 AM and 6:59 PM (a leading
// zero or 13 and up is a 24-hour time), and the line says in full what it would open.
import { DAY_OPENS, LAST_START, minuteOfInput, nextHalfHour, timeInput, type Draft } from "./form";
import { DAY_MINUTES, LIMITS, MINUTE, REPEAT_LABEL, REPEAT_UNIT, addDays, atMinute, clock, dayFromKey, dayKey, isWeekend, minuteOfDay, rangeLabel, startOfDay, startOfWeek, type Repeat, type WeekStart } from "./model";
import { everySaid, onOf } from "./onDays";
import { REMIND, remindChip, remindNote, remindText } from "./remindWords";

export { remindNote };

export interface Typed {
  title: string;
  /** Start of the day, when the line names a day or a time (a time alone is on the next day it comes round). */
  day: number | null;
  /** The line itself names the day. */
  dayNamed: boolean;
  /** Minutes after midnight. */
  start: number | null;
  /** Where the form starts when the line names a day and no time, in minutes after midnight: the clock of the moment says nothing about that day. */
  opens?: number | undefined;
  /** Minutes from the start to the end, when the line says how long it is or when it ends. */
  length: number | null;
  /** The length came from an end time ("3-4pm") rather than from a length ("45 min"). */
  ends: boolean;
  /** Names of people known here, as they are written there. */
  people: string[];
  repeat: Repeat;
  /** The weekdays of "every Tue and Thu", as digits (onDays.ts), for a reader that asked for them. */
  on?: string | undefined;
  every: number;
  /** `YYYY-MM-DD`, or empty. */
  until: string;
  /** When to be reminded, as the form's draft holds it (ownRemind.ts), when the line says so. */
  remind?: string | undefined;
  /** What the person should know about how the line was read, in sentences. */
  notes: string[];
  /** The last of several whole days, when the line names them, or the one day it says is whole (stretch.ts `readTyped`). */
  last?: number | undefined;
}

export interface Reading {
  now: number; weekStart: WeekStart;
  /** Names of the people a "with" may match. */
  names: string[];
  /** Whether "5/3" is 5 March, for a line this person typed. Left out for words from elsewhere: there nothing says which it is, and it stays in the title. */
  dayFirst?: boolean;
  /** Read "every Tue and Thu" as one event on both days, for a line that ends in the form. Left out, the words stay in the title with a note. */
  several?: boolean;
}

/** How the note starts that says a line names several days. */
export const ONE_DAY = "The form takes one day";
/** How the note ends that says a day beside a time is none, or can be read two ways: the time is then shown on today, or tomorrow. */
export const NO_DAY = "was not read as a day, so check the day.";
/** Whether anything but a title was understood. */
export const understood = (t: Typed): boolean => t.day !== null || t.length !== null || t.people.length > 0 || t.repeat !== "none";

// Private-use characters stand for what was cut out: a day (a bare "3-5" beside one is a time), anything else, and words set
// aside so that no later step reads them. They are removed from what was typed first.
const DAY = "\uE000", CUT = "\uE001", KEEP = 0xe100;
const PRIVATE = /[\uE000-\uF8FF]/g;

const WEEKDAY = "mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?";
const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const PART = "(?:\\s+(morning|afternoon|evening|night))?";
const ON = "(?:\\b(?:on|starting|beginning|from)\\s+)*";
/** Not the start of a possessive or a longer word: "Friday's plan" is a title. */
const WORD_END = "(?![\\w'’])";
const HOUR = "h|hrs?|hours?", MIN = "mins?|minutes?";
const UNITS = `(?!\\s*-?\\s*(?:${HOUR}|${MIN}|m|days?|weeks?|months?|people|guests?|pages?|items?)\\b)`;
const TIME = "(?:(\\d{1,2})(?:([:.])(\\d{2}))?(?:\\s*([ap])\\.?m\\b\\.?)?|(noon|midday|midnight)\\b)(?![\\d:%]|[.,]\\d)";
const BEFORE = "(?<![\\w:.,/$€£#+-])";

const DAY_INDEX = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTH_INDEX = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const weekdayOf = (word: string): number => DAY_INDEX.indexOf(word.slice(0, 3).toLowerCase());
const monthOf = (word: string): number => MONTH_INDEX.indexOf(word.slice(0, 3).toLowerCase());

/** Capitalised words that may follow a list of names without being one. */
const NOT_NAMES = new RegExp(`^(?:${WEEKDAY}|${MONTH}|today|tomorrow|tonight|at|on|for|every|next|this)$`, "i");

const PART_AT: Record<string, number> = { morning: 9 * 60, afternoon: 14 * 60, evening: 18 * 60, night: 20 * 60 };
/** When a part of the day is over. */
const PART_ENDS: Record<string, number> = { morning: 12 * 60, afternoon: 18 * 60, evening: DAY_MINUTES, night: DAY_MINUTES };
/** Meals have an hour of their own: "Lunch tomorrow" is not at 9. */
const MEALS: [RegExp, number][] = [[/\bbreakfast\b/i, 8 * 60], [/\bbrunch\b/i, 11 * 60], [/\blunch\b/i, 12 * 60], [/\b(?:dinner|supper)\b/i, 19 * 60]];

/** A meal says which half of the day its time is in: "dinner at 7:30" is in the evening. Not so for what is done about one ("book dinner at 9"). */
const EVENING_MEAL = /(?<!\b(?:book|order|plan|cancel|about)\s+(?:the\s+|a\s+)?)\b(?:dinner|supper)\b(?!\s+(?:prep|shopping|order|menu|plan|booking|reservation))/i;
const MORNING_MEAL = /\bbreakfast\b/i;

/**
 * What follows an hour in "tonight 9 movie", and not a number of things: "tonight 9 guests", "tonight 5 course dinner" and
 * "tonight 7 little kids" name no time.
 */
const AFTER_HOUR = /^\s*,?\s+(?!(?:people|persons?|pax|course|new|more|or|and|to|of|x|kms?|k|kg|miles?|pages?|years?|days?|weeks?|nights?|hours?|hrs?|h|min(?:ute)?s?)\b)(?!\p{L}*[^s\P{L}]s\b)\p{L}+(?!\p{L}|\s+\p{L}*[^s\P{L}]s\b)/iu;

const HOURS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const HOUR_WORD = HOURS.join("|");
const hourOf = (word: string): number => HOURS.indexOf(word.toLowerCase()) + 1 || Number(word);
const MINUTES: Record<string, number> = { five: 5, ten: 10, quarter: 15, fifteen: 15, twenty: 20, half: 30, thirty: 30, "forty-five": 45 };
const AM_PM = "[ap]\\.?m\\b";
/** What may come after an hour written as a word, so that "at one of the desks" and "at three schools" stay as they are. */
const HOUR_ENDS = `(?=\\s*(?:$|[,.;!?]|${AM_PM}|(?:on|for|with|in|to|until|till|today|tomorrow|tmrw|tonight|this|next|every|${WEEKDAY}|${MONTH})\\b))`;
const NAMED_HOUR = `(${HOUR_WORD}|\\d{1,2})(?![\\w:]|[.,]\\d)`;
const figures = (hour: number, minute: number): string | null => (hour > 23 || minute > 59 ? null : `${hour}:${String(minute).padStart(2, "0")}`);
const pastHour = ([n = "", h = ""]: string[]): string | null => figures(hourOf(h), MINUTES[n.toLowerCase()] ?? 0);
const toHour = ([n = "", h = ""]: string[]): string | null => { const hour = hourOf(h); return hour < 1 ? null : figures(hour === 1 ? 12 : hour - 1, 60 - (MINUTES[n.toLowerCase()] ?? 0)); };
/** Times in words, and what each is in figures. */
const SPOKEN: [RegExp, (g: string[]) => string | null][] = [
  [new RegExp(`\\b(?:a\\s+)?(half|quarter|twenty|ten|five)\\s+past\\s+${NAMED_HOUR}`, "i"), pastHour],
  // The half of the day belongs to the 12, not to the time before it: "quarter to 12 pm" is 11:45 in the morning.
  [/\b(?:a\s+)?(quarter)\s+to\s+(12|twelve)\s*([ap])\.?m\b/i, ([, , half]) => `11:45 ${half?.toLowerCase() === "p" ? "am" : "pm"}`],
  [new RegExp(`\\b(?:a\\s+)?(quarter)\\s+to\\s+${NAMED_HOUR}`, "i"), toHour],
  // "For five to six people" is a number of people: only after "at" is it sure to be a time.
  [new RegExp(`(?<=\\bat\\s+)(twenty|ten|five)\\s+to\\s+${NAMED_HOUR}`, "i"), toHour],
  [new RegExp(`${BEFORE}\\b(${HOUR_WORD}|\\d{1,2})\\s*o['’]?\\s?clock\\b`, "i"), ([h = ""]) => figures(hourOf(h), 0)],
  [new RegExp(`(?<=\\bat\\s+)(${HOUR_WORD})(?:[\\s-]+(fifteen|thirty|forty[\\s-]five))?${HOUR_ENDS}`, "i"), ([h = "", m = ""]) => figures(hourOf(h), MINUTES[m.toLowerCase().replace(/\s/, "-")] ?? 0)],
  [new RegExp(`\\b(${HOUR_WORD})(?=\\s*${AM_PM})`, "i"), ([h = ""]) => figures(hourOf(h), 0)],
];

/**
 * The first time said in words, put in figures for the steps that read times: "half past 3" as 3:30, "quarter to five" as 4:45,
 * "3 o'clock" and "at three" as 3:00. `was` is what was typed, for a line whose time turns out to be another one.
 */
function inFigures(text: string): { text: string; put: string; was: string } | null {
  for (const [pattern, read] of SPOKEN) {
    const m = pattern.exec(text), put = m && read(m.slice(1));
    if (m && put) return { text: text.slice(0, m.index) + put + text.slice(m.index + m[0].length), put, was: m[0] };
  }
  return null;
}

type DayRef =
  | { on: "day"; at: number }
  | { on: "monthday"; date: number }
  | { on: "weekday"; weekday: number; next: boolean; nextWeek: boolean }
  | { on: "date"; month: number; date: number; year: number | null; weekday: number | null };

interface Clock { hour: number; minute: number; /** "a", "p", or null when it was not said. */ half: string | null; exact: boolean }

/** A clock time from the five groups of `TIME`, or null when there is no such time. `sure`: it could not be anything but a time. */
function clockOf(g: (string | undefined)[]): (Clock & { sure: boolean }) | null {
  const [h, point, m, half, word] = g;
  if (word) return { hour: word.toLowerCase() === "midnight" ? 0 : 12, minute: 0, half: null, exact: true, sure: true };
  if (h === undefined) return null;
  const hour = Number(h), minute = m === undefined ? 0 : Number(m);
  if (minute > 59 || hour > 23) return null;
  if (half) return hour < 1 || hour > 12 ? null : { hour, minute, half: half.toLowerCase(), exact: false, sure: true };
  return { hour, minute, half: null, exact: hour === 0 || hour > 12 || h.length === 2 && h.startsWith("0"), sure: point === ":" };
}

/** Every minute of the day a clock time may mean, the likeliest first. */
function readings(c: Clock, part: string | null): number[] {
  if (c.exact) return [c.hour * 60 + c.minute];
  const early = (c.hour % 12) * 60 + c.minute, late = early + 720;
  if (c.half) return [c.half === "a" ? early : late];
  // Of an evening or a night, 12 to 3 are the hours after midnight.
  if (part) return part === "morning" || part !== "afternoon" && early < NIGHT_ENDS ? [early, late] : [late, early];
  return c.hour >= 7 && c.hour < 12 ? [early, late] : [late, early];
}

/** The clock time with the half of the day that a meal in the line gives it, where the line does not say one itself. */
function atMeal<C extends Clock>(c: C, text: string): C {
  if (c.half || c.exact || c.hour === 12) return c;
  const evening = EVENING_MEAL.test(text), morning = MORNING_MEAL.test(text);
  return evening === morning ? c : { ...c, half: evening ? "p" : "a" };
}

/** The hours up to here belong to the night before them. */
const NIGHT_ENDS = 4 * 60;

const minutesUntil = (from: number, to: number): number => (to - from + DAY_MINUTES) % DAY_MINUTES;

/** Start and length of "3-4pm": the shortest stretch the two times can mean, keeping what each side says. */
function rangeOf(a: Clock, b: Clock, part: string | null): { start: number; length: number } | null {
  // "3-4pm" and "11-1pm" say the half of the day once, for both; a start that says nothing at all is read as a time alone would be.
  const starts = b.half && !a.half ? readings(a, null) : readings(a, part).slice(0, 1);
  const all = starts.flatMap((start) => readings(b, null).map((end) => ({ start, length: minutesUntil(start, end) }))).filter((x) => x.length > 0);
  return all.reduce<{ start: number; length: number } | null>((best, x) => (!best || x.length < best.length ? x : best), null);
}

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const spaced = (s: string): string => s.trim().replace(/\s+/g, " ");
const NUMBER: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 };
const count = (word: string): number => NUMBER[word.toLowerCase()] ?? Number(word);

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
const dayYearFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
const longDay = new Intl.DateTimeFormat(undefined, { weekday: "long" });

/** "Tue, Feb 6", with the year when it is not this one. */
export const daySaid = (day: number, now: number): string =>
  (new Date(day).getFullYear() === new Date(now).getFullYear() ? dayFmt : dayYearFmt).format(day);

/** The first time a month and a day of it come round from `from` on, or null when there is no such day. */
function dateFrom(ref: Extract<DayRef, { on: "date" }>, from: number): number | null {
  const real = (y: number): number | null => {
    const d = new Date(y, ref.month, ref.date);
    return d.getMonth() === ref.month && d.getDate() === ref.date ? d.getTime() : null;
  };
  if (ref.year !== null) return real(ref.year);
  const first = new Date(from).getFullYear();
  // Eight years hold a 29 February whatever century it is.
  for (let y = first; y <= first + 8; y++) { const d = real(y); if (d !== null && d >= from) return d; }
  return null;
}

/** The next day that is the `date`-th of its month. */
function nextDate(date: number, from: number): number | null {
  const f = new Date(from);
  for (let i = 0; i < 12; i++) {
    const d = new Date(f.getFullYear(), f.getMonth() + i, date);
    if (d.getDate() === date && d.getTime() >= from) return d.getTime();
  }
  return null;
}
/** The next day that is the `n`-th of its weekday in its month; the last one for 0. */
function nthWeekday(n: number, weekday: number, from: number): number {
  const f = new Date(from), dayIn = (month: number): number => {
    const last = new Date(f.getFullYear(), f.getMonth() + month + 1, 0);
    return n === 0 ? addDays(last.getTime(), -((last.getDay() - weekday + 7) % 7)) : addDays(weekdayFrom(weekday, new Date(f.getFullYear(), f.getMonth() + month, 1).getTime()), (n - 1) * 7);
  };
  const here = dayIn(0);
  return here >= from ? here : dayIn(1);
}
/** The same day `n` months on, or the last day of a month that has no such day. */
const addMonths = (day: number, n: number): number => { const d = new Date(day), last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0); return new Date(last.getFullYear(), last.getMonth(), Math.min(d.getDate(), last.getDate())).getTime(); };
/** A date in the line that is none, is over or can be read two ways. */
export const UNREAD = new RegExp(`${BEFORE}(?:\\d{1,2}\\/\\d{1,2}(?:\\/\\d{2,4})?(?![\\w/:]|\\s+(?:of|cups?|full|done)\\b)|\\d{1,2}\\.\\d{1,2}\\.(?:\\d{4}|\\d{2})?(?![\\w.])|20\\d\\d-\\d\\d-\\d\\d|\\d{1,2}-\\d{1,2}-20\\d\\d|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTH})${WORD_END}(?:\\s+20\\d\\d)?)|\\b(?:${MONTH})\\s+\\d{1,2}(?:st|nd|rd|th)?(?![\\w:.]|\\s*[-–]\\s*\\d)|\\b(?:yesterday|last\\s+(?:${WEEKDAY}))${WORD_END}`, "i");

/** Words for another day than today that name none: with a time beside them it would be put on today. "Plan next week 4pm" is what is done then. */
const OTHER_DAY = new RegExp(`(?<!\\b(?:plan|planning|prep|prepare|review|discuss|about|for|of)\\s+(?:the\\s+)?)(?:\\bnext\\s+(?:week(?:end)?|month|year)|\\bthis\\s+weekend|\\bin\\s+(?:a|an|one|two|three|\\d{1,2})\\s+(?:fortnights?|years?)|\\bon\\s+the\\s+weekend|\\b(?:the\\s+)?end\\s+of\\s+(?:the\\s+(?:week|month|year)|${MONTH})|\\bon\\s+(?:new\\s+year['’]?s|christmas)(?:\\s+(?:day|eve))?|\\b(?:${MONTH})\\s+\\d{1,2}\\s*[-–]\\s*\\d{1,2}(?!\\s*[ap]\\.?m\\b)|\\bthe\\s+\\d{1,2}(?:st|nd|rd|th)(?=\\s*(?:$|${CUT})))${WORD_END}`, "i");

const weekdayFrom = (weekday: number, from: number): number => addDays(from, (weekday - new Date(from).getDay() + 7) % 7);

/** "Asha", "Asha and Ben", "Asha, Ben and Caro". */
const listed = (names: string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

type NameAt = (rest: string) => { name: string; used: number } | null;

/** The people listed after a "with", or null when none of them is known. `used` counts the characters of the whole list. */
function withList(rest: string, at: NameAt): { found: string[]; others: string[]; used: number } | null {
  const found: string[] = [], others: string[] = [];
  let used = 0;
  for (let i = 0; ;) {
    const here = rest.slice(i), known = at(here);
    // A name that is not known is one word, and in the list only between separators or, as its last, with a capital.
    const other = known ? undefined : /^[^\s,&+]+(?=\s*(?:,|&|\+|\sand\s))/.exec(here)?.[0] ?? (i > 0 ? /^\p{Lu}[^\s,&+]*/u.exec(here)?.[0] : undefined);
    if (known) found.push(known.name);
    else if (other !== undefined && !NOT_NAMES.test(other)) others.push(other);
    else break;
    used = i + (known?.used ?? other?.length ?? 0);
    const sep = /^\s*(?:,\s*(?:and\s+)?|&\s*|\+\s*|and\s+)(?=\S)/i.exec(rest.slice(used));
    if (!sep) break;
    i = used + sep[0].length;
  }
  return found.length ? { found, others, used } : null;
}

/** Names after "with" or "w/" (and "@name"), matched only to people known here: the whole name, or a first name only one of them has. */
function takePeople(text: string, names: string[], notes: string[]): { text: string; people: string[] } {
  const known = new Map<string, string>();
  for (const raw of names) { const n = spaced(raw); if (n && !n.includes(",") && !known.has(n.toLowerCase())) known.set(n.toLowerCase(), n); }
  const firsts = new Map<string, string[]>();
  for (const n of known.values()) {
    const first = n.split(" ")[0]?.toLowerCase() ?? "";
    if (n.includes(" ")) firsts.set(first, [...(firsts.get(first) ?? []), n]);
  }
  const people: string[] = [];
  const add = (n: string) => { if (!people.includes(n)) people.push(n); };
  const whole = [...known.keys()].sort((a, b) => b.length - a.length);
  /** The person at the start of `rest`, and how many characters name them. */
  const at: NameAt = (rest) => {
    for (const key of whole) {
      const m = new RegExp(`^${escaped(key).replace(/ /g, "\\s+")}${WORD_END}`, "i").exec(rest);
      const name = known.get(key);
      if (m && name) return { name, used: m[0].length };
    }
    const word = /^[^\s,&+@]+/.exec(rest)?.[0].replace(/[.;:!?]+$/, "") ?? "";
    const found = firsts.get(word.toLowerCase());
    if (!found) return null;
    const [only, ...others] = found;
    if (only === undefined || others.length > 0) {
      const said = `More than one ${word} is here, so the name stays in the title. Type the full name to add them.`;
      if (!notes.includes(said)) notes.push(said);
      return null;
    }
    return { name: only, used: word.length };
  };
  let out = text.replace(/(^|\s)@(?=\S)/g, (all, gap: string, i: number) => {
    const found = at(text.slice(i + all.length));
    return found ? `${gap}@\uE002` : all;
  });
  for (let i = out.indexOf("@\uE002"); i >= 0; i = out.indexOf("@\uE002")) {
    const found = at(out.slice(i + 2));
    if (found) add(found.name);
    out = out.slice(0, i) + CUT + out.slice(i + 2 + (found?.used ?? 0));
  }
  const start = /(?:\bwith\s+|(?<!\S)w\/\s*)/gi;
  for (let m = start.exec(out); m; m = start.exec(out)) {
    const list = withList(out.slice(m.index + m[0].length), at);
    if (!list) continue;
    for (const n of list.found) add(n);
    // Someone nobody here has stays: "with Asha and Sam" leaves "with Sam".
    const put = list.others.length ? `with ${listed(list.others)}` : CUT;
    out = out.slice(0, m.index) + put + out.slice(m.index + m[0].length + list.used);
    start.lastIndex = m.index + put.length;
  }
  return { text: out, people };
}

/** Reads one line. Everything it does not understand is in the title, in the order it was typed. */
export function readLine(line: string, { now, weekStart, names, dayFirst, several }: Reading): Typed {
  const notes: string[] = [];
  const kept: string[] = [];
  const today = startOfDay(now);
  let part: string | null = null;
  let ref: DayRef | null = null;
  let repeat: Repeat = "none", every = 1, on = "";
  let until: DayRef | null = null;

  const taken = takePeople(line.replace(PRIVATE, " "), names, notes);
  const spoken = inFigures(taken.text);
  let text = spoken?.text ?? taken.text;
  /** Cuts out the first match `use` accepts; `use` answers what goes in its place, or null to look further. */
  const cut = (pattern: string, use: (g: (string | undefined)[], m: RegExpExecArray) => string | null): boolean => {
    const re = new RegExp(pattern, "gi");
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (m[0] === "") { re.lastIndex++; continue; }
      const put = use(m.slice(1), m);
      if (put === null) continue;
      text = text.slice(0, m.index) + put + text.slice(m.index + m[0].length);
      return true;
    }
    return false;
  };
  const keep = (words: string): string => { kept.push(words); return String.fromCharCode(KEEP + kept.length - 1); };

  let remind: string | undefined;
  cut(REMIND, (_, m) => { remind = remindText(m[0]); notes.push(remindNote(m[0])); return CUT; });

  // Several weekdays of an event that comes back: "every Tue and Thu", "Mondays, Wednesdays and Fridays", "every other Mon to Wed".
  const days = `(?:${WEEKDAY})s?`;
  if (several) {
    const LINK = "\\s*(?:,|&|\\+|/|-|–|\\band\\b|\\bto\\b|\\bthrough\\b)\\s*(?:and\\s+)?", PARTS = "(?:\\s+(morning|afternoon|evening|night)s?)?";
    const FULL = "(?:mon|tues|wednes|thurs|fri|satur|sun)days";
    const use = (list: string, step: string | undefined, p: string | undefined): string | null => {
      const n = step === undefined ? 1 : /^\d/.test(step) ? Number(step) : 2;
      if (n < 1 || n > LIMITS.every) return null;
      const found: number[] = [];
      let last = 0;
      for (const m of list.matchAll(new RegExp(days, "gi"))) {
        const day = weekdayOf(m[0]), before = found[found.length - 1];
        // "Mon to Thu" is every day from one to the other.
        if (before !== undefined && /[-–]|\b(?:to|through)\b/i.test(list.slice(last, m.index))) for (let d = (before + 1) % 7; d !== day; d = (d + 1) % 7) found.push(d);
        found.push(day);
        last = m.index + m[0].length;
      }
      on = onOf(found); every = n; repeat = "weekly";
      if (p) part = p.toLowerCase();
      return DAY;
    };
    void (cut(`\\b(?:(?:every|each)\\s+(?:(other|second|\\d{1,2})(?:nd|rd|th)?\\s+(?:weeks?\\s+(?:on\\s+)?)?)?|(?:every\\s+week|weekly)\\s+on\\s+)(${days}(?:${LINK}(?:(?:every|each)\\s+)?${days})+)${WORD_END}${PARTS}`, ([step, list = "", p]) => use(list, step, p))
      || cut(`\\b(?:on\\s+)?(${FULL}(?:${LINK}${FULL})+)${WORD_END}${PARTS}`, ([list = "", p]) => use(list, undefined, p))
      || cut(`\\b(?:(?:every|each)\\s+weekend|on\\s+weekends)${WORD_END}`, () => use("sat, sun", undefined, undefined)));
    // Monday to Friday, and all seven, are repeats by themselves.
    if (every === 1 && (on === "12345" || on === "0123456")) { repeat = on === "12345" ? "weekdays" : "daily"; on = ""; }
  }
  // Without a word that it comes back they are several days, and the form has one.
  while (cut(`\\b(?:every\\s+)?${days}(?:\\s*(?:,|&|\\+|/|-|–|\\band\\b|\\bto\\b|\\bthrough\\b)\\s*(?:and\\s+)?${days})+${WORD_END}`, (_, m) => {
    notes.push(`${ONE_DAY}, so “${m[0]}” stays in the title.`);
    return keep(m[0]);
  })) { /* each of them */ }

  // "The last Friday of the month" is a day. Schedule repeats on a date of the month and on no such day, so with "every" it is the next one.
  let soFar: number | null = null;
  cut(`\\b(?:(every|each|on)\\s+)?(?:the\\s+)?(first|second|third|fourth|last|1st|2nd|3rd|4th)\\s+(${WEEKDAY})\\s+(?:of|in)\\s+(the|this|each|every)\\s+month${WORD_END}`, ([before, which = "", weekday = "", of], m) => {
    const n = /^l/i.test(which) ? 0 : ["1", "2", "3", "4"].indexOf(which[0] ?? "") + 1 || ["first", "second", "third", "fourth"].indexOf(which.toLowerCase()) + 1;
    soFar = nthWeekday(n, weekdayOf(weekday), today);
    if (/^e/i.test(before ?? "") || /^e/i.test(of ?? "")) notes.push(`Schedule repeats on a date, not on “${spaced(m[0].replace(/^(?:every|each|on)\s+/i, ""))}”, so this is the next one only.`);
    return DAY;
  });

  // "On the 1st", "the 1st of every month": a day with no month. "The 3rd floor" is no day, so what follows has to end it.
  const nth = "(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)", ofMonth = `\\s+of(?:\\s+the\\s+month\\b|\\s*${CUT})`;
  const dayEnds = `(?=\\s*(?:$|[,.;!?${CUT}]|(?:at|for|from|with|in)\\b|@|\\d{1,2}(?:[:.]\\d\\d|\\s*[ap]\\.?m\\b)))`;
  // Repeats. A weekday in one ("every Tuesday") is put back for the day to be read from.
  const often = repeat !== "none";
  /** The weekday of "every Tuesday": where the line says when it starts too, the first of them from there on is its day. */
  let comesOn: number | null = null;
  cut(`\\bevery\\s+(?:\\d+\\s*)?(?:${HOUR}|${MIN})\\b`, (_, m) => keep(m[0]));
  if (!often && !cut(`\\b(?:(?:every|each)\\s+(?:weekday|workday|working\\s+day)|(?:on\\s+)?weekdays)${WORD_END}`, () => { repeat = "weekdays"; return CUT; })) {
    cut(`\\b(?:every|each)\\s+(?:(other|second|\\d{1,2})(?:nd|rd|th)?\\s+)?(?:(day|week|month|year)s?|(${WEEKDAY})s?)${WORD_END}`, ([n, unit, weekday]) => {
      const step = n === undefined ? 1 : /^\d/.test(n) ? Number(n) : 2;
      if (step < 1 || step > LIMITS.every) return null;
      repeat = unit?.toLowerCase() === "day" ? "daily" : unit?.toLowerCase() === "month" ? "monthly" : unit?.toLowerCase() === "year" ? "yearly" : "weekly";
      every = step;
      if (weekday) comesOn = weekdayOf(weekday);
      return weekday ? `on ${weekday}` : CUT;
    }) || cut(`\\b(?:on\\s+)?((?:mon|tues|wednes|thurs|fri|satur|sun)day)s${WORD_END}`, ([weekday = ""]) => { repeat = "weekly"; comesOn = weekdayOf(weekday); return weekday; })
      // "Rent every 31st", "every 1st of the month": the day is read below, as it is in "on the 31st".
      || cut(`\\b(?:every|each)\\s+(?:the\\s+)?(\\d{1,2}(?:st|nd|rd|th))(?:${ofMonth}|${dayEnds})`, ([n = ""]) => {
        if (nextDate(Number.parseInt(n, 10), today) === null) return null;
        repeat = "monthly";
        return ` on the ${n} of the month `;
      });
  }

  // "Every 25 December", "every Jan 1st": once a year on that date, which is read below.
  if (repeat === "none") cut(`\\b(?:every|each)\\s+(?=(?:\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTH})|(?:${MONTH})\\s+\\d{1,2}(?:st|nd|rd|th)?)${WORD_END})`, () => { repeat = "yearly"; return ""; });

  const dated = (weekday: string | undefined, date: string | undefined, month: string | undefined, year: string | undefined): DayRef | null => {
    if (!date || !month) return null;
    const found: DayRef = { on: "date", month: monthOf(month), date: Number(date), year: year ? Number(year) : null, weekday: weekday ? weekdayOf(weekday) : null };
    return dateFrom(found, today) === null ? null : found;
  };
  const ofDay = `(?:(${WEEKDAY}),?\\s+)?${BEFORE}(\\d{1,2})(?:(?:st|nd|rd|th)?\\s+(?:of\\s+)?|-)(${MONTH})${WORD_END}(?:(?:,?\\s+|-)(20\\d\\d)\\b(?!:))?`;
  const monthFirst = `(?:\\b(${WEEKDAY}),?\\s+)?\\b(${MONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\w:.]|\\s*[ap]\\.?m\\b|\\s*[-–]\\s*\\d)(?:,?\\s+(20\\d\\d)\\b(?!:))?`;
  const iso = `${BEFORE}(20\\d\\d)-(\\d\\d)-(\\d\\d)\\b`;
  // "5.3." and "5.3.2027" are the day first wherever they are written, and their last point tells them from 14.30. "5/3" goes by the
  // person, unless only one way round is a day; "24/7" and "1/2 day" are no dates.
  // Before a clock time "5.3 14:00" is one without its last point.
  const pointed = `${BEFORE}(\\d{1,2})\\.(\\d{1,2})(?:\\.(20\\d\\d\\b)?(?![\\d.])|(?=\\s+(?:at\\s+)?\\d{1,2}:\\d\\d\\b))`;
  // "02-01-2027" goes by the person as "02/01/2027" does. Without its year it is a stretch of numbers.
  const dashed = `(?:\\b(${WEEKDAY}),?\\s+)?${BEFORE}(\\d{1,2})-(\\d{1,2})-(20\\d\\d)(?![\\w-])`;
  const slashed = `(?:\\b(${WEEKDAY}),?\\s+)?${BEFORE}(?!24/7\\b)(\\d{1,2})/(\\d{1,2})(?:/(20\\d\\d|[23]\\d))?(?![\\w/])${UNITS}`;
  const dateOf = (d: string | undefined, m: string | undefined, year: string | undefined, weekday?: string): DayRef | null => dated(weekday, d, MONTH_INDEX[Number(m) - 1], year?.length === 2 ? `20${year}` : year);
  /** "5/2" one way round or the other: as this person writes it, unless a weekday beside it ("Fri 5/2") is right only for the other. */
  const slashedDay = (w: string | undefined, a: string | undefined, b: string | undefined, y: string | undefined): DayRef | null => {
    const ways = [dateOf(a, b, y, w), dateOf(b, a, y, w)].filter((x) => x !== null), [one = null, other] = dayFirst ? ways : ways.reverse();
    const right = (x: DayRef | null | undefined): boolean => x?.on === "date" && x.weekday === new Date(dateFrom(x, today) ?? 0).getDay();
    return other && right(other) && !right(one) ? other : one;
  };
  /** Reads a day after `before`, or gives up: dates first, then words for a day, then weekdays. */
  const cutDay = (before: string, put: string, set: (r: DayRef) => void): boolean => {
    const day = (r: DayRef | null): string | null => { if (!r) return null; set(r); return put; };
    const ofAnyMonth = (n: string | undefined): DayRef | null => (nextDate(Number(n), today) === null ? null : { on: "monthday", date: Number(n) });
    const word = (offset: number, said: string | undefined): string => { if (said) part = said.toLowerCase(); set({ on: "day", at: addDays(today, offset) }); return put; };
    return cut(`${before}${iso}`, (g) => { const at = dayFromKey(g.slice(0, 3).join("-")); return at === null ? null : day({ on: "day", at }); })
      || cut(`${before}${ofDay}`, ([w, d, mo, y]) => day(dated(w, d, mo, y)))
      || cut(`${before}${monthFirst}`, ([w, mo, d, y]) => day(dated(w, d, mo, y)))
      || (dayFirst !== undefined && (cut(`${before}${pointed}`, ([d, m, y]) => day(dateOf(d, m, y)))
        || cut(`${before}${dashed}`, ([w, a, b, y]) => day(slashedDay(w, a, b, y)))
        || cut(`${before}${slashed}`, ([w, a, b, y]) => day(slashedDay(w, a, b, y)))))
      || cut(`${before === ON ? "(?:\\b(?:on|starting|beginning|from)\\s+)+" : before}${nth}(?:${ofMonth})?${dayEnds}`, ([n]) => day(ofAnyMonth(n)))
      || cut(`${before}${nth}${ofMonth}`, ([n]) => day(ofAnyMonth(n)))
      // "Every month on the 15th pay the rent": what comes back every month names its day, whatever follows it.
      || (before === ON && repeat === "monthly" && cut(`\\bon\\s+${nth}${WORD_END}(?!\\s+(?:floor|level|street|avenue)\\b)`, ([n]) => day(ofAnyMonth(n))))
      || cut(`${before}(?:\\bthe\\s+)?\\bday\\s+after\\s+tomorrow${WORD_END}${PART}`, ([p]) => word(2, p))
      || cut(`${before}\\b(?:tomorrow|tmrw)${WORD_END}${PART}`, ([p]) => word(1, p))
      || cut(`${before}\\btonight${WORD_END}`, () => word(0, "evening"))
      || cut(`${before}\\bthis\\s+(morning|afternoon|evening)${WORD_END}`, ([p]) => word(0, p))
      || cut(`${before}\\btoday${WORD_END}`, () => word(0, undefined));
  };
  const cutWeekday = (before: string, put: string, set: (r: DayRef) => void): boolean => {
    const named = `${before}(?:\\b(next\\s+week)\\s+(?:on\\s+)?)?(?:\\b(this|next|coming)\\s+)?\\b(${WEEKDAY})${WORD_END}(?:\\s+(next\\s+week|this\\s+week)\\b)?${PART}`;
    // "Friday demo prep Tue 3pm": of several weekdays, the one said as a day ("on", "next") or beside a time is meant, else the last.
    let best = -1, score = -1;
    for (const m of text.matchAll(new RegExp(named, "gi"))) {
      const after = text.slice(m.index + m[0].length);
      if (/\blast\s*$/i.test(text.slice(0, m.index))) continue;
      const s = (/^\s*(?:on|starting|beginning|from|next|this|coming)\s/i.test(m[0]) ? 1 : 0) + (/^\s*(?:$|at\b|@|,?\s*\d)/i.test(after) ? 1 : 0);
      if (s >= score) { best = m.index; score = s; }
    }
    return best >= 0 && cut(named, ([weekBefore, which, weekday, weekAfter, p], m) => {
      if (m.index !== best || !weekday) return null;
      if (p) part = p.toLowerCase();
      set({ on: "weekday", weekday: weekdayOf(weekday), next: which?.toLowerCase() === "next", nextWeek: !!weekBefore || /^next/i.test(weekAfter ?? "") });
      return put;
    });
  };

  if (repeat !== "none" || /\b(?:daily|weekly|fortnightly|monthly|yearly|annually)\b/i.test(text)) {
    const to = "\\b(?:until|till?|through)\\s+", set = (r: DayRef) => { until = r; };
    const before = part;
    // "Until the end of March" is its last day, this year or the next.
    const monthEnd = cut(`${to}(?:the\\s+)?end\\s+of\\s+(?:(?:the|this)\\s+(month)|(${MONTH})(?:\\s+(20\\d\\d))?)${WORD_END}`, ([thisOne, month, year]) => {
      const t = new Date(today), m = thisOne || !month ? t.getMonth() : monthOf(month);
      set({ on: "day", at: new Date(year ? Number(year) : t.getFullYear() + (m < t.getMonth() ? 1 : 0), m + 1, 0).getTime() });
      return CUT;
    });
    if (!monthEnd && !cutDay(to, CUT, set)) cutWeekday(to, CUT, set);
    part = before;
  }
  let soon: number | null = null;
  const setDay = (r: DayRef) => { ref = r; };
  // "Every month on the last day" begins on a 31st: from there it is on the last day of every shorter month too.
  const lastOne = (monthly: boolean): boolean => cut(`\\b(?:on\\s+)?(?:the\\s+)?last\\s+day(${ofMonth})?${WORD_END}`, ([of]) => {
    if (!of && !monthly) return null;
    const t = new Date(today), end = new Date(t.getFullYear(), t.getMonth() + 1, 0).getTime();
    soFar = monthly ? nextDate(31, today) : end;
    if (soFar !== null && soFar !== end) notes.push(`An event on the last day of every month begins in a month of 31 days, so the first one is ${daySaid(soFar, now)}.`);
    return DAY;
  });
  // "A week from Friday", "6 weeks from today", "2 weeks from 5 January": counted from that day, which alone would be the wrong one.
  if (soFar === null) cut(`(?<!\\bfor\\s+(?:about\\s+)?)(?:\\b(?:in|on)\\s+)?${BEFORE}\\b(\\d{1,3}|an?|${HOUR_WORD})\\s+(days?|weeks?|fortnights?|months?)\\s+from\\s+(now|today|tomorrow|tmrw|(?:(?:this|next)\\s+)?(?:${WEEKDAY})|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTH})|(?:${MONTH})\\s+\\d{1,2}(?:st|nd|rd|th)?)${WORD_END}${PART}`, ([n = "", unit = "", from = "", p]) => {
    const base = /^now$/i.test(from) ? today : readLine(from, { now, weekStart, names: [] }).day, many = NUMBER[n.toLowerCase()] ?? hourOf(n);
    if (base === null || many < 1) return null;
    soFar = /^m/i.test(unit) ? addMonths(base, many) : addDays(base, many * (/^d/i.test(unit) ? 1 : /^w/i.test(unit) ? 7 : 14));
    if (p) part = p.toLowerCase();
    return DAY;
  });
  // "Friday week" is the one after this Friday, and "Tuesday in 2 weeks" the Tuesday nearest to then.
  if (soFar === null && repeat === "none") cut(`${ON}\\b(${WEEKDAY})\\s+(?:week(?=\\s*(?:$|[,.;!?]|at\\b|@|noon\\b|\\d))|in\\s+(\\d{1,2}|an?|${HOUR_WORD})\\s+weeks?)${WORD_END}`, ([weekday = "", n]) => {
    const many = n === undefined ? 0 : NUMBER[n.toLowerCase()] ?? hourOf(n);
    soFar = n === undefined ? addDays(weekdayFrom(weekdayOf(weekday), today), 7) : many < 1 ? null : weekdayFrom(weekdayOf(weekday), addDays(today, many * 7 - 3));
    return soFar === null ? null : DAY;
  });
  if (soFar === null) lastOne((repeat as Repeat) === "monthly" || /\bmonthly\b/i.test(text));
  if (soFar !== null) setDay({ on: "day", at: soFar });
  // Beside the weekdays it repeats on, another one is the day only where the line says that it starts then.
  if (soFar !== null) { /* it is that day */ } else if (cutDay(ON, DAY, setDay)) {
    if (comesOn !== null) cut(`\\b(?:on\\s+)?(${WEEKDAY})${WORD_END}`, ([word = ""]) => (weekdayOf(word) === comesOn ? CUT : null));
  } else if (!cutWeekday(often ? "(?:\\b(?:starting|beginning|from)\\s+(?:on\\s+)?)" : ON, DAY, setDay) && !often) {
    // "In 1h30", "in 1 hour 30 min" and "in an hour and a half" are one length.
    cut(`\\bin\\s+(?:(\\d{1,2})h(\\d{2})|(\\d{1,3}(?:\\.\\d{1,2})?|an?|two|three|half\\s+an)\\s*(?:(${HOUR})(?:\\s*(?:and\\s+)?(\\d{1,2})\\s*(?:${MIN})|(\\s+and\\s+a\\s+half))?|(${MIN}|days?|weeks?|fortnights?|months?)(?:(?:['’]s?)?\\s+time\\b)?))(?![\\w'’])(?!\\s+(?:to|of)\\b)`, ([clockHours, clockMinutes, n = clockHours ?? "", hours, more = clockMinutes, plusHalf, unit = ""]) => {
      const half = /^half/i.test(n), u = unit.toLowerCase();
      const many = half ? 0.5 : count(n);
      if (/^(?:d|w|f|mo)/.test(u)) {
        if (!Number.isInteger(many)) return null;
        ref = { on: "day", at: u.startsWith("mo") ? addMonths(today, many) : addDays(today, many * (u.startsWith("w") ? 7 : u.startsWith("f") ? 14 : 1)) };
        return DAY;
      }
      const minutes = many * (hours ?? clockHours ? 60 : 1) + Number(more ?? 0) + (plusHalf ? 30 : 0);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes >= DAY_MINUTES) return null;
      soon = Math.ceil(now / MINUTE) * MINUTE + minutes * MINUTE;
      return DAY;
    });
  }
  cut("\\bin\\s+the\\s+(morning|afternoon|evening)\\b", ([p]) => { if (p) part = p.toLowerCase(); return CUT; });

  // Times: a stretch first, then a length, then a time alone.
  let start: number | null = null, length: number | null = null, ends = false;
  if (soon !== null) { start = minuteOfDay(soon); ref = { on: "day", at: startOfDay(soon) }; }
  const said = `(${DAY}\\s*)?(?:\\b(from|at)\\s+|(@)\\s*)?${BEFORE}`;
  if (start === null) {
    cut(`${said}${TIME}\\s*(?:-|–|—|\\bto\\b|\\btill?\\b|\\buntil\\b)\\s*${TIME}${UNITS}(\\s*${DAY})?`, (g) => {
      const [dayBefore, word, sign] = g, a = clockOf(g.slice(3, 8)), b = clockOf(g.slice(8, 13));
      if (!a || !b || !(a.sure || b.sure || word || sign || dayBefore || g[13])) return null;
      const range = rangeOf(part || b.half ? a : atMeal(a, text), b, part);
      if (!range) return null;
      start = range.start; length = range.length; ends = true;
      return (dayBefore || g[13]) ? DAY : CUT;
    });
  }
  if (length === null) {
    const lasting = (minutes: number): string | null => {
      if (!Number.isInteger(minutes) || minutes < LIMITS.minMinutes || minutes >= DAY_MINUTES) return null;
      length = minutes;
      return CUT;
    };
    // "15h" is how other languages write a time of day, so neither it nor "15h30" is read as fifteen hours.
    const lead = "(?:\\bfor\\s+(?:about\\s+)?)?";
    const NOT_A_CLOCK = "(?!(?:1[3-9]|2\\d)h(?:\\d\\d)?\\b)";
    void (cut(`${lead}${BEFORE}${NOT_A_CLOCK}(\\d{1,2})h(\\d{2})\\b`, ([h, m]) => lasting(Number(h) * 60 + Number(m)))
      || cut(`${lead}\\b(?:an|one|1)\\s+hour\\s+and\\s+a\\s+half\\b`, () => lasting(90))
      || cut(`${lead}\\bhalf(?:\\s+an|-an)?[\\s-]+hour\\b`, () => lasting(30))
      || cut(`${lead}${BEFORE}${NOT_A_CLOCK}(\\d{1,2}(?:\\.\\d{1,2})?|one|two|three|four|an)\\s*-?\\s*(?:${HOUR})\\b(?:\\s*(?:and\\s+)?(\\d{1,2})\\s*-?\\s*(?:${MIN}|m)\\b)?`, ([h = "", m]) => lasting(Math.round(count(h) * 60) + Number(m ?? 0)))
      || cut(`${lead}${BEFORE}(\\d{1,3})\\s*-?\\s*(?:${MIN})\\b`, ([m]) => lasting(Number(m)))
      || cut(`${lead}${BEFORE}(\\d{1,2})m\\b`, ([m]) => lasting(Number(m))));
  }
  if (start === null) {
    cut(`${said}${TIME}${UNITS}`, (g, m) => {
      const [dayBefore, word, sign] = g, c = clockOf(g.slice(3, 8));
      // Beside a day "12.30" is a time, and so is a bare hour that ends the line: "Coffee Mon 10".
      const after = text.slice(m.index + m[0].length), beside = g[4] === "." ? !!dayBefore || new RegExp(`^\\s*${DAY}`).test(after) : !!dayBefore && new RegExp(`^[\\s,.${CUT}]*$`).test(after);
      // "Tonight 9 movie" and "Friday night 8 dinner": an hour of that evening, with what it is after it.
      const ofEvening = !!dayBefore && (part === "evening" || part === "night") && !!c && !g[4] && c.hour >= 5 && c.hour < 12 && AFTER_HOUR.test(after);
      if (!c || !(c.sure || sign || beside || ofEvening || word?.toLowerCase() === "at")) return null;
      start = readings(part ? c : atMeal(c, text), part)[0] ?? null;
      return dayBefore ? DAY : CUT;
    });
  }
  // The time was another one, so the words stay as they were typed.
  if (spoken) text = text.replace(spoken.put, () => keep(spoken.was));
  if (start === null && part !== null) {
    start = PART_AT[part] ?? null;
    // "Drinks tonight" at 9:46 PM is later this evening, not at 6.
    const named = ref as DayRef | null, soonest = nextHalfHour(now);
    if (start !== null && named?.on === "day" && named.at === today && atMinute(today, start) <= now && soonest < (PART_ENDS[part] ?? 0)) start = soonest;
  }

  // "Daily standup" keeps its word and "Standup daily" does not: either way it repeats.
  if (repeat === "none") {
    cut(`\\b(daily|weekly|fortnightly|monthly|yearly|annually)${WORD_END}`, ([word = ""], m) => {
      const w = word.toLowerCase(), after = text.slice(m.index + m[0].length);
      repeat = w === "daily" ? "daily" : w === "monthly" ? "monthly" : w === "yearly" || w === "annually" ? "yearly" : "weekly";
      every = w === "fortnightly" ? 2 : 1;
      return new RegExp(`^\\s*(?:$|[${DAY}${CUT},]|(?:at|on|for|from|with|starting)\\b)`, "i").test(after) ? CUT : m[0];
    });
  }

  // "Every day for 2 weeks" ends with them. "Every month for 2 days" is how long each one lasts, and stays in the title.
  let spans: { many: number; unit: number } | null = null;
  if (repeat !== "none" && until === null) cut(`\\bfor\\s+(?:the\\s+next|(?:the\\s+)?(?:next\\s+)?(\\d{1,3}|an?|${HOUR_WORD}))\\s+(day|week|month|year)s?${WORD_END}`, ([n = "one", unit = ""]) => {
    const size = ["day", "week", "month", "year"].indexOf(unit.toLowerCase()), many = NUMBER[n.toLowerCase()] ?? hourOf(n);
    const step = repeat === "yearly" ? 3 : repeat === "monthly" ? 2 : repeat === "weekly" ? 1 : 0;
    if (many < 1 || size < step || (size === step && many <= every)) return null;
    spans = { many, unit: size };
    return CUT;
  });

  // Which day, now that the time is known: the next one still ahead.
  let day: number | null = null;
  // TypeScript cannot see the assignments made inside `cut`.
  const chosen = ref as DayRef | null, partSaid = part as string | null;
  // "Tonight at 12" and "Friday night at 1" are on the next day, unless that night is the one going on.
  const nightOf = (day: number): number => chosen !== null && (partSaid === "evening" || partSaid === "night") && start !== null && start < NIGHT_ENDS
    && !(day === today && atMinute(day, start) > now) ? addDays(day, 1) : day;
  const passed = (day: number) => start !== null && atMinute(nightOf(day), start) <= now;
  if (chosen === null) {
    if (start !== null) {
      day = passed(today) ? addDays(today, 1) : today;
      if ((repeat as Repeat) === "weekdays") while (isWeekend(day)) day = addDays(day, 1);
    }
  } else if (chosen.on === "day") day = chosen.at;
  else if (chosen.on === "date") {
    day = dateFrom(chosen, today);
    if (day !== null && chosen.weekday !== null && new Date(day).getDay() !== chosen.weekday) notes.push(`The weekday and the date do not match, so the date was used: ${daySaid(day, now)}.`);
  } else if (chosen.on === "monthday") {
    day = nextDate(chosen.date, today);
    if (day !== null && passed(day)) day = nextDate(chosen.date, addDays(today, 1));
  } else if (chosen.nextWeek) day = weekdayFrom(chosen.weekday, addDays(startOfWeek(now, weekStart), 7));
  else {
    day = weekdayFrom(chosen.weekday, chosen.next ? addDays(today, 1) : today);
    if (passed(day)) day = addDays(day, 7);
    if (chosen.next && startOfWeek(day, weekStart) === startOfWeek(now, weekStart)) notes.push(`“Next ${longDay.format(day)}” is read as the first one coming. For the one after, type its date.`);
  }
  // Midnight of today is over the whole day long: "31 Dec midnight", typed that day, is the one still to come.
  if (day === today && nightOf(day) === today && start === 0 && chosen !== null && repeat === "none") day = addDays(day, 1);
  const unread = chosen === null && start !== null ? (UNREAD.exec(text) ?? OTHER_DAY.exec(text))?.[0] : undefined;
  if (unread) notes.push(`“${unread}” ${NO_DAY}`);
  if (day !== null && day < today) notes.push("That day has already passed.");
  else if (day !== null && passed(day)) notes.push("That time has already passed today.");
  if (often) {
    // The first of its days from there on that is still ahead.
    const is = repeat === "daily" ? "0123456" : repeat === "weekdays" ? "12345" : on, from = day ?? today;
    for (day = Math.max(from, today); !is.includes(String(new Date(day).getDay())) || passed(day);) day = addDays(day, 1);
    // "Every Fri night at 1" is on the days after them.
    if (on && (partSaid === "evening" || partSaid === "night") && start !== null && start < NIGHT_ENDS) { day = addDays(day, 1); on = onOf([...on].map((d) => (Number(d) + 1) % 7)); }
  } else if (day !== null) {
    if (comesOn !== null && chosen !== null && chosen.on !== "weekday") while (new Date(day).getDay() !== comesOn) day = addDays(day, 1);
    // "Every weekday from 2 January" begins on the Monday after that Saturday.
    if (repeat === "weekdays") while (isWeekend(day)) day = addDays(day, 1);
    day = nightOf(day);
  }
  const first = day ?? today, last = until as DayRef | null;
  const span = spans as { many: number; unit: number } | null;
  const spanEnd = span && addDays(span.unit > 1 ? addMonths(first, span.many * (span.unit === 3 ? 12 : 1)) : addDays(first, span.many * (span.unit === 1 ? 7 : 1)), -1);
  const ending = last === null ? spanEnd : last.on === "day" ? last.at : last.on === "date" ? dateFrom(last, first) : last.on === "monthday" ? nextDate(last.date, first) : weekdayFrom(last.weekday, first);

  const title = titleOf(text, kept);
  // Today the form starts at the next half hour, and a meal at its own time while that is ahead.
  const soonest = Math.min(LAST_START, nextHalfHour(now)), meal = MEALS.find(([word]) => word.test(title))?.[1];
  const opens = start !== null || (chosen === null && !often) || day === null || day < today ? undefined : day > today ? meal ?? DAY_OPENS : Math.max(soonest, meal ?? 0);
  return {
    title, day, dayNamed: chosen !== null || often, start, ...(opens === undefined ? {} : { opens }), length, ends, people: taken.people, repeat, ...(on ? { on } : {}), every,
    until: ending !== null && (repeat as Repeat) !== "none" ? dayKey(ending) : "", ...(remind ? { remind } : {}), notes,
  };
}

/** What is left once the parts are cut out, without the small words that led to them ("Lunch at", "and"). */
function titleOf(text: string, kept: string[]): string {
  const pieces = text.split(new RegExp(`[${DAY}${CUT}]`));
  const JOIN = "at|on|by|from|for|starting|beginning|until|and|in";
  return spaced(pieces.map((p, i) => {
    let s = p.trim();
    if (i < pieces.length - 1) s = s.replace(new RegExp(`(?:^|\\s+)(?:(?:${JOIN})(?:\\s+|$))+$`, "i"), "").replace(/[\s,;:@–—-]+$/, "");
    if (i > 0) s = s.replace(/^[\s,;:.–—-]+/, "").replace(/^and\s+/i, "");
    return new RegExp(`^(?:${JOIN})$`, "i").test(s) && pieces.length > 1 ? "" : s;
  }).join(" ").replace(/[\uE100-\uF8FF]/g, (c) => kept[c.charCodeAt(0) - KEEP] ?? ""));
}

/** The form's draft with what was typed put into it: anything the line does not say stays as the form would start. */
export function typedDraft(base: Draft, t: Typed): Draft {
  let day = t.day ?? dayFromKey(base.date);
  const from = t.start ?? t.opens ?? minuteOfInput(base.start), to = minuteOfInput(base.end);
  if (day === null || from === null || to === null) return { ...base, title: t.title };
  if (t.day === null && t.repeat === "weekdays") while (isWeekend(day)) day = addDays(day, 1);
  const usual = minutesUntil(minuteOfInput(base.start) ?? 0, to) || 60;
  // On the day clocks go forward a time can be missing: the form then starts at the one the clock shows instead.
  const start = minuteOfDay(atMinute(day, from));
  const end = (start + (t.length ?? usual)) % DAY_MINUTES;
  const at = (minute: number) => timeInput(new Date(2000, 0, 1, 0, minute).getTime());
  return {
    ...base, title: t.title, date: dayKey(day), start: at(start), end: at(end), people: t.people.join(", "),
    repeat: t.repeat, on: t.on ?? "", every: String(t.every), until: t.until, ...(t.last === undefined ? {} : { lastDay: dayKey(t.last) }), ...(t.remind ? { remind: t.remind } : {}),
  };
}

export interface Chip { icon: string; text: string }

/** How often it comes back: "Every week, until Feb 8", or nothing for something that happens once. */
export function repeatSaid(t: Pick<Typed, "repeat" | "on" | "every" | "until">, now: number): string {
  if (t.repeat === "none") return "";
  const unit = REPEAT_UNIT[t.repeat], until = dayFromKey(t.until);
  return `${t.on ? everySaid(t.on, t.every) : unit && t.every > 1 ? `Every ${t.every} ${unit}s` : REPEAT_LABEL[t.repeat]}${until === null ? "" : `, until ${daySaid(until, now)}`}`;
}

/** What was understood, one short piece each, in the order day, time, length, people, repeat. */
export function chipsOf(t: Typed, now: number, hour12: boolean): Chip[] {
  const chips: Chip[] = [];
  // Any ordinary day tells a clock time: the real one may be a day on which clocks change.
  const at = (minute: number) => new Date(2001, 0, 1, 0, minute).getTime();
  if (t.day !== null && (t.dayNamed || t.last !== undefined)) chips.push({ icon: "cal", text: `${daySaid(t.day, now)}${t.last === undefined ? "" : t.last > t.day ? ` to ${daySaid(t.last, now)}` : ", all day"}` });
  if (t.start !== null) chips.push({ icon: "clock", text: t.ends && t.length !== null ? rangeLabel(at(t.start), at(t.start + t.length), hour12) : clock(at(t.start), hour12) });
  if (t.length !== null && !t.ends) chips.push({ icon: "clock", text: lengthSaid(t.length) });
  if (t.people.length) chips.push({ icon: "users", text: `With ${listed(t.people)}` });
  const often = repeatSaid(t, now);
  if (often) chips.push({ icon: "sync", text: often });
  if (t.remind) chips.push({ icon: "bell", text: remindChip(t.remind) });
  return chips;
}

function lengthSaid(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return [h ? `${h} hr` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
}

/** Said when nothing but a title was found. */
export const NOTHING_FOUND = "No day, time, length, person or repeat was recognised, so every word goes in the title. Only English words are read.";

/** When the form would open, in full, so that a guess is never hidden: "Opens as Thu, Feb 8, 9:30 – 9:45 AM." */
export function opensAs(d: Draft, now: number, hour12: boolean): string { const when = whenOf(d, now, hour12); return when && `Opens as ${when}.`; }
/** When a draft is, in words: "Thu, Feb 8, 9:30 – 9:45 AM". */
export function whenOf(d: Draft, now: number, hour12: boolean): string {
  const day = dayFromKey(d.date), from = minuteOfInput(d.start), to = minuteOfInput(d.end), last = d.lastDay ? dayFromKey(d.lastDay) : null;
  if (day !== null && last !== null) return `${daySaid(day, now)}${last > day ? ` to ${daySaid(last, now)}` : ""}, all day`;
  if (day === null || from === null || to === null) return "";
  const start = atMinute(day, from), end = atMinute(to > from ? day : addDays(day, 1), to);
  return `${daySaid(day, now)}, ${rangeLabel(start, end, hour12)}${to > from ? "" : " the next day"}`;
}
