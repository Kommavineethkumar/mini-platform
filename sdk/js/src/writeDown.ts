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

/** Minutes after midnight for "3pm", "at 3", "15:00", "noon". An hour with neither half is read between 7 in the morning and 7 at night. */
function timeIn(s: string): number | null {
  if (/\bnoon\b/i.test(s)) return 720;
  const half = /\b(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?m\b/i.exec(s);
  if (half) { const h = Number(half[1]), m = Number(half[2] ?? 0); return h >= 1 && h <= 12 && m < 60 ? ((h % 12) + (half[3].toLowerCase() === "p" ? 12 : 0)) * 60 + m : null; }
  const clock = /(?:^|[^\d:.])(\d{1,2}):(\d{2})(?![\d:])/.exec(s) ?? /\bat\s+(\d{1,2})(?![\d:.%])\b/i.exec(s);
  if (!clock) return null;
  const h = Number(clock[1]), m = Number(clock[2] ?? 0);
  if (h > 23 || m > 59) return null;
  return (h >= 1 && h < 7 && clock[1].length === 1 ? h + 12 : h) * 60 + m;
}

function dayIn(s: string, now: Date): Date | null {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const plus = (n: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
  const iso = /\b(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(s);
  if (iso) return real(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  if (/\btomorrow\b/i.test(s)) return plus(1);
  if (/\b(?:today|tonight)\b/i.test(s)) return today;
  const dm = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+${MONTH}\\b`, "i").exec(s), md = new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\d:])\\b`, "i").exec(s);
  const date = dm ? { d: Number(dm[1]), m: dm[2] } : md ? { d: Number(md[2]), m: md[1] } : null;
  if (date) {
    const m = MONTHS.indexOf(date.m.slice(0, 3).toLowerCase());
    const here = real(today.getFullYear(), m, date.d);
    return here && here >= today ? here : real(today.getFullYear() + 1, m, date.d);
  }
  const wd = new RegExp(`\\b(${DAYS.join("|")})\\b(?!['’]s)`, "i").exec(s);
  if (wd) { const n = (DAYS.indexOf(wd[1].toLowerCase()) - today.getDay() + 7) % 7; return plus(n || 7); }
  return null;
}

/** The day (and time) a line of plain English names, the next one to come, or undefined. Addresses are not read: they are full of numbers. */
export function whenIn(text: string, now: number): When | undefined {
  const s = text.slice(0, 400).replace(/\b(?:https?:\/\/|www\.)\S+/gi, " "), at = new Date(now);
  const day = dayIn(s, at), min = timeIn(s);
  if (!day && min === null) return undefined;
  let d = day ?? new Date(at.getFullYear(), at.getMonth(), at.getDate());
  // A time on its own is the next time the clock shows it.
  if (!day && min !== null && min <= at.getHours() * 60 + at.getMinutes()) d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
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
