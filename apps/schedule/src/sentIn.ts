// "Add to Schedule": what another app sent (the intents `create.event`, `share.text` and `share.url`), and the New event form it
// opens. Pure. Everything that arrives is untrusted: only the fields named here are read, each is cut to a length, and nothing is
// saved by reading it. The form opens filled in and the person presses Create event.
import { ORIGIN_LIMITS, appId, cutTo, isRecord, oneLine, plainText, readBack, webAddress, type Origin } from "./origin";
import { DAY_MINUTES, LIMITS, MINUTE, atMinute, dayFromKey, dayKey, daysBetween, isJoinLink, minuteOfDay, startOfDay, type WeekStart } from "./model";
import { minuteOfInput, type Draft } from "./form";
import { whereIn } from "./where";
import { readStretch, stretchSaid } from "./stretch";
import { readLine, typedDraft, type Typed } from "./typeEvent";

export const SENT_INTENTS = ["create.event", "share.text", "share.url"] as const;

/** When it is, as far as it was said: a day, minutes after midnight, minutes long. A day without a time is whole, through `last`. */
export interface When { day: number | null; start: number | null; length: number | null; last: number | null }

export interface Sent {
  /** What the sender called it, one line. May be empty. */
  title: string;
  /** The words that came with it. May be empty. */
  text: string;
  url: string | null;
  when: When | null;
  /** It came as words (`share.text`): its title may be that of the whole note they stand in, and not of what happens then. */
  words: boolean;
  /** The way back leads to one card of a session (Creative, `cardShare`): what happens is what the card says, and the title is only the session's. */
  card: boolean;
  /** A day and a time may be read from `text`: not from the notes of an event (`create.event`). */
  reads: boolean;
  origin: Origin | null;
  /** The sender means an event for everyone on this schedule, so it is not made as an Only me event instead. */
  everyone?: true;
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
  if (from.minute === null) return { day: from.day, start: null, length: null, last: to && to.day > from.day ? to.day : from.day };
  if (!to || to.minute === null) return { day: from.day, start: from.minute, length: null, last: null };
  const minutes = Math.round((atMinute(to.day, to.minute) - atMinute(from.day, from.minute)) / MINUTE);
  // The form holds one end time, under a day after the start.
  return { day: from.day, start: from.minute, length: minutes >= LIMITS.minMinutes && minutes < DAY_MINUTES ? minutes : null, last: null };
}

/** What was sent to Schedule in view params, or null when the view was opened for something else. Never throws. */
export function readSent(params: unknown): Sent | null {
  if (!isRecord(params) || !(SENT_INTENTS as readonly unknown[]).includes(params.intent)) return null;
  const data = isRecord(params.data) ? params.data : {};
  const event = params.intent === "create.event";
  const url = webAddress(data.url);
  const words = params.intent === "share.text";
  const sent = plainText(event ? data.notes : words ? data.text : data.excerpt, MAX_TEXT).trim();
  const text = words ? sent.split("\n").map(unmarked).join("\n") : sent;
  const title = oneLine(data.title, LIMITS.title);
  if (!title && !text && !url) return null;
  const app = appId(params.from), back = readBack(data.back);
  const everyone = event && data.everyone === true ? { everyone: true as const } : {};
  const named = title || firstLine(text)?.words || hostOf(url) || "";
  return {
    title, text, url, words, card: words && !!text && typeof back?.params.card === "string", reads: !event, when: event ? whenOf(data.start, data.end) : null,
    origin: app && named ? { app, title: cutTo(named, ORIGIN_LIMITS.title), ...(back ? { back } : {}), ...(url ? { url } : {}), ...everyone } : null,
    ...everyone,
  };
}

const hostOf = (url: string | null): string => { try { return url ? new URL(url).hostname.replace(/^www\./, "") : ""; } catch { return ""; } };

// ------------------------------------------------------------------ words

/** A line as a person would say it: without the marks Markdown puts before it or round a part of it. */
export const bare = (line: string): string => line
  .replace(/^\s*(?:(?:#{1,6}|>|[-*+•]|\d{1,3}[.)])\s+)+(?:\[[ xX]\]\s+)?/, "").replace(/(\*\*|__|`)(\S(?:.*?\S)?)\1/g, "$2").replace(/\s+/g, " ").trim();
/** The same for a whole line that is kept: an event's notes are plain text, so a heading loses its marks and a to-do is a list item. */
const unmarked = (line: string): string => line.slice(0, 2000)
  .replace(/^(\s*)#{1,6}\s+/, "$1").replace(/^(\s*[-*+•])\s+\[[ xX]\](?=\s)/, "$1").replace(/(\*\*|__)(\S(?:.*?\S)?)\1/g, "$2") + line.slice(2000);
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

export const DAY_WORDS = /\d|\b(?:Mon|Tue|Tues|Wed|Thu|Thur|Thurs|Fri|Sat|Sun)\b|\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|\btomorrow\b|\btmrw\b|\bin (?:an?|one|two|three) (?:day|week)/;
export const CLOCK_WORDS = /\d[:.]\d\d|\d\s*[ap]\.?m\b|\b(?:noon|midday|midnight)\b/i;
const ZONE = /\d\s*(?:[ap]\.?m\.?)?\s*\(?(UTC|GMT|[ECMP][SD]?T|CES?T|BST|IST|JST|AE[SD]T|[A-Z][a-z]+ time)\b/;

/** Machine times ("2026-12-28T10:00:00Z") as the person's own clock would say them, so the line reader can read them. */
export const spokenTimes = (s: string): string => s.replace(/\b(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:?\d\d)?(?![\d:])/g, (all, day: string, time: string, zone?: string) => {
  if (!zone) return `${day} ${time}`;
  const at = new Date(all.replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
  if (Number.isNaN(at.getTime())) return `${day} ${time}`;
  const two = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
});

/** "Dec 29: Submit the report", "due Dec 29.": the mark after a date is no part of it, and the line reader takes one for a clock time. */
const AFTER_DATE = /\b((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?(?:\s+\d{1,2}(?:st|nd|rd|th)?)?(?:,?\s+20\d\d)?)(?<=\d(?:st|nd|rd|th)?)[:.](?=\s|$)/gi;
export const plainDates = (s: string): string => s.replace(AFTER_DATE, "$1,");

export interface Found { typed: Typed; /** The last of several whole days that it names. */ last: number | null; /** The piece of text it was read from. */ from: string; /** A time zone named beside the time. */ zone: string | null }

/** A day said without its year that seems this far off has only just gone by. */
export const JUST_GONE = 270;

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
    const several = readStretch(from, { now, weekStart, names: [] }), line = plainDates(from);
    if (several) return { typed: several.typed, last: several.last, from, zone: null };
    const typed = readLine(line, { now, weekStart, names: [] });
    if (typed.day === null || typed.day < today || (typed.start !== null && atMinute(typed.day, typed.start) <= now)) return null;
    if (typed.dayNamed ? typed.start === null && (typed.day === today || !DAY_WORDS.test(from)) : !CLOCK_WORDS.test(from)) return null;
    return { typed, last: null, from, zone: typed.start === null ? null : ZONE.exec(from)?.[1] ?? null };
  };
  let day: Found | null = null, time: Found | null = null, gone: Found | null = null;
  for (const [i, piece] of pieces.entries()) {
    const found = read(piece);
    if (!found) continue;
    // "The kickoff was Dec 29": said without its year, a day this far off has only just gone by. Any other day comes before it.
    const past = found.typed.day !== null && daysBetween(today, found.typed.day) > JUST_GONE && !/(?<!\d)20\d\d(?!\d)/.test(piece);
    if (found.typed.dayNamed && found.typed.start !== null) { if (!past) return found; gone ??= found; continue; }
    if (!found.typed.dayNamed) { time ??= found; continue; }
    // "Date: Mon 28 Dec" with "Time: 10:00 to 11:00" on the next line, which names no day of its own.
    const next = pieces[i + 1];
    const both = next && CLOCK_WORDS.test(next) && !readLine(next, { now, weekStart, names: [] }).dayNamed ? read(`${piece} ${next}`) : null;
    if (both && both.typed.day === found.typed.day && both.typed.start !== null) { if (!past) return both; gone ??= both; continue; }
    if (past) gone ??= found; else day ??= found;
  }
  return day ?? gone ?? time;
}

/** "Tue, Dec 29, read from “Call with Priya Tue 10am”." and what the person should still look at. The hours are in the form. */
export function whenSaid(f: Found, now: number): string {
  const { day, start } = f.typed;
  if (day === null) return "";
  return `${stretchSaid(day, f.last ?? day, now)}, read from “${cutTo(f.from, 90)}”.${f.last !== null ? "" : start === null ? " No time was found, so it takes the whole day." : f.zone ? ` It names a time zone (${f.zone}), so check the hours.` : ""}`;
}

/** Ends as a sentence that goes on ("The review is Monday"), or starts as one about something else ("We moved it to Monday"). */
const GOES_ON = /\b(?:a|an|the|and|or|but|is|are|was|be|by|on|in|at|to|of|for|from|with|about|before|after|until|due|till|as)$/i;
const ABOUT_IT = /^(?:i|we|you|he|she|it|they|this|that|there|so|then|and|but|or)\b/i;
/**
 * What the line the time was read from says happens then: "Call with Priya Tue 10am about the hall" is a call with Priya, whatever
 * the note it stands in is called. A day alone names it only when the line is all there is. Null for a line that is no name by itself,
 * so the title that was sent stays.
 */
function saidThen(f: Found | null, alone: boolean): string | null {
  if (!f?.typed.dayNamed || (f.typed.start === null && f.last === null && !alone) || f.typed.repeat !== "none") return null;
  const name = f.typed.title.replace(/[\s,;:.–—-]+$/, "").replace(/^[\s,;:–—-]+/, "");
  const words = name.split(" ").length;
  return words >= (alone && f.typed.start === null ? 1 : 2) && words <= 10 && name.length <= 70 && /\p{L}{2}/u.test(name) && !/https?:/i.test(name) && !LABEL.test(name) && !GOES_ON.test(alone ? name.replace(/\s+due$/i, "") : name) && !ABOUT_IT.test(name) ? name : null;
}

// ------------------------------------------------------------------ the form

/** Sites people hold calls on: an address there is where to join, so it goes in Join link. Any other page goes with the notes. */
const CALLS = /(?:^|\.)(?:zoom\.us|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|meet\.jit\.si|gotomeeting\.com|gotomeet\.me|chime\.aws|around\.co|meet\.ffmuc\.net)$/i;
const isCall = (url: string): boolean => { try { return isJoinLink(url) && CALLS.test(new URL(url).hostname); } catch { return false; } };
const callIn = (text: string): string | null => [...text.matchAll(/https:\/\/[^\s<>"'`)\]]+/g)].map((m) => m[0].replace(/[.,;:!?]+$/, "")).find(isCall) ?? null;

export interface SentDraft { draft: Draft; /** What was read from the words, or empty. */ said: string; /** The length was said, so nothing may shorten it. */ exact: boolean }

/** The New event form for what was sent. `base` is the form a plain New event opens with: what was not said comes from it. */
export function sentDraft(s: Sent, o: { base: Draft; now: number; weekStart: WeekStart }): SentDraft {
  // The notes of an event another app named itself are about it, and may speak of other days: there only the name is read.
  // The place has a field of its own: the line that only said it goes.
  const { where, rest: text } = whereIn(s.text, bare), read = s.reads ? text : "";
  const sent = s.card ? "" : s.title, found = s.when ? null : findWhen(sent ? `${sent}\n${read}` : read, o.now, o.weekStart);
  let title = sent, notes = text;
  if (title) {
    if (s.words) title = saidThen(found, !text.trim().includes("\n")) ?? title;
    // A note often begins with its own title, which the form shows already.
    const first = firstLine(notes);
    if (first && first.words.toLowerCase() === s.title.toLowerCase()) notes = notes.split("\n").filter((_, i) => i !== first.at).join("\n");
  }
  if (!title) {
    const first = firstLine(text) ?? firstLine(s.text);
    if (first) {
      // "Lunch with Sam tomorrow at 1pm": the words the time was read from are not part of the name.
      const left = found && found.from === first.words && found.typed.repeat === "none" ? found.typed.title.replace(/[\s,;:–—-]+$/, "") : "";
      const name = /\p{L}{2}/u.test(left) && !LABEL.test(left) ? left : first.words;
      title = cutTo(name, LIMITS.title);
      // A long first line is a paragraph: it stays whole in the notes, and the title is its start.
      if (name.length <= LIMITS.title) notes = text.split("\n").filter((_, i) => i !== first.at).join("\n");
    } else title = hostOf(s.url);
  }
  notes = notes.replace(/\n{3,}/g, "\n\n").trim();
  const link = s.url && isCall(s.url) ? s.url : callIn(s.text) ?? "";
  const page = s.url && s.url !== link && !notes.includes(s.url) ? s.url : "";
  notes = page ? [cutWell(notes, LIMITS.notes - page.length - 2), page].filter(Boolean).join("\n\n").slice(0, LIMITS.notes) : cutWell(notes, LIMITS.notes);
  const when: When = s.when ?? (found ? { ...found.typed, last: found.typed.start === null ? found.last ?? found.typed.day : null } : { day: null, start: null, length: null, last: null });
  const typed: Typed = { title, day: when.day, dayNamed: when.day !== null, start: when.start, opens: s.when ? undefined : found?.typed.opens, length: when.length, ends: false, people: [], repeat: "none", every: 1, until: "", notes: [] };
  return {
    draft: { ...typedDraft(o.base, typed), lastDay: when.last === null ? undefined : dayKey(when.last), ...(where ? { where } : {}), notes, link, ...(s.origin ? { from: s.origin } : {}) },
    said: found ? whenSaid(found, o.now) : "",
    exact: when.length !== null || when.last !== null,
  };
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
