// Write it down: one field, four places a line can go. Pure: which place Enter picks, the date a line names, and the data
// each place gets. One rule for the Dashboard's box and tile and for what is typed or said to Voice, so the same line goes the
// same way wherever it is written.
//
// The rule is short on purpose, reads the first line only, and is always shown beside the field:
//   0. a long text pasted into the empty field: Note
//   1. it ends with a question mark or starts with a question word: Ask
//   2. it names a day or a time: Event (where no app takes events, a Task due that day)
//   3. anything else: where the last one went from this field (at first: Ask in the greeting, Note in the tile)
export type Dest = "ask" | "note" | "task" | "event";
export const DESTS: readonly Dest[] = ["ask", "note", "task", "event"];
export const DEST: Record<Dest, { label: string; icon: string; intent: string; /** "Enter …" */ enter: string }> = {
  ask: { label: "Ask", icon: "agent", intent: "ask.agent", enter: "asks the Agent" },
  note: { label: "Note", icon: "note", intent: "create.note", enter: "makes a note" },
  task: { label: "Task", icon: "check", intent: "create.task", enter: "makes a task" },
  event: { label: "Event", icon: "cal", intent: "create.event", enter: "makes an event" },
};
export const isDest = (v: unknown): v is Dest => typeof v === "string" && (DESTS as readonly string[]).includes(v);

const QUESTION = /^(?:who|what|when|where|why|how|which|can|could|should|is|are|was|does|did)\b(?!\s*:)/i;
export const firstLine = (text: string): string => text.trim().split("\n")[0].trim();

/** A paste that is something to keep, not a line to act on: several lines, or more than a title holds. */
export const isLong = (text: string): boolean => /\n\s*\S/.test(text.trim()) || text.trim().length > TITLE_MAX;

/** Where Enter sends this. `pasted`: a long text put into the empty field in one go. `out`: places no app here took, which are never suggested. */
export function suggest(text: string, now: number, last: Dest, out: ReadonlySet<Dest> = new Set(), pasted = false): { to: Dest } {
  if (pasted && !out.has("note")) return { to: "note" };
  const first = firstLine(text);
  if (!out.has("ask") && (/\?\s*$/.test(first) || QUESTION.test(first))) return { to: "ask" };
  if (whenIn(first, now)) { const to = (["event", "task"] as const).find((d) => !out.has(d)); if (to) return { to }; }
  return { to: out.has(last) ? DESTS.find((d) => !out.has(d) && d !== "ask") ?? "ask" : last };
}

// ---------------------------------------------------------------- the day a line names
export interface When { /** `2026-12-28`, or `2026-12-28T10:00` when the line gives a time: local, as `create.event` takes it. */ start: string; /** "Mon, Dec 28, 10:00", as shown beside the field. */ said: string }

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const pad = (n: number): string => String(n).padStart(2, "0");
const real = (y: number, m: number, d: number): Date | null => { const x = new Date(y, m, d); return x.getMonth() === m && x.getDate() === d ? x : null; };

/** "Sat 5pm", "mon at 9", "Dentist 5pm Fri": the short name of a day counts only beside a time, for "sat" and "sun" are words too. */
const SHORT = "mon|tues?|wed|thu(?:rs?)?|fri|sat|sun";
const SHORT_DAY = new RegExp(`\\b(${SHORT})\\b\\.?,?\\s+(?:at\\s+\\d|\\d{1,2}(?::\\d{2}|(?:[.:]\\d{2})?\\s*(?:[ap]\\.?m\\b|(?:-|–|—|to\\b)\\s*\\d)))|(?:\\d\\s*[ap]\\.?m\\.?|\\d:\\d{2}),?\\s+(?:on\\s+)?(?:(mon|tues?|thu(?:rs?)?|fri)\\b|(wed|sat|sun)\\s*$)`, "i");

type Part = "morning" | "afternoon" | "evening" | "night";
/** "tomorrow evening", "tonight", "in the morning": the half of the day of a time that says none itself. */
const partIn = (s: string): Part | null => (/\btonight\b/i.test(s) ? "night" : (/\b(?:this|tomorrow|(?:in|on)\s+the|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\s+(morning|afternoon|evening|night)\b/i.exec(s)?.[1]?.toLowerCase() as Part | undefined) ?? null);

/** Minutes for an hour with neither half: between 7 in the morning and 7 at night, unless the part of the day says more. After midnight it is of the next day. */
function hourIn(h: number, m: number, digits: string, part: Part | null): number {
  const plain = h >= 1 && h <= 12 && digits.length === String(h).length;
  if (plain && part === "morning") return (h % 12) * 60 + m;
  if (plain && part) return ((h === 12 || h < 4) && part !== "afternoon" ? (h % 12) + 24 : (h % 12) + 12) * 60 + m;
  return (h >= 1 && h < 7 && digits.length === 1 ? h + 12 : h) * 60 + m;
}
/** "9-11am", "1:30 to 3pm", "14:00-15:30". */
const STRETCH = /(?<![\d:./$€£₹#-])(\d{1,2})(?::(\d{2}))?\s*(?:([ap])\.?m\.?)?\s*(?:-|–|—|\bto\b|\buntil\b|\btill\b)\s*(\d{1,2})(?::(\d{2}))?\s*(?:([ap])\.?m\b)?(?![\d:/])/gi;
const AFTER_MONTH = new RegExp(`\\b${MONTH}\\s+$`, "i");
/** Where a stretch of hours starts. An "am" or "pm" at its end is meant for both, unless the start would then come after the end. */
function startIn(s: string, part: Part | null): number | null {
  for (const found of s.matchAll(STRETCH)) {
    const [all, h = "", m, a, h2, m2, b] = found;
    // "10-11:30" is a stretch, "Jan 5-10:30" and "Room 5 - 10:30" are not.
    if (!(a || b || (m2 && (m || !(/\s[-–—]\s/.test(all) || AFTER_MONTH.test(s.slice(0, found.index))))))) continue;
    const from = Number(h), to = Number(h2), min = Number(m ?? 0), min2 = Number(m2 ?? 0), at = (hour: number, x: string) => (hour % 12) * 60 + (x.toLowerCase() === "p" ? 720 : 0);
    if (from > 23 || to > 23 || min > 59 || min2 > 59 || (a && (from < 1 || from > 12)) || (b && (to < 1 || to > 12))) continue;
    if (a) return at(from, a) + min;
    if (!b || from < 1 || from > 12) return hourIn(from, min, h, part);
    return at(from, b) + min < at(to, b) + min2 ? at(from, b) + min : at(from, b.toLowerCase() === "a" ? "p" : "a") + min;
  }
  return null;
}
/** Minutes after midnight for "3pm", "at 3", "15:00", "noon". */
function timeIn(s: string): number | null {
  if (/\bnoon\b/i.test(s)) return 720;
  const part = partIn(s), start = startIn(s, part);
  if (start !== null) return start;
  const half = /\b(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?m\b/i.exec(s);
  if (half) { const h = Number(half[1]), m = Number(half[2] ?? 0); return h >= 1 && h <= 12 && m < 60 ? ((h % 12) + (half[3].toLowerCase() === "p" ? 12 : 0)) * 60 + m : null; }
  const clock = /(?:^|[^\d:.])(\d{1,2}):(\d{2})(?![\d:])/.exec(s) ?? /\bat\s+(\d{1,2})(?![\d:.%])\b/i.exec(s);
  if (!clock) return null;
  const h = Number(clock[1]), m = Number(clock[2] ?? 0);
  return h > 23 || m > 59 ? null : hourIn(h, m, clock[1], part);
}

/** A day that is no day here, or over, or can be read two ways: a time beside it is not today's. */
const UNREAD = new RegExp(`(?<![\\d./-])\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?(?![\\d/]|\\s*(?:of|cups?|kg|full|done|hours?)\\b)|(?<![\\d.])\\d{1,2}\\.\\d{1,2}\\.(?:\\d{4}|\\d{2})?(?![\\d.])|\\bin\\s+(?:\\d{1,2}|an?|two|three)\\s+(?:months?|years?)\\b|\\byesterday\\b(?!['’])|\\blast\\s+(?:${DAYS.join("|")}|${SHORT})\\b`, "i");
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 };

/** `null`: it names none. "unread": it names one that cannot be used. */
function dayIn(s: string, now: Date): Date | null | "unread" {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const plus = (n: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
  const iso = /\b(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(s);
  if (iso) return real(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  if (/\bday\s+after\s+tomorrow\b/i.test(s)) return plus(2);
  if (/\btomorrow\b/i.test(s)) return plus(1);
  if (/\b(?:today|tonight)\b/i.test(s)) return today;
  const YEAR = "(?:,?\\s+(20\\d\\d)\\b(?!:))?";
  const dm = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+${MONTH}\\b${YEAR}`, "i").exec(s), md = new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\d:])\\b${YEAR}`, "i").exec(s);
  const date = dm ? { d: Number(dm[1]), m: dm[2], y: dm[3] } : md ? { d: Number(md[2]), m: md[1], y: md[3] } : null;
  if (date) {
    const m = MONTHS.indexOf(date.m.slice(0, 3).toLowerCase());
    if (date.y) return real(Number(date.y), m, date.d) ?? "unread";
    // Eight years on hold a 29 February.
    for (let y = today.getFullYear(); y <= today.getFullYear() + 8; y++) { const day = real(y, m, date.d); if (day && day >= today) return day; }
    return "unread";
  }
  if (UNREAD.test(s)) return "unread";
  const ahead = /\bin\s+(\d{1,3}|an?|one|two|three|four)\s+(day|week)s?\b/i.exec(s);
  if (ahead) return plus((NUMBERS[ahead[1].toLowerCase()] ?? Number(ahead[1])) * (ahead[2].toLowerCase() === "week" ? 7 : 1));
  const nth = /\b(?:on|by)\s+the\s+(\d{1,2})(?:st|nd|rd|th)\b/i.exec(s);
  if (nth) for (let i = 0; i < 12; i++) { const first = new Date(today.getFullYear(), today.getMonth() + i, 1), day = real(first.getFullYear(), first.getMonth(), Number(nth[1])); if (day && day >= today) return day; }
  const wd = new RegExp(`\\b(${DAYS.join("|")})\\b(?!['’]s)`, "i").exec(s);
  const short = SHORT_DAY.exec(s), name = (wd?.[1] ?? short?.[1] ?? short?.[2] ?? short?.[3])?.toLowerCase();
  if (name) { const n = (DAYS.findIndex((d) => d.startsWith(name)) - today.getDay() + 7) % 7; return plus(n || 7); }
  return null;
}

/** The day (and time) a line of plain English names, the next one to come, or undefined. Addresses are not read: they are full of numbers. */
export function whenIn(text: string, now: number): When | undefined {
  const s = text.slice(0, 400).replace(/\b(?:https?:\/\/|www\.)\S+/gi, " "), at = new Date(now);
  const day = dayIn(s, at), time = timeIn(s);
  if (day === "unread" || (!day && time === null)) return undefined;
  // "Tonight at 1" is an hour of tomorrow, unless it is past midnight and that night is going on.
  const late = time !== null && time >= 1440, min = late ? time - 1440 : time, clock = at.getHours() * 60 + at.getMinutes();
  const next = late && !(min !== null && min > clock && (!day || day.toDateString() === at.toDateString()));
  let d = day ?? new Date(at.getFullYear(), at.getMonth(), at.getDate());
  // A time on its own is the next time the clock shows it.
  if (next || (!day && min !== null && min <= clock)) d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const said = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(d.getFullYear() === at.getFullYear() ? {} : { year: "numeric" }) });
  if (min === null) return { start: date, said };
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(min / 60), min % 60);
  return { start: `${date}T${pad(Math.floor(min / 60))}:${pad(min % 60)}`, said: `${said}, ${t.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` };
}

// ---------------------------------------------------------------- what each place gets
const TITLE_MAX = 160;
const bytes = (s: string): number => new TextEncoder().encode(s).length;
/** What the host takes of each (CONTRACT § 3.8), a little under it. */
const LIMIT: Record<Dest, number> = { ask: 99_000, note: 1_000_000, task: 19_500, event: 19_500 };

/** Why this place cannot take a text this long, or undefined when it can. Nothing is ever cut without saying so. */
export function tooLong(to: Dest, text: string): string | undefined {
  if (bytes(text) <= LIMIT[to]) return undefined;
  return to === "note" ? "That is too long to send in one go. Send it in parts." : `That is too long for ${to === "ask" ? "a question" : to === "task" ? "a task" : "an event"}. Save it as a note instead.`;
}

/** The first line is the title and the rest are its notes. A first line too long for a title is kept whole in the notes. */
export function titled(text: string): { title: string; notes?: string } {
  const whole = text.trim(), nl = whole.indexOf("\n"), first = (nl < 0 ? whole : whole.slice(0, nl)).trim();
  if (first.length > TITLE_MAX) return { title: `${first.slice(0, TITLE_MAX - 1).trimEnd()}…`, notes: whole };
  const rest = nl < 0 ? "" : whole.slice(nl + 1).trim();
  return { title: first, ...(rest ? { notes: rest } : {}) };
}

export function dataFor(to: Dest, text: string, when?: When): Record<string, unknown> {
  switch (to) {
    case "ask": return { prompt: text.trim() };
    case "note": return { text: text.trim() };
    case "task": return { ...titled(text), ...(when ? { due: when.start.slice(0, 10) } : {}) };
    case "event": return { ...titled(text), ...(when ? { start: when.start } : {}) };
  }
}
