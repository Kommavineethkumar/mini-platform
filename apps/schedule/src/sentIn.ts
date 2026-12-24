// "Add to Schedule": what another app sent (the intents `create.event`, `share.text` and `share.url`), and the New event form it
// opens. Pure. Everything that arrives is untrusted: only the fields named here are read, each is cut to a length, and nothing is
// saved by reading it. The form opens filled in and the person presses Create event.
import { ORIGIN_LIMITS, appId, cutTo, isRecord, oneLine, plainText, readBack, webAddress, type Origin } from "./origin";
import { DAY_MINUTES, LIMITS, MINUTE, atMinute, clock, dayFromKey, isJoinLink, minuteOfDay, rangeLabel, startOfDay, type WeekStart } from "./model";
import { minuteOfInput, type Draft } from "./form";
import { daySaid, readLine, typedDraft, type Typed } from "./typeEvent";

export const SENT_INTENTS = ["create.event", "share.text", "share.url"] as const;

/** When it is, as far as it was said: a day, minutes after midnight, minutes long. */
export interface When { day: number | null; start: number | null; length: number | null }

export interface Sent {
  /** What the sender called it, one line. May be empty. */
  title: string;
  /** The words that came with it. May be empty. */
  text: string;
  url: string | null;
  when: When | null;
  origin: Origin | null;
}

/** How much of what arrives is looked at, how much of that is read for a date, and in how many pieces. */
const MAX_TEXT = 20_000, MAX_READ = 6000, MAX_PIECE = 300, MAX_PIECES = 60;

/** One end of a time as an app may give it: unix ms, or a local `YYYY-MM-DD` with or without `THH:MM`. */
function moment(v: unknown): { day: number; minute: number | null } | null {
  if (typeof v === "number") return Number.isSafeInteger(v) && v > 0 && v < 7_258_118_400_000 ? { day: startOfDay(v), minute: minuteOfDay(v) } : null;
  if (typeof v !== "string") return null;
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d{1,3})?)?)?$/.exec(v.trim());
  const day = m?.[1] ? dayFromKey(m[1]) : null;
  if (!m || day === null) return null;
  const minute = m[2] === undefined ? null : minuteOfInput(m[2]);
  return m[2] !== undefined && minute === null ? null : { day, minute };
}

function whenOf(start: unknown, end: unknown): When | null {
  const from = moment(start), to = moment(end);
  if (!from) return null;
  if (from.minute === null || !to || to.minute === null) return { day: from.day, start: from.minute, length: null };
  const minutes = Math.round((atMinute(to.day, to.minute) - atMinute(from.day, from.minute)) / MINUTE);
  // The form holds one end time, under a day after the start.
  return { day: from.day, start: from.minute, length: minutes >= LIMITS.minMinutes && minutes < DAY_MINUTES ? minutes : null };
}

/** What was sent to Schedule in view params, or null when the view was opened for something else. Never throws. */
export function readSent(params: unknown): Sent | null {
  if (!isRecord(params) || !(SENT_INTENTS as readonly unknown[]).includes(params.intent)) return null;
  const data = isRecord(params.data) ? params.data : {};
  const event = params.intent === "create.event";
  const url = webAddress(data.url);
  const text = plainText(event ? data.notes : params.intent === "share.url" ? data.excerpt : data.text, MAX_TEXT).trim();
  const title = oneLine(data.title, LIMITS.title);
  if (!title && !text && !url) return null;
  const app = appId(params.from), back = readBack(data.back);
  const named = title || firstLine(text)?.words || hostOf(url) || "";
  return {
    title, text, url, when: event ? whenOf(data.start, data.end) : null,
    origin: app && named ? { app, title: cutTo(named, ORIGIN_LIMITS.title), ...(back ? { back } : {}), ...(url ? { url } : {}) } : null,
  };
}

const hostOf = (url: string | null): string => { try { return url ? new URL(url).hostname.replace(/^www\./, "") : ""; } catch { return ""; } };

// ------------------------------------------------------------------ words

/** A line as a person would say it: without the marks Markdown puts before it or round a part of it. */
const bare = (line: string): string => line
  .replace(/^\s*(?:(?:#{1,6}|>|[-*+•]|\d{1,3}[.)])\s+)+(?:\[[ xX]\]\s+)?/, "").replace(/(\*\*|__|`)(\S(?:.*?\S)?)\1/g, "$2").replace(/\s+/g, " ").trim();
/** "When: Mon 28 Dec" and the like say something about the event; they do not name it. */
const LABEL = /^(?:when|dates?|times?|where|place|location|starts?|ends?|day)\s*(?::|$)/i;
const ONLY_ADDRESS = /^<?https?:\/\/\S+>?$/i;

/** The first line that names something, and where it stands among the lines. */
function firstLine(text: string): { words: string; at: number } | null {
  const lines = text.split("\n");
  let second: { words: string; at: number } | null = null;
  for (let at = 0; at < lines.length; at++) {
    const words = bare((lines[at] ?? "").slice(0, 2000));
    if (!/[\p{L}\p{N}]/u.test(words) || ONLY_ADDRESS.test(words)) continue;
    if (!LABEL.test(words)) return { words, at };
    second ??= { words, at };
  }
  return second;
}

/** Cut to `max` at the end of a line, a sentence or a word, whichever leaves most of it. */
function cutWell(text: string, max: number): string {
  if (text.length <= max) return text;
  const part = text.slice(0, max - 1), at = Math.max(part.lastIndexOf("\n"), part.lastIndexOf(" "));
  return cutTo(at > max / 2 ? `${part.slice(0, at).trimEnd()}…` : text, max);
}

// ------------------------------------------------------------------ the date in the words

const DAY_WORDS = /\d|\b(?:Mon|Tue|Tues|Wed|Thu|Thur|Thurs|Fri|Sat|Sun)\b|\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|\btomorrow\b|\btmrw\b|\bin (?:an?|one|two|three) (?:day|week)/;
const CLOCK_WORDS = /\d[:.]\d\d|\d\s*[ap]\.?m\b|\b(?:noon|midday|midnight)\b/i;
const ZONE = /\d\s*(?:[ap]\.?m\.?)?\s*\(?(UTC|GMT|[ECMP][SD]?T|CES?T|BST|IST|JST|AE[SD]T|[A-Z][a-z]+ time)\b/;

/** Machine times ("2026-12-28T10:00:00Z") as the person's own clock would say them, so the line reader can read them. */
const spokenTimes = (s: string): string => s.replace(/\b(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:?\d\d)?(?![\d:])/g, (all, day: string, time: string, zone?: string) => {
  if (!zone) return `${day} ${time}`;
  const at = new Date(all.replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
  if (Number.isNaN(at.getTime())) return `${day} ${time}`;
  const two = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
});

export interface Found { typed: Typed; /** The piece of text it was read from. */ from: string; /** A time zone named beside the time. */ zone: string | null }

/**
 * The first day and time still ahead that the words name, read piece by piece (a line, or a sentence of a long one) with the same
 * reader as a typed event. A piece with both a day and a time comes before one with a day only, and that before one with a time
 * only. People, repeats and lengths alone are left for the person: prose says those about other things too.
 */
export function findWhen(text: string, now: number, weekStart: WeekStart): Found | null {
  const pieces: string[] = [];
  for (const line of spokenTimes(text.slice(0, MAX_READ)).split("\n")) {
    for (const piece of line.split(/(?<=[.!?])\s+(?=\p{Lu})/u)) if (piece.trim() && pieces.length < MAX_PIECES) pieces.push(bare(piece.slice(0, 2 * MAX_PIECE)).slice(0, MAX_PIECE));
  }
  const today = startOfDay(now);
  const read = (from: string): Found | null => {
    if (!DAY_WORDS.test(from) && !CLOCK_WORDS.test(from)) return null;
    const typed = readLine(from, { now, weekStart, names: [] });
    if (typed.day === null || typed.day < today || (typed.start !== null && atMinute(typed.day, typed.start) <= now)) return null;
    if (typed.dayNamed ? typed.start === null && (typed.day === today || !DAY_WORDS.test(from)) : !CLOCK_WORDS.test(from)) return null;
    return { typed, from, zone: typed.start === null ? null : ZONE.exec(from)?.[1] ?? null };
  };
  let day: Found | null = null, time: Found | null = null;
  for (const [i, piece] of pieces.entries()) {
    const found = read(piece);
    if (!found) continue;
    if (found.typed.dayNamed && found.typed.start !== null) return found;
    if (!found.typed.dayNamed) { time ??= found; continue; }
    // "Date: Mon 28 Dec" with "Time: 10:00 to 11:00" on the next line, which names no day of its own.
    const next = pieces[i + 1];
    const both = next && CLOCK_WORDS.test(next) && !readLine(next, { now, weekStart, names: [] }).dayNamed ? read(`${piece} ${next}`) : null;
    if (both && both.typed.day === found.typed.day && both.typed.start !== null) return both;
    day ??= found;
  }
  return day ?? time;
}

/** "Read from the text: Mon, Dec 28, 10:00." and what the person should still look at. */
export function whenSaid(f: Found, now: number, hour12: boolean): string {
  const { day, start, length } = f.typed;
  if (day === null) return "";
  // An ordinary day tells a clock time: the real one may be a day on which clocks change.
  const at = (minute: number) => new Date(2001, 0, 1, 0, minute).getTime();
  const time = start === null ? "" : `, ${length !== null ? rangeLabel(at(start), at(start + length), hour12) : clock(at(start), hour12)}`;
  return `Read from the text: ${daySaid(day, now)}${time}.${start === null ? " No time was found, so check the hours." : f.zone ? ` It names a time zone (${f.zone}), so check the hours.` : ""}`;
}

// ------------------------------------------------------------------ the form

/** Sites people hold calls on: an address there is where to join, so it goes in Join link. Any other page goes with the notes. */
const CALLS = /(?:^|\.)(?:zoom\.us|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|meet\.jit\.si|gotomeeting\.com|gotomeet\.me|chime\.aws|around\.co|meet\.ffmuc\.net)$/i;
const isCall = (url: string): boolean => { try { return isJoinLink(url) && CALLS.test(new URL(url).hostname); } catch { return false; } };
const callIn = (text: string): string | null => [...text.matchAll(/https:\/\/[^\s<>"'`)\]]+/g)].map((m) => m[0].replace(/[.,;:!?]+$/, "")).find(isCall) ?? null;

export interface SentDraft { draft: Draft; /** What was read from the words, or empty. */ said: string; /** The length was said, so nothing may shorten it. */ exact: boolean }

/** The New event form for what was sent. `base` is the form a plain New event opens with: what was not said comes from it. */
export function sentDraft(s: Sent, o: { base: Draft; now: number; weekStart: WeekStart; hour12: boolean }): SentDraft {
  const found = s.when ? null : findWhen(s.title ? `${s.title}\n${s.text}` : s.text, o.now, o.weekStart);
  let title = s.title, notes = s.text;
  if (!title) {
    const first = firstLine(s.text);
    if (first) {
      // "Lunch with Sam tomorrow at 1pm": the words the time was read from are not part of the name.
      const left = found && found.from === first.words && found.typed.repeat === "none" ? found.typed.title.replace(/[\s,;:–—-]+$/, "") : "";
      const name = /\p{L}{2}/u.test(left) && !LABEL.test(left) ? left : first.words;
      title = cutTo(name, LIMITS.title);
      // A long first line is a paragraph: it stays whole in the notes, and the title is its start.
      if (name.length <= LIMITS.title) notes = s.text.split("\n").filter((_, i) => i !== first.at).join("\n");
    } else title = hostOf(s.url);
  }
  notes = notes.replace(/\n{3,}/g, "\n\n").trim();
  const link = s.url && isCall(s.url) ? s.url : callIn(s.text) ?? "";
  const page = s.url && s.url !== link && !notes.includes(s.url) ? s.url : "";
  notes = page ? [cutWell(notes, LIMITS.notes - page.length - 2), page].filter(Boolean).join("\n\n").slice(0, LIMITS.notes) : cutWell(notes, LIMITS.notes);
  const when: When = s.when ?? (found ? found.typed : { day: null, start: null, length: null });
  const typed: Typed = { title, day: when.day, dayNamed: when.day !== null, start: when.start, length: when.length, ends: false, people: [], repeat: "none", every: 1, until: "", notes: [] };
  return {
    draft: { ...typedDraft(o.base, typed), notes, link, ...(s.origin ? { from: s.origin } : {}) },
    said: found ? whenSaid(found, o.now, o.hour12) : "",
    exact: when.length !== null,
  };
}

// ------------------------------------------------------------------ opening one event

/** `{ event, day? }` in view params: the event to open, and which day of a series. */
export interface EventRef { event: string; day?: string }

export function readEventRef(params: unknown): EventRef | null {
  if (!isRecord(params) || typeof params.event !== "string" || !/^[\x21-\x7e]{1,200}$/.test(params.event)) return null;
  const day = typeof params.day === "string" && dayFromKey(params.day) !== null ? params.day : undefined;
  return { event: params.event, ...(day ? { day } : {}) };
}

/**
 * View params come back when Mini or this frame reloads, and what they asked for may be done with. One hand-off to one pane is
 * known by the pane and a short sum of the params, so it is offered again only while nobody has dealt with it.
 */
export const DONE_KEY = "schedule.sent.v1", DONE_MAX = 40;
export function handoffKey(instance: unknown, params: unknown): string {
  let h = 5381;
  for (const c of JSON.stringify(params) ?? "") h = (Math.imul(h, 33) ^ (c.codePointAt(0) ?? 0)) >>> 0;
  return `${typeof instance === "string" ? instance.slice(0, 80) : ""}/${h.toString(36)}`;
}
export const readDone = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length < 120).slice(-DONE_MAX) : []);
export const withDone = (list: string[], key: string): string[] => [...list.filter((k) => k !== key), key].slice(-DONE_MAX);
