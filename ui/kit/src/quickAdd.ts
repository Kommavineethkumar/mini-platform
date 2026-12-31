// "Quick add": one typed sentence read as something to make. "lunch with Sam tomorrow 1pm" is an event, "remind me to call mum
// at 5pm" a reminder, "send invoice by friday" a board task with its day, "focus 25 min on the report" a focus block.
// Pure: no signals, no DOM, no model. The shell's frame/palette/quickAdd.ts turns the answer into launcher rows and into each action's
// input; a widget's one-line box takes only the day of a line (`dayInLine`).
//
// The reading of days and times follows the Schedule app's own line (apps/schedule/src/typeEvent.ts): every part that is
// understood is cut out and what is left is the title; where words can mean more than one time the next one ahead is taken;
// a clock hour with neither AM nor PM is read between 7 AM and 6:59 PM. The row always says in full what was understood, so a
// guess is never hidden. Two things are stricter here, because this is a search field first: a time alone ("10:15", "noon")
// needs something beside it that makes it one, and a sentence that asks a question is never something to make.
//
// Days and times are the device's own: days are local midnights stepped by date and never by 24 hours, so a clock change moves
// nothing. English words only, for now; anything else is simply not read.
import { type Repeats, WEEKDAYS, WEEKEND, readDays } from "@mini/types/reminderDays";

export type DateOrder = "dmy" | "mdy";
export interface Reading {
  now: number;
  /** Which number of "3/4" is the day: the person's own way of writing dates (`dateOrder`). */
  order: DateOrder;
}

export interface QuickEvent {
  kind: "event"; title: string; start: number; end: number;
  /** The line did not say a time: `start` is only where a form would begin. */
  needsTime: boolean;
  /** The line began with a word that says it is one ("event …", "schedule …"). */
  said: boolean;
  place: string;
  /** An https link in the line. */
  link: string;
  /** What the person should know about how it was read, in sentences. */
  notes: string[];
}
/** `days`: only on these days of the week, 0 is Sunday. */
/** `repeats`: from its moment on, every month or year, on that `day` of the month (the 31st is the last day of each). */
export type QuickRepeat = { every: string } | { daily: string; days?: number[] } | { repeats: Repeats; day: number };
/** `minutes`: a timer, which is that long from the moment it is started, to the second. */
export interface QuickReminder { kind: "reminder"; title: string; at: number; needsTime: boolean; repeat: QuickRepeat | null; notes: string[]; minutes?: number }
/** `due`: the start of that day. */
/** `who`: the teammate it is for (frame/palette/people.ts). */
export interface QuickTask { kind: "task"; title: string; due: number | null; notes: string[]; who?: { id: string; name: string } }
export interface QuickFocus { kind: "focus"; title: string; minutes: number; notes: string[] }
export type QuickAdd = QuickEvent | QuickReminder | QuickTask | QuickFocus;

/** Longer than this is text to keep, not a sentence to read. */
export const QUICK_MAX = 300;
/** How long an event lasts when the line does not say. */
export const EVENT_MINUTES = 60;
export const FOCUS_LIMITS = { min: 15, max: 180, usual: 25 };
const EVENT_LEAST = 5;
const MINUTE = 60_000, DAY_MINUTES = 1440;
/** The longest a reminder can wait between one time and the next, in minutes. */
const EVERY_MOST = 7 * DAY_MINUTES;
/** Schedule takes an event within a year. */
const AHEAD_DAYS = 365;

// ---------------------------------------------------------------- days

export const startOfDay = (t: number): number => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
export const addDays = (t: number, n: number): number => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime(); };
/** The same day `n` months on, or the last day of a month that has no such day. */
const addMonths = (t: number, n: number): number => { const d = new Date(t), last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0); return new Date(last.getFullYear(), last.getMonth(), Math.min(d.getDate(), last.getDate())).getTime(); };
/** That clock time on that day. One that a clock change skips is the time the clock shows instead. */
export const atMinute = (day: number, minute: number): number => { const d = new Date(day); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, minute).getTime(); };
/** The next full hour as the clock there shows it, at least a minute away: in India half past the hour of UTC. */
export const nextHour = (now: number): number => { const t = now + MINUTE, hour = 60 * MINUTE, apart = (new Date(t).getTimezoneOffset() * MINUTE) % hour; return Math.ceil((t - apart) / hour) * hour + apart; };
const realDay = (y: number, month: number, date: number): number | null => {
  const d = new Date(y, month, date);
  return d.getMonth() === month && d.getDate() === date ? d.getTime() : null;
};

/** Which number of a date comes first where the person is. A year-first locale writes the month before the day. */
export function dateOrder(locale?: string): DateOrder {
  try {
    const parts = new Intl.DateTimeFormat(locale, { day: "numeric", month: "numeric", year: "numeric" }).formatToParts(new Date(2001, 1, 3)).map((p) => p.type);
    return parts.indexOf("day") < parts.indexOf("month") ? "dmy" : "mdy";
  } catch { return "dmy"; }
}

// ---------------------------------------------------------------- words

// Private-use characters stand for what was cut out: a day, anything else, and words set aside.
const DAY = "\uE000", CUT = "\uE001", KEEP = 0xe100;
const PRIVATE = /[\uE000-\uF8FF]/g;
const MARK = `[${DAY}${CUT}]`;

const WEEKDAY = "mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?";
const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const PART = "(?:\\s+(morning|afternoon|evening|night))?";
/** Not the start of a possessive or a longer word: "Friday's plan" is a title. */
const WORD_END = "(?![\\w'’-])";
const BEFORE = "(?<![\\w:.,/$€£#+-])";
const HOUR = "h|hrs?|hours?", MIN = "m|mins?|minutes?";
const TIME = "(?:(\\d{1,2})(?:([:.])(\\d{2}))?(?:\\s*([ap])\\.?m\\b\\.?|\\s*(o['’]?clock)\\b)?|(noon|midday|midnight)\\b)(?![\\w:%/]|[.,]\\d)";
/** What may come after a bare hour ("at 5") for it to be one. "Look at 3 files" is not three o'clock. */
const HOUR_ENDS = new RegExp(`^\\s*(?:$|[,;.!?]|${MARK}|(?:for|with|in|at|on|to|and|about|today|tonight|tomorrow|tmrw|this|next|every|${WEEKDAY})\\b)`, "i");
const DURATION = `(?:(half(?:\\s+an|-an|\\s+a)?[\\s-]+hour|(?:an|one|1)\\s+hour\\s+and\\s+a\\s+half)\\b|(\\d{1,2})h(\\d{2})\\b|(\\d{1,3}(?:\\.\\d{1,2})?|an?|one|two|three|four)\\s*-?\\s*(?:(${HOUR})|(${MIN}))\\b(?:\\s*(?:and\\s+)?(\\d{1,2})\\s*-?\\s*(?:${MIN})\\b)?)`;
const DURATION_GROUPS = 6;

const DAY_INDEX = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTH_INDEX = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const weekdayOf = (word: string): number => DAY_INDEX.indexOf(word.slice(0, 3).toLowerCase());
const monthOf = (word: string): number => MONTH_INDEX.indexOf(word.slice(0, 3).toLowerCase());
const NUMBER: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 };
const count = (word: string): number => NUMBER[word.toLowerCase()] ?? Number(word);
/** When a part of the day is, where no clock time says it; nine in the morning for a day alone. */
const partAt = (part: string | null): number => (part === "afternoon" ? 14 : part === "evening" ? 18 : part === "night" ? 20 : 9) * 60;
/** The hours up to here belong to the night before them. */
const NIGHT_ENDS = 4 * 60;
type Groups = (string | undefined)[];

/** Minutes said by the groups of `DURATION`, or null when they are not a whole number of them. */
function minutesOf([half, h, hm, n, hours, , more]: Groups): number | null {
  if (half) return /^half/i.test(half) ? 30 : 90;
  const minutes = h !== undefined ? Number(h) * 60 + Number(hm) : Math.round(count(n ?? "") * (hours ? 60 : 1)) + Number(more ?? 0);
  return Number.isInteger(minutes) && minutes > 0 ? minutes : null;
}

interface Clock { hour: number; minute: number; half: string | null; exact: boolean; /** It could not be anything but a time. */ sure: boolean; colon: boolean; word: boolean }
function clockOf([h, point, m, half, oclock, word]: Groups): Clock | null {
  if (word) return { hour: word.toLowerCase() === "midnight" ? 0 : 12, minute: 0, half: null, exact: true, sure: false, colon: false, word: true };
  if (h === undefined) return null;
  const hour = Number(h), minute = m === undefined ? 0 : Number(m);
  if (minute > 59 || hour > 23) return null;
  if (half) return hour < 1 || hour > 12 ? null : { hour, minute, half: half.toLowerCase(), exact: false, sure: true, colon: point === ":", word: false };
  return { hour, minute, half: null, exact: hour === 0 || hour > 12 || (h.length === 2 && h.startsWith("0")), sure: !!oclock, colon: point === ":", word: false };
}

/** Every minute of the day a clock time may mean, the likeliest first. */
function readings(c: Clock, part: string | null): number[] {
  if (c.exact) return [c.hour * 60 + c.minute];
  const early = (c.hour % 12) * 60 + c.minute, late = early + 720;
  if (c.half) return [c.half === "a" ? early : late];
  if (part) return part === "morning" ? [early, late] : [late, early];
  return c.hour >= 7 && c.hour < 12 ? [early, late] : [late, early];
}

/** Start and length of "3-4pm": the shortest stretch the two times can mean, keeping what each side says. */
function rangeOf(a: Clock, b: Clock, part: string | null): { start: number; length: number } | null {
  const starts = b.half && !a.half ? readings(a, null) : readings(a, part).slice(0, 1);
  const all = starts.flatMap((start) => readings(b, null).map((end) => ({ start, length: (end - start + DAY_MINUTES) % DAY_MINUTES }))).filter((x) => x.length > 0);
  return all.reduce<{ start: number; length: number } | null>((best, x) => (!best || x.length < best.length ? x : best), null);
}

type DayRef = { on: "day"; at: number } | { on: "weekday"; weekday: number; next: boolean; nextWeek: boolean } | { on: "date"; month: number; date: number; year: number | null };

/** What a line says about when, and the line with those words cut out of it. */
interface When {
  text: string;
  kept: string[];
  day: DayRef | null;
  /** The line itself names the day, with one of these words before it. */
  dayLead: string;
  /** Minutes after midnight, the likeliest first; empty when no clock time was said. */
  clocks: number[];
  length: number | null;
  /** The length came from an end time ("3-4pm"). */
  ends: boolean;
  part: string | null;
  tonight: boolean;
  /** "in 20 minutes": that moment. */
  soon: number | null;
  repeat: QuickRepeat | "other" | null;
  /** "Every week", "every month on the 5th": what it is counted from is read with the days. */
  cycle: "week" | Repeats | null;
  monthDay: number | null;
  /** A weekday said beside a date, to compare with it. */
  weekday: number | null;
}

/** What each kind lets the reader cut. `explicit`: the line began with a word that says what it is. */
interface Rules { explicit: boolean; length: boolean; clock: boolean; relative: "anywhere" | "edge" | "days"; repeat: boolean }

function readWhen(line: string, { now, order }: Reading, rules: Rules): When {
  const today = startOfDay(now);
  const out: When = { text: line, kept: [], day: null, dayLead: "", clocks: [], length: null, ends: false, part: null, tonight: false, soon: null, repeat: null, cycle: null, monthDay: null, weekday: null };
  /** Cuts out the first match `use` accepts; `use` answers what goes in its place, or null to look further. */
  const cut = (pattern: string, use: (g: Groups, m: RegExpExecArray) => string | null): boolean => {
    const re = new RegExp(pattern, "gi");
    for (let m = re.exec(out.text); m; m = re.exec(out.text)) {
      if (m[0] === "") { re.lastIndex++; continue; }
      const put = use(m.slice(1), m);
      if (put === null) continue;
      out.text = out.text.slice(0, m.index) + put + out.text.slice(m.index + m[0].length);
      return true;
    }
    return false;
  };
  const after = (m: RegExpExecArray): string => out.text.slice(m.index + m[0].length);
  const keep = (words: string): string => { out.kept.push(words); return String.fromCharCode(KEEP + out.kept.length - 1); };

  // An address holds numbers that are no time.
  while (cut("\\bhttps?:\\/\\/\\S+", (_, m) => keep(m[0]))) { /* each of them */ }
  // "half past 3", "quarter to 5": the same times in figures.
  while (cut("\\b(half|quarter)\\s+(past|to)\\s+(\\d{1,2})\\b", ([how = "", side, h]) => {
    const hour = Number(h), to = side?.toLowerCase() === "to";
    if (hour < 1 || hour > 12 || (to && /^half/i.test(how))) return null;
    return `${to ? `${hour === 1 ? 12 : hour - 1}:45` : `${hour}:${/^half/i.test(how) ? "30" : "15"}`} o'clock`;
  })) { /* each of them */ }

  // "At 17h30", "at 0530", "at 1730 hours": the clock with all its hours, so nothing about it is a guess.
  if (rules.explicit) while (cut("(\\bat\\s+|@\\s*)(?:([01]?\\d|2[0-3])\\s?h([0-5]\\d)?|([01]\\d|2[0-3])([0-5]\\d)(?:\\s*(?:h|hrs|hours))?)(?![\\w:.-])", ([lead, h, m = "00", h4, m4], all) =>
    (h4 === undefined || HOUR_ENDS.test(after(all)) ? `${lead}${(h ?? h4 ?? "").padStart(2, "0")}:${m4 ?? m}` : null))) { /* each of them */ }

  if (rules.repeat) {
    const on = (days: readonly number[], part?: string) => { out.repeat = { daily: "", days: [...days] }; if (part) out.part = part.toLowerCase(); return CUT; };
    const PART = "(?:\\s+(morning|afternoon|evening|night)s?)?", ONE = `(?:${WEEKDAY})s?`;
    // "every weekday", "on weekends", "every Mon to Fri", "every Monday and Thursday evening". "On Monday" is one day, "on Mondays" is each.
    cut(`\\b(?:every|each|on)\\s+(weekday|weekend)(s?)${PART}${WORD_END}`, ([kind, many, part], m) => (many || !/^on/i.test(m[0]) ? on(/^weekday/i.test(kind ?? "") ? WEEKDAYS : WEEKEND, part) : null))
      || cut(`\\b(?:every|each)\\s+(${WEEKDAY})\\s*(?:-|–|to|through)\\s*(${WEEKDAY})${PART}${WORD_END}`, ([from = "", to = "", part]) => {
        const a = weekdayOf(from), b = weekdayOf(to);
        return on(Array.from({ length: ((b - a + 7) % 7) + 1 }, (_, i) => (a + i) % 7), part);
      })
      || cut(`\\b(every|each|on)\\s+(${ONE}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*)(?:every\\s+)?${ONE})*)${PART}${WORD_END}`, ([lead = "", list = "", part]) => {
        const named = list.split(/[^a-z]+/i).filter((w) => w && !/^(?:and|every)$/i.test(w));
        return /^on$/i.test(lead) && !named.every((w) => /days$/i.test(w)) ? null : on(named.map(weekdayOf), part);
      });
    if (!out.repeat) cut(`\\bevery\\s+(?:(\\d{1,3}|other)\\s*)?(?:(${HOUR})|(${MIN})|(days?))${WORD_END}`, ([n, h, m]) => {
      const many = n === undefined ? 1 : /^other$/i.test(n) ? 2 : Number(n);
      if (many < 1) return null;
      if (many * (h ? 60 : m ? 1 : DAY_MINUTES) > EVERY_MOST) { out.repeat = "other"; return CUT; }
      out.repeat = !h && !m && many === 1 ? { daily: "" } : { every: `${many}${h ? "h" : m ? "m" : "d"}` };
      return CUT;
    }) || cut(`\\bevery\\s+(morning|afternoon|evening|night)${WORD_END}`, ([p]) => { out.part = p?.toLowerCase() ?? null; out.repeat = { daily: "" }; return CUT; })
      || cut(`\\bdaily${WORD_END}`, () => { out.repeat = { daily: "" }; return CUT; });
    if (!out.repeat) {
      const NTH = "(?:(\\d{1,2})(?:st|nd|rd|th)(?:\\s+day)?|(last)\\s+day)", EACH = "(?:every|each)";
      const monthly = (n: string | undefined, last?: string): string | null => {
        const d = last ? 31 : Number(n);
        if (d < 1 || d > 31) return null;
        out.cycle = "month"; out.monthDay = d;
        return CUT;
      };
      // "on the 1st of every month", "every month on the last day", "monthly on the 5th", "every 15th"; then "every month" by itself.
      void (cut(`\\b(?:on\\s+)?(?:the\\s+)?${NTH}\\s+(?:of\\s+)?${EACH}\\s+month${WORD_END}`, ([n, last]) => monthly(n, last))
        || cut(`\\b(?:${EACH}\\s+month|monthly)\\s*,?\\s+on\\s+(?:the\\s+)?${NTH}${WORD_END}`, ([n, last]) => monthly(n, last))
        || cut(`\\b${EACH}\\s+(\\d{1,2})(?:st|nd|rd|th)(?:\\s+of\\s+(?:the|${EACH})\\s+month)?(?!\\s+(?:of|day|week|month|year|hour|minute|${WEEKDAY}|${MONTH})\\b)${WORD_END}`, ([n]) => monthly(n))
        || cut(`\\b(?:${EACH}\\s+(week|month|year)|(weekly|monthly|yearly|annually))${WORD_END}`, ([every, by]) => {
          const w = (every ?? by ?? "").toLowerCase();
          out.cycle = w.startsWith("week") ? "week" : w.startsWith("month") ? "month" : "year";
          return CUT;
        })
        // "every March 3", "every 3rd of March": the date itself is read with the days.
        || cut(`\\b${EACH}\\s+(?=(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTH})${WORD_END}|(?:${MONTH})\\s+\\d{1,2}(?!\\d|:))`, () => { out.cycle = "year"; return "on "; }));
    }
  }
  if (!out.repeat && !out.cycle) {
    cut(`\\b(?:every|each)\\s+(?:(?:other|second|\\d{1,2})\\s+)?(?:(${WEEKDAY})s?|weekday|weeks?|months?|years?${rules.repeat ? "" : "|day"})${WORD_END}`, ([weekday]) => { out.repeat = "other"; return weekday ? `on ${weekday}` : CUT; })
      || (!rules.repeat && cut(`\\b(?:daily|weekly|monthly)${WORD_END}(?=\\s*(?:$|at\\b|@|${MARK}))`, () => { out.repeat = "other"; return CUT; }));
  }

  // Days: dates first, then words for a day, then weekdays.
  const LEAD = `(?:\\b(on|by|due(?:\\s+(?:on|by))?|starting|from)\\s+)?`;
  const day = (lead: string | undefined, r: DayRef | null): string | null => {
    if (!r) return null;
    out.day = r;
    out.dayLead = lead?.toLowerCase() ?? "";
    return DAY;
  };
  const dated = (date: string | undefined, month: number, year: string | undefined): DayRef | null => {
    const y = year === undefined ? null : year.length === 2 ? 2000 + Number(year) : Number(year);
    const r: Extract<DayRef, { on: "date" }> = { on: "date", month, date: Number(date), year: y };
    return dateFrom(r, today) === null ? null : r;
  };
  const beside = (weekday: string | undefined, r: DayRef | null): DayRef | null => { if (r && weekday) out.weekday = weekdayOf(weekday); return r; };
  const word = (lead: string | undefined, offset: number, part?: string): string | null => {
    if (part) out.part = part.toLowerCase();
    return day(lead, { on: "day", at: addDays(today, offset) });
  };
  void (cut(`${LEAD}${BEFORE}(20\\d\\d)-(\\d\\d)-(\\d\\d)\\b`, ([l, y, m, d]) => { const at = realDay(Number(y), Number(m) - 1, Number(d)); return at === null || at < today ? null : day(l, { on: "day", at }); })
    || cut(`${LEAD}(?:(${WEEKDAY}),?\\s+)?(?:the\\s+)?${BEFORE}(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH})${WORD_END}(?:,?\\s+(20\\d\\d)\\b(?!:))?`, ([l, wd, d, mo = "", y]) => day(l, beside(wd, dated(d, monthOf(mo), y))))
    || cut(`${LEAD}(?:(${WEEKDAY}),?\\s+)?\\b(${MONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\w:./]|\\s*[ap]\\.?m\\b|\\s*[-–]\\s*\\d)(?:,?\\s+(20\\d\\d)\\b(?!:))?`, ([l, wd, mo = "", d, y]) => day(l, beside(wd, dated(d, monthOf(mo), y))))
    || cut(`${LEAD}${BEFORE}(\\d{1,2})\\/(\\d{1,2})(?:\\/(\\d{4}|\\d{2}))?(?![\\w/:.]|\\s+(?:of|cups?|full|done)\\b)`, ([l, a, b, y]) => {
      const [d, m] = order === "dmy" ? [a, b] : [b, a];
      return Number(m) < 1 || Number(m) > 12 ? null : day(l, dated(d, Number(m) - 1, y));
    })
    || cut(`${LEAD}\\bday\\s+after\\s+tomorrow${WORD_END}${PART}`, ([l, p]) => word(l, 2, p))
    || cut(`${LEAD}\\b(?:tomorrow|tmrw|tmr)${WORD_END}${PART}`, ([l, p]) => word(l, 1, p))
    || cut(`${LEAD}\\btonight${WORD_END}`, ([l]) => { out.tonight = true; return word(l, 0, "night"); })
    || cut(`${LEAD}\\bthis\\s+(morning|afternoon|evening)${WORD_END}`, ([l, p]) => word(l, 0, p))
    || cut(`${LEAD}\\btoday${WORD_END}`, ([l]) => word(l, 0))
    || cutWeekday()
    || cut(`\\b(on|by|due(?:\\s+on)?)\\s+the\\s+(\\d{1,2})(?:st|nd|rd|th)\\b`, ([l, d]) => { const at = nextDate(Number(d), today); return at === null ? null : day(l, { on: "day", at }); }));

  function cutWeekday(): boolean {
    const named = `${LEAD}(?:\\b(next\\s+week)\\s+(?:on\\s+)?)?(?:\\b(this|next|coming)\\s+)?\\b(${WEEKDAY})${WORD_END}(?:\\s+(next\\s+week|this\\s+week)\\b)?${PART}`;
    // "Friday demo prep Tue 3pm": of several weekdays, the one said as a day ("on", "next") or beside a time is meant, else the
    // last. A short name is a day only there: "sat nav" and "songs by mon laferte" are not.
    let best = -1, score = -1;
    for (const m of out.text.matchAll(new RegExp(named, "gi"))) {
      const rest = out.text.slice(m.index + m[0].length), before = out.text.slice(0, m.index);
      if (!m[3] && /\blast\s*$/i.test(before)) continue;
      const led = !!(m[1] || m[2] || m[3] || m[5] || m[6]);
      const edge = /^\s*(?:$|at\b|from\b|@|,?\s*\d|,?\s*(?:noon|midday|midnight)\b)/i.test(rest) || /(?:\d|[ap]m|noon|midnight)\s*,?\s*$/i.test(before);
      const s = (led ? 1 : 0) + (edge ? 1 : 0);
      if (!/day$/i.test(m[4] ?? "") && !edge && (!led || /^(?:by|from)$/i.test(m[1] ?? ""))) continue;
      if (s >= score) { best = m.index; score = s; }
    }
    return best >= 0 && cut(named, ([l, weekBefore, which, weekday = "", weekAfter, p], m) => {
      if (m.index !== best) return null;
      if (p) out.part = p.toLowerCase();
      return day(l, { on: "weekday", weekday: weekdayOf(weekday), next: which?.toLowerCase() === "next", nextWeek: !!weekBefore || /^next/i.test(weekAfter ?? "") });
    });
  }

  if (!out.day) {
    // "In 1h30", "in 1 hour 30 minutes" and "in an hour and a half" are one length.
    cut(`\\bin\\s+(?:(\\d{1,2})h(\\d{2})|(half\\s+an|\\d{1,3}(?:\\.\\d{1,2})?|an?|one|two|three|four)\\s*(?:(${HOUR})(?:\\s*(?:and\\s+)?(\\d{1,2})\\s*(?:${MIN})|(\\s+and\\s+a\\s+half))?|(${MIN})|(days?)|(weeks?)|(months?)))${WORD_END}`, ([clockHours, clockMinutes, n = clockHours ?? "", hours, more = clockMinutes, plusHalf, , d, w, mo], x) => {
      const h = hours ?? clockHours, half = /^half/i.test(n), many = half ? 0.5 : count(n);
      const edge = !/[^\s]/.test(out.text.slice(0, x.index)) || /^\s*(?:$|[.!])/.test(after(x));
      if (d || w || mo) return !Number.isInteger(many) || many < 1 ? null : day("in", { on: "day", at: mo ? addMonths(today, many) : addDays(today, many * (w ? 7 : 1)) });
      if (rules.relative === "days" || (rules.relative === "edge" && !edge)) return null;
      const minutes = many * (h ? 60 : 1) + Number(more ?? 0) + (plusHalf ? 30 : 0);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes >= DAY_MINUTES) return null;
      out.soon = Math.ceil(now / MINUTE) * MINUTE + minutes * MINUTE;
      return CUT;
    });
  }
  if (!out.part) cut("\\bin\\s+the\\s+(morning|afternoon|evening)\\b", ([p]) => { out.part = p?.toLowerCase() ?? null; return CUT; });
  if (!rules.clock) return out;

  // Times: a stretch first, then a length, then a time alone.
  const said = `(${DAY}\\s*,?\\s*)?(?:\\b(from|at|around|about|after)\\s+|(@)\\s*)?${BEFORE}`;
  if (out.soon === null) {
    cut(`${said}${TIME}\\s*(?:-|–|—|\\bto\\b|\\btill?\\b|\\buntil\\b)\\s*${TIME}(\\s*,?\\s*${DAY})?`, (g, m) => {
      const [dayBefore, lead, sign] = g, a = clockOf(g.slice(3, 9)), b = clockOf(g.slice(9, 15)), dayAfter = g[15];
      if (!a || !b || a.word && b.word) return null;
      const hinted = !!(lead || sign || dayBefore || dayAfter || out.day || rules.explicit);
      if (!(a.sure || b.sure || (hinted && (a.colon || b.colon || HOUR_ENDS.test(after(m)))))) return null;
      const range = rangeOf(a, b, out.part);
      // "Arsenal 3-2 on friday" is a score: nobody means eleven hours by it.
      if (!range || (range.length > 8 * 60 && !(a.sure && b.sure) && !(a.colon && b.colon))) return null;
      out.clocks = [range.start]; out.length = range.length; out.ends = true;
      return dayBefore || dayAfter ? DAY : CUT;
    });
  }
  if (out.length === null && rules.length) {
    cut(`(?:\\bfor\\s+(?:about\\s+)?)?${BEFORE}${DURATION}`, (g) => {
      const minutes = minutesOf(g.slice(0, DURATION_GROUPS + 1));
      if (minutes === null || minutes < EVENT_LEAST || minutes > DAY_MINUTES) return null;
      out.length = minutes;
      return CUT;
    });
  }
  if (out.soon === null && !out.clocks.length) {
    cut(`${said}${TIME}`, (g, m) => {
      const [dayBefore, lead, sign] = g, c = clockOf(g.slice(3, 9));
      if (!c || /\b(?:until|till?|before|since|by|than)\s*$/i.test(out.text.slice(0, m.index))) return null;
      const at = !!sign || /^(?:at|from|around|about|after)$/i.test(lead ?? "");
      const beside = at || !!dayBefore || !!out.day || rules.explicit;
      if (!(c.sure || ((c.colon || c.word) && beside) || (at && !c.colon && !c.word && HOUR_ENDS.test(after(m))))) return null;
      out.clocks = readings(c, out.part);
      return dayBefore ? DAY : CUT;
    });
  }
  return out;
}

/** The first time a month and a day of it come round from `from` on, or null when there is no such day (or it is over). */
function dateFrom(r: Extract<DayRef, { on: "date" }>, from: number): number | null {
  if (r.year !== null) { const d = realDay(r.year, r.month, r.date); return d !== null && d >= from ? d : null; }
  const first = new Date(from).getFullYear();
  // Eight years hold a 29 February whatever century it is.
  for (let y = first; y <= first + 8; y++) { const d = realDay(y, r.month, r.date); if (d !== null && d >= from) return d; }
  return null;
}
/** The next day that is the `date`-th of its month. */
function nextDate(date: number, from: number): number | null {
  const f = new Date(from);
  for (let i = 0; i < 12; i++) {
    const month = new Date(f.getFullYear(), f.getMonth() + i, 1), d = realDay(month.getFullYear(), month.getMonth(), date);
    if (d !== null && d >= from) return d;
  }
  return null;
}
/** A date in the line that is over or does not exist: the time beside it is not today's. */
const UNREAD_DATE = new RegExp(`${BEFORE}(?:\\d{1,2}\\/\\d{1,2}(?:\\/\\d{2,4})?|20\\d\\d-\\d\\d-\\d\\d|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTH})\\s+20\\d\\d|(?:${MONTH})\\s+\\d{1,2},?\\s+20\\d\\d)(?![\\w/])`, "i");
/** A time in another time zone: read as one here it would be wrong by hours, so it is left to the calculator ("3pm PST in IST"). */
const OTHER_ZONE = new RegExp(`${BEFORE}${TIME}\\s*(?:utc|gmt|[pmce][sd]?t|bst|cest|cet|eet|ist|jst|kst|sgt|hkt|aest|aedt|acst|awst|nzst|nzdt)\\b`, "i");
/** Days that a time beside them cannot do without: "31 feb", "25.12.", "yesterday", "last friday". Without a time the words may just be a title. */
const NO_DAY = new RegExp(`${BEFORE}(?:\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTH})${WORD_END}|\\d{1,2}\\.\\d{1,2}\\.(?:\\d{4}|\\d{2})?(?![\\w.]))|\\b(?:${MONTH})\\s+\\d{1,2}(?:st|nd|rd|th)?(?![\\w:./]|\\s*[-–]\\s*\\d)|\\b(?:yesterday|last\\s+(?:${WEEKDAY}))${WORD_END}`, "i");
/** The line holds a when that cannot be used as it stands. */
const unusable = (line: string, w: When): boolean => OTHER_ZONE.test(line) || (!w.day && (UNREAD_DATE.test(w.text) || (w.clocks.length > 0 && NO_DAY.test(w.text))));
const weekdayFrom = (weekday: number, from: number): number => addDays(from, (weekday - new Date(from).getDay() + 7) % 7);

const longDay = new Intl.DateTimeFormat(undefined, { weekday: "long" });
/** What a day in the line may have been meant to be instead. */
function dayNotes(w: When, day: number, now: number, notes: string[]): void {
  if (w.weekday !== null && new Date(day).getDay() !== w.weekday) notes.push("The weekday and the date do not match, so the date was used.");
  const r = w.day;
  if (r?.on === "weekday" && r.next && day < weekdayFrom(1, addDays(startOfDay(now), 1))) notes.push(`This is the ${longDay.format(day)} coming next. For the one after, type its date.`);
}

/** The day a line names, without its time; `minute` moves a weekday that is over today to next week. */
function dayOf(r: DayRef, now: number, minute: number | null): number | null {
  const today = startOfDay(now);
  if (r.on === "day") return r.at;
  if (r.on === "date") return dateFrom(r, today);
  // "Next week" starts on the Monday after this one everywhere: a person who starts on Sunday reads the day in the row.
  if (r.nextWeek) return weekdayFrom(r.weekday, addDays(today, ((8 - new Date(today).getDay()) % 7) || 7));
  const at = weekdayFrom(r.weekday, r.next ? addDays(today, 1) : today);
  return minute !== null && atMinute(at, minute) <= now ? addDays(at, 7) : at;
}

const clockFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
export const clockSaid = (t: number): string => clockFmt.format(t).replace(/\s/g, " ");

/** The moment a line means, or null when it says no time. `guess`: a day alone is enough. `soonest`: a time said without AM or PM is
 *  the next one ahead whatever the hour ("remind me at 8"). A time already past today is tomorrow's, and a note says so. */
function momentOf(w: When, now: number, notes: string[], how: { guess: boolean; soonest: boolean }): { at: number; needsTime: boolean } | null {
  if (w.soon !== null) return { at: w.soon, needsTime: false };
  const today = startOfDay(now);
  if (!w.clocks.length && (!how.guess || (!w.day && !w.part))) return null;
  const minutes = w.clocks.length ? w.clocks : [partAt(w.part)], first = minutes[0] ?? 0;
  if (!w.day || (w.day.on === "day" && w.day.at === today)) {
    // "Tonight at 1" is the night that starts today, or after midnight the one that is going on.
    if (w.tonight && w.clocks.length) {
      const early = minutes.map((m) => m % 720).find((m) => m < 5 * 60);
      if (early !== undefined && (minutes.length > 1 || first < 5 * 60)) return { at: atMinute(atMinute(today, early) > now ? today : addDays(today, 1), early), needsTime: false };
    }
    const ahead = minutes.filter((m) => atMinute(today, m) > now);
    // Only a time said without AM or PM has a second meaning, and today it may be the one still ahead.
    const pick = atMinute(today, first) > now ? first : how.soonest || w.day || w.part ? ahead[0] : undefined;
    if (pick !== undefined) return { at: atMinute(today, pick), needsTime: false };
    if (!w.clocks.length) return { at: Math.ceil((now + MINUTE) / (30 * MINUTE)) * 30 * MINUTE, needsTime: true };
    notes.push(`${clockSaid(atMinute(today, first))} has passed today, so this is tomorrow.`);
    return { at: atMinute(addDays(today, 1), first), needsTime: false };
  }
  const day = dayOf(w.day, now, first);
  if (day === null) return null;
  dayNotes(w, day, now, notes);
  // "Saturday night at 1" is the night that starts on Saturday.
  const late = w.part === "night" ? w.clocks.find((m) => m < NIGHT_ENDS) : undefined;
  if (late !== undefined) return { at: atMinute(addDays(day, 1), late), needsTime: false };
  return { at: atMinute(day, first), needsTime: false };
}

/** A day and no time, for a line that asks for one: a form begins at nine that morning. */
function untimed(w: When, now: number): { at: number; needsTime: boolean } | null {
  const day = w.day ? dayOf(w.day, now, null) : null;
  return day === null ? null : { at: atMinute(day, partAt(null)), needsTime: true };
}

// ---------------------------------------------------------------- the title

const JOIN = "at|on|by|due|from|for|starting|until|and|in|around|about|after|to";
const spaced = (s: string): string => s.trim().replace(/\s+/g, " ");
/** What is left once the parts are cut out, without the small words that led to them. */
const titleOf = (text: string, kept: readonly string[], lead = ""): string => capital(bareTitle(text, kept, lead));
/** The same in the letters it was typed in. */
function bareTitle(text: string, kept: readonly string[], lead = ""): string {
  const pieces = text.split(new RegExp(MARK));
  const joined = spaced(pieces.map((p, i) => {
    let s = p.trim();
    if (i < pieces.length - 1) s = s.replace(new RegExp(`(?:^|\\s+)(?:(?:${JOIN})(?:\\s+|$))+$`, "i"), "").replace(/[\s,;:@–—-]+$/, "");
    if (i > 0) s = s.replace(/^[\s,;:.–—-]+/, "").replace(/^and\s+/i, "");
    return s;
  }).filter(Boolean).join(" "));
  const bare = lead ? joined.replace(new RegExp(`^(?:${lead})(?:\\s+|$)`, "i"), "") : joined;
  return spaced(bare.replace(/[\uE100-\uF8FF]/g, (c) => kept[c.charCodeAt(0) - KEEP] ?? "").replace(/^[\s:,.–—-]+|[\s:,–—-]+$/g, ""));
}
/** A capital to start with, unless the word has one of its own ("iPhone repair"). */
const capital = (s: string): string => (/^\p{Ll}(?!\S*\p{Lu})/u.test(s) && !/^https?:/.test(s) ? s.charAt(0).toUpperCase() + s.slice(1) : s);
/** There is something in it besides signs and numbers. */
const named = (title: string): boolean => /\p{L}/u.test(title);

// ---------------------------------------------------------------- places

const PLACE_WORD = "room|hall|office|gym|park|library|school|hospital|clinic|station|airport|studio|caf[eé]|restaurant|pub|bar|church|lobby|kitchen|garden|hotel|house|place|home|work|boardroom|canteen|court|pool|mall|shop|store|bank|theat(?:re|er)|cinema|museum|building|floor|lab|desk|zoom|teams|google\\s+meet";
/** Words whose "at" and "in" belong to them: "look at the office plans", "check in with Sam". */
const NOT_PLACE = /\b(?:look(?:ing)?|laugh|aim|good|better|best|great|bad|stare|shout|check|log|sign|call|fill|hand|turn|drop|join|interest(?:ed)?|believe|invest|arrive)\s*$/i;

/** "in room 4", "at the office", "at Blue Bottle": cut out as the place. Anything less clear stays in the title, where it is still read. */
function placeOf(text: string): { text: string; place: string } {
  const re = new RegExp(`(^|\\s)(at|in|@)\\s+([^${DAY}${CUT}]+?)(?=\\s*(?:$|${MARK}|,|\\s(?:with|for|about|to|and|at|on)\\s))`, "gi");
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const [all, , word = "", place = ""] = m;
    if (NOT_PLACE.test(text.slice(0, m.index))) continue;
    const known = new RegExp(`(?:^|\\s)(?:${PLACE_WORD})(?:\\s+[\\w-]{1,4})?$`, "i").test(place) || /^(?:room|floor|building|hall|desk)\s+\S+$/i.test(place);
    // A name after "at" is a place ("at Blue Bottle"); after "in" it may as well be a subject ("lesson in French").
    if (!known && !(word.toLowerCase() !== "in" && /^\p{Lu}/u.test(place))) continue;
    if (place.length > 80) continue;
    return { text: `${text.slice(0, m.index)} ${CUT}${text.slice(m.index + all.length)}`, place: spaced(place.replace(/[\uE100-\uF8FF]/g, "")) };
  }
  return { text, place: "" };
}

// ---------------------------------------------------------------- each kind

const REMIND = /^(?:please\s+)?(?:(remind\s+me|set\s+(?:me\s+)?(?:a\s+|another\s+)?reminder)|reminder)\b\s*(:)?/i;
const TASK = /^(?:(?:add|new|create)\s+(?:a\s+)?)?(?:board\s+)?(?:task|to-?do)\b\s*(:)?\s*(?:to\s+)?/i;
const EVENT = /^(?:(?:(?:add|new|create|schedule)\s+(?:an?\s+)?)?event\b\s*:?|(?:schedule|add)(?=\s))\s*/i;
const FOCUS = new RegExp(`^(?:start\\s+)?(?:an?\\s+)?(?:${DURATION}[\\s-]+)?focus(?:\\s+(?:block|session|time|timer))?(?![\\w'’-])\\s*:?`, "i");
/** A question is for the agent or the web, whatever times are in it. */
const QUESTION = /^(?:how|what|what['’]?s|why|when|who|where|which|is|are|was|were|can|could|does|did|do\s+(?:i|we|you|they)|should|would|will)\b|\?\s*$/i;

const TIMER = new RegExp(`^(?:(?:set|start)\\s+)?(?:an?\\s+)?(?:${DURATION}[\\s-]+)?timer(?![\\w'’-])\\s*:?`, "i");

const SET_A = "^(?:(?:set|start)\\s+)?(?:an?\\s+)?", TIMER_NAME = "((?!focus\\b)\\p{L}[\\p{L}'’-]*(?:\\s+\\p{L}[\\p{L}'’-]*){0,2})\\s+timer";
/** "Pasta timer 9 min" and "9 min pasta timer", which name it first. */
const NAMED_TIMER = new RegExp(`${SET_A}${TIMER_NAME}(?:\\s+for)?\\s+${DURATION}$`, "iu"), NAMED_LAST = new RegExp(`${SET_A}${DURATION}[\\s-]+${TIMER_NAME}$`, "iu");
/** "timer 5 min tea": a reminder that many minutes from now, named after what follows or after itself. */
function timerFrom(line: string, r: Reading): QuickReminder | null {
  const first = NAMED_TIMER.exec(line), last = first ? null : NAMED_LAST.exec(line), name = first?.[1] ?? last?.[DURATION_GROUPS + 2];
  if (name) return timerFrom(`timer ${line.match(new RegExp(DURATION, "i"))?.[0] ?? ""} ${name}`, r);
  // "Timer 10" is ten minutes.
  if (/\btimer\s+(?:for\s+)?[1-9]\d{0,2}$/i.test(line)) return timerFrom(`${line} min`, r);
  const m = TIMER.exec(line);
  if (!m) return null;
  let minutes = minutesOf(m.slice(1, DURATION_GROUPS + 2)), rest = line.slice(m[0].length);
  if (minutes === null) {
    const d = new RegExp(`^\\s*(?:for\\s+)?${DURATION}`, "i").exec(rest);
    if (!d) return null;
    minutes = minutesOf(d.slice(1));
    rest = rest.slice(d[0].length);
  }
  if (!minutes || minutes > DAY_MINUTES) return null;
  const title = titleOf(rest, [], "for|to|on|called");
  return { kind: "reminder", title: named(title) ? title : `${minutes % 60 ? `${minutes}-minute` : `${minutes / 60}-hour`} timer is up`, at: r.now + minutes * MINUTE, needsTime: false, repeat: null, notes: [], minutes };
}

function focusFrom(line: string): QuickFocus | null {
  const m = FOCUS.exec(line);
  if (!m) return null;
  let minutes = minutesOf(m.slice(1, DURATION_GROUPS + 2)), rest = line.slice(m[0].length);
  if (minutes === null) {
    const d = new RegExp(`(?:\\bfor\\s+)?${BEFORE}${DURATION}`, "i").exec(rest) ?? null;
    if (d) { minutes = minutesOf(d.slice(1)); rest = `${rest.slice(0, d.index)}${CUT}${rest.slice(d.index + d[0].length)}`; }
    else {
      const bare = /^\s*(?:for\s+)?(\d{2,3})(?=\s*$|\s+on\b)/i.exec(rest);
      if (bare) { minutes = Number(bare[1]); rest = `${CUT}${rest.slice(bare[0].length)}`; }
    }
  }
  // "Focus on …" says what it is without a length; "focus settings" is a search.
  if (minutes === null && !/^\s*(?:on|:)\s/i.test(rest)) return null;
  // A block starts now, so one for another day is an event.
  if (/\b(?:tomorrow|tmrw|next)\b/i.test(rest) || new RegExp(`(?:\\b(?:at|on)\\s+)${BEFORE}${TIME}|\\d\\s*[ap]m\\b`, "i").test(rest)) return null;
  const title = titleOf(rest, [], "on|with");
  if (minutes === null && !named(title)) return null;
  const said = minutes ?? FOCUS_LIMITS.usual, within = Math.min(FOCUS_LIMITS.max, Math.max(FOCUS_LIMITS.min, said));
  return { kind: "focus", title: named(title) ? title : "", minutes: within, notes: said === within ? [] : [`A focus block lasts ${FOCUS_LIMITS.min} to ${FOCUS_LIMITS.max} minutes.`] };
}

/** What stands where a time would and is none ("at 25:00", "13 pm", "in 0 min"), with the word that led to it. A real time is not one: it was left in the words for a reason ("before 5pm"). */
const REAL = "(?:(?:0?[1-9]|1[0-2])(?::[0-5]\\d)?\\s*[ap]m|(?:[01]?\\d|2[0-3]):[0-5]\\d(?!\\s*[ap]m))\\b";
const NO_TIME = new RegExp(`(?:\\b(?:at|from|around|about|after)\\s+|@\\s*)?${BEFORE}(?!${REAL})(\\d{1,2}:\\d{2}(?:\\s*[ap]m\\b)?|\\d{1,2}\\s*[ap]m\\b)(?![\\w:%/]|[.,]\\d)|\\bin\\s+(0\\s*(?:${MIN}|${HOUR}|seconds?|secs?|days?))${WORD_END}`, "i");

function reminderFrom(line: string, r: Reading): QuickReminder | null {
  const m = REMIND.exec(line);
  if (!m) return null;
  const notes: string[] = [];
  const w = readWhen(line.slice(m[0].length), r, { explicit: true, length: false, clock: true, relative: "anywhere", repeat: true });
  // A time that does not exist is asked for again, and never turned into nine in the morning.
  const none = w.soon === null && !w.clocks.length ? NO_TIME.exec(w.text) : null;
  if (none) w.text = `${w.text.slice(0, none.index)}${CUT}${w.text.slice(none.index + none[0].length)}`;
  const title = titleOf(w.text, w.kept, "to|about|that|for|of");
  if (!named(title) || unusable(line, w)) return null;
  if (none) notes.push(none[1] ? `${none[1]} is not a time of day.` : "Choose a time later than now.");
  const timed = w.soon !== null || w.clocks.length > 0 || !!w.day || !!w.part || w.cycle !== null || (w.repeat !== null && w.repeat !== "other");
  // "Reminder settings" is a search; "remind me to …" never is.
  if (!timed && !m[1] && !m[2]) return null;
  if (w.cycle) {
    const minute = w.clocks[0] ?? partAt(w.part), today = startOfDay(r.now), first = w.day ? dayOf(w.day, r.now, minute) ?? today : today;
    if (w.cycle === "week") w.repeat = { daily: "", days: [new Date(first).getDay()] };
    else {
      const said = new Date(first), day = w.monthDay ?? said.getDate();
      const later = (n: number): number => {
        const y = said.getFullYear() + (w.cycle === "year" ? n : 0), m = said.getMonth() + (w.cycle === "month" ? n : 0);
        return atMinute(new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate())).getTime(), minute);
      };
      let n = 0;
      while (later(n) <= r.now) n++;
      return { kind: "reminder", title, at: later(n), needsTime: false, repeat: { repeats: w.cycle, day }, notes };
    }
  }
  if (w.repeat && w.repeat !== "other") {
    if ("repeats" in w.repeat) return null;
    if ("every" in w.repeat && (w.clocks.length || w.day || w.part)) notes.push(`A reminder every few ${w.repeat.every.endsWith("d") ? "days" : w.repeat.every.endsWith("h") ? "hours" : "minutes"} counts from when you set it, so the ${w.clocks.length || w.part ? "time" : "day"} was not used.`);
    if ("every" in w.repeat) return { kind: "reminder", title, at: r.now, needsTime: false, repeat: w.repeat, notes };
    const minute = w.clocks[0] ?? partAt(w.part);
    const daily = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`, days = readDays(w.repeat.days);
    let day = startOfDay(r.now);
    if (days) while (!days.includes(new Date(day).getDay()) || atMinute(day, minute) <= r.now) day = addDays(day, 1);
    return { kind: "reminder", title, at: atMinute(day, minute), needsTime: !!none?.[1], repeat: { daily, ...(days ? { days } : {}) }, notes };
  }
  if (w.repeat === "other") notes.push("Mini can repeat a reminder every few hours, every day or on days of the week, every month or every year, so this one is once.");
  const when = momentOf(w, r.now, notes, { guess: true, soonest: true });
  if (!when) return { kind: "reminder", title, at: nextHour(r.now), needsTime: true, repeat: null, notes };
  return { kind: "reminder", title, ...when, needsTime: when.needsTime || !!none, repeat: null, notes };
}

function taskFrom(line: string, r: Reading): QuickTask | null {
  const m = TASK.exec(line), body = m ? line.slice(m[0].length) : line;
  const rules: Rules = { explicit: !!m, length: false, clock: false, relative: "days", repeat: false };
  // The board keeps a day and no time, so a time stays in the title, where nothing is lost.
  const w = readWhen(body, r, rules);
  const clock = new RegExp(`\\b(?:by|due(?:\\s+at)?)\\s+${BEFORE}${TIME}`, "i").exec(body);
  const c = clock ? clockOf(clock.slice(1)) : null;
  if (w.repeat) return null;
  const notes: string[] = [];
  let due: number | null = null, title = capital(spaced(body));
  if (w.day) {
    const led = /^(?:by|due)/.test(w.dayLead) || !!clock;
    // Without "by" or "due" only an explicit task takes a day, and only one that ends the line: "task plan friday party" does not.
    const ending = new RegExp(`${DAY}\\s*(?:(?:at\\s+)?${TIME})?\\s*$`, "i").test(w.text);
    if (led || (m && (ending || w.dayLead === "on"))) { due = dayOf(w.day, r.now, null); title = titleOf(w.text, w.kept); }
    if (due !== null) dayNotes(w, due, r.now, notes);
  } else if (c && (c.sure || c.colon || c.word)) {
    const today = startOfDay(r.now), minute = readings(c, null).find((x) => atMinute(today, x) > r.now);
    due = minute === undefined ? addDays(today, 1) : today;
  }
  if (!named(title)) return null;
  // One word after "task" is as likely a search ("task manager").
  if (due === null && !(m && (m[1] || title.includes(" ")))) return null;
  if (due !== null && new RegExp(`${BEFORE}${TIME}`, "i").test(title) && /\d\s*[ap]m\b|\d:\d\d|\bat\s+\d/i.test(title)) notes.push("The board keeps the day. The time stays in the title.");
  return { kind: "task", title, due, notes };
}

function eventFrom(line: string, r: Reading): QuickEvent | null {
  const m = EVENT.exec(line), notes: string[] = [];
  const w = readWhen(m ? line.slice(m[0].length) : line, r, { explicit: !!m, length: true, clock: true, relative: "edge", repeat: false });
  const timed = w.soon !== null || w.clocks.length > 0;
  const said = !!m && /event/i.test(m[0]);
  if ((!timed && !(said && w.day)) || unusable(line, w)) return null;
  const at = w.kept.findIndex((k) => /^https:\/\//i.test(k)), link = w.kept[at] ?? "";
  const { text, place } = placeOf(at >= 0 ? w.text.replace(String.fromCharCode(KEEP + at), CUT) : w.text);
  const title = titleOf(text, w.kept);
  if (!named(title)) return null;
  if (w.repeat) notes.push("This adds it once. You can make it repeat in your calendar.");
  const when = timed ? momentOf(w, r.now, notes, { guess: false, soonest: false }) : untimed(w, r.now);
  if (!when || startOfDay(when.at) > addDays(r.now, AHEAD_DAYS)) return null;
  const start = when.at, length = w.length ?? EVENT_MINUTES;
  // An end said as a clock time is that time on the clock, also on the night the clocks change.
  const wall = w.ends && w.clocks[0] !== undefined ? atMinute(startOfDay(start), w.clocks[0] + length) : 0;
  return { kind: "event", title, start, end: wall > start ? wall : start + length * MINUTE, needsTime: when.needsTime, said: !!m, place, link, notes };
}

/** What a typed line asks to make, or null when it is a search like any other. */
export function parseQuickAdd(typed: string, r: Reading): QuickAdd | null {
  const line = spaced(typed.replace(PRIVATE, " ")).replace(/[.!]+$/, "");
  if (line.length < 5 || line.length > QUICK_MAX || !line.includes(" ")) return null;
  const reminder = reminderFrom(line, r);
  if (reminder || REMIND.test(line)) return reminder;
  const timer = timerFrom(line, r);
  if (timer) return timer;
  const focus = focusFrom(line);
  if (focus) return focus;
  if (TASK.test(line)) return taskFrom(line, r);
  if (QUESTION.test(line)) return null;
  return (/\b(?:by|due)\s/i.test(line) ? taskFrom(line, r) : null) ?? eventFrom(line, r);
}

/** The day a line names when it says nothing else ("tomorrow", "next friday", "14 jan"), or null: a look at that day, never something to make. */
export function dayAlone(typed: string, r: Reading): number | null {
  const line = spaced(typed.replace(PRIVATE, " "));
  if (!line || line.length > 40) return null;
  const w = readWhen(line, r, { explicit: false, length: false, clock: false, relative: "days", repeat: false });
  return w.day && !w.part && !w.repeat && w.text.trim() === DAY ? dayOf(w.day, r.now, null) : null;
}

/** Words before a day that make it part of what is said, or one of several: "talk about tomorrow", "move it to friday", "tue or wed". */
const NOT_THE_DAY = /(?:^|\s)(?:about|of|since|till?|until|than|before|after|to|through|or|and|last|past|every|each|not|no|vs\.?|[-–&+])\s*$/i;

/**
 * The day a line for a list says it is for, and the line without it: "Send the invoice fri", "Tomorrow call Ana", "Reply by 3 Jan at noon".
 * Null when it names none for certain: one in the middle of the words, a repeat, or a day that is what the line is about. The words keep
 * the letters they were typed in, and a time or a part of the day stays in them, since a list keeps the day alone.
 */
export function dayInLine(typed: string, r: Reading): { day: number; title: string } | null {
  const line = spaced(typed.replace(PRIVATE, " ")).replace(/[.!]+$/, "");
  if (line.length > QUICK_MAX || !line.includes(" ")) return null;
  const w = readWhen(line, r, { explicit: true, length: false, clock: false, relative: "days", repeat: false });
  if (!w.day || w.repeat || OTHER_ZONE.test(line) || /^(?:from|starting)$/.test(w.dayLead)) return null;
  const at = w.text.indexOf(DAY), before = w.text.slice(0, at), rest = w.text.slice(at + 1);
  const ends = new RegExp(`^(?:\\s*,?\\s*(?:at\\s+)?${TIME})?\\s*$`, "i").test(rest);
  // "Friday: book the room", "Tomorrow call Ana". Another word for a day at the start may as well be its name ("Friday drinks").
  const begins = !before.trim() && (/^\s*[:,–—-]\s*\S/.test(rest) || (w.day.on === "day" && /^(?:today|tomorrow|tmrw?|tonight)\b/i.test(line)));
  if (!(ends || begins || (w.dayLead && w.dayLead !== "in")) || (!w.dayLead && NOT_THE_DAY.test(before))) return null;
  const day = dayOf(w.day, r.now, null);
  let title = bareTitle(w.text, w.kept);
  if (day === null || !named(title)) return null;
  if (w.tonight) title += " tonight";
  else if (w.part) title += w.part === "night" ? " at night" : ` in the ${w.part}`;
  return { day, title };
}

const LENGTH = new RegExp(`(?:(?<=^|\\s)(?:for|in)\\s+)?${BEFORE}${DURATION}`, "i");
/**
 * How long a line for a timer says, and what it is for: "Pasta 9 min", "9 min pasta", "Timer for 1 h 30 min", "25". The length is where the
 * line starts or ends; one in the middle is part of the words. The words keep their letters, and are empty when there are none.
 */
export function lengthInLine(typed: string): { minutes: number; title: string } | null {
  const line = spaced(typed.replace(PRIVATE, " ")).replace(/[.!]+$/, "").replace(/^(?:(?:set|start)\s+)?(?:an?\s+)?timer\b\s*:?\s*/i, "");
  if (!line || line.length > QUICK_MAX) return null;
  const bare = /^(?:(.*\D)\s+)?(\d{1,4})$/.exec(line), m = LENGTH.exec(line);
  const minutes = m ? minutesOf(m.slice(1)) : bare ? Number(bare[2]) : null;
  if (!minutes || minutes > DAY_MINUTES) return null;
  if (!m) return { minutes, title: spaced(bare?.[1] ?? "") };
  const before = line.slice(0, m.index).trim(), after = line.slice(m.index + m[0].length).trim();
  if (before && after) return null;
  return { minutes, title: before ? before.replace(/[\s,:–—-]+$/, "") : after.replace(/^(?:[,:–—-]\s*)?(?:(?:for|to|on)\s+|timer\b\s*(?:for\s+)?)?/i, "") };
}
