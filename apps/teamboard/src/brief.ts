// Conversations as briefs (Labs, Board's own `labsInboxBrief` setting, off by default): what a conversation still asks for,
// which days it names, what was agreed, and whose turn it is. Pure, and worked out on this device from the messages already
// loaded: no model reads them and nothing is sent.
//
// It says only what it can point at. Every line it finds keeps the message and the place in the text it came from, so the
// screen can take the reader there. What it is not sure of ("5/3", "last Friday", "if we go with B") it leaves out.
import type { Address, ChatMessage, Conversation, Message } from "@mini/types";
import { previewText, type Names } from "@mini/sdk/conversations";
import { parseDay } from "./listTasks";

// ---------------------------------------------------------------- the lines of a message

/** A sentence of a body, with where it stands in it (offsets into the body as it was sent). */
export interface Line { start: number; end: number; text: string; question: boolean; quoted: boolean }

type Segmenter = { segment(s: string): Iterable<{ segment: string; index: number }> };
let sentences: Segmenter | null | undefined;
/** The platform's own sentence breaker, which knows more languages than a pattern does; null where there is none. */
function segmenter(): Segmenter | null {
  if (sentences !== undefined) return sentences;
  const S = (Intl as unknown as { Segmenter?: new (l: undefined, o: { granularity: "sentence" }) => Segmenter }).Segmenter;
  sentences = S ? new S(undefined, { granularity: "sentence" }) : null;
  return sentences;
}
function split(row: string): { text: string; at: number }[] {
  const s = segmenter();
  if (s) {
    // It ends a sentence at every "?", also inside an address ("example.com/a?b=c"), so a part with no space after it goes on.
    const out: { text: string; at: number }[] = [];
    for (const x of s.segment(row)) {
      const before = out.at(-1);
      if (before && /[.?!]$/.test(before.text)) before.text += x.segment;
      else out.push({ text: x.segment, at: x.index });
    }
    return out;
  }
  return [...row.matchAll(/[^.!?？؟。]+(?:[.!?？؟。]+|$)\s*/gu)].map((m) => ({ text: m[0], at: m.index }));
}

const QUESTION = /[?？؟](?:["'”’)\]\s\p{Extended_Pictographic}]|\uFE0F)*$/u;
/** Said to be friendly, not to be answered. */
const GREETING = /^(?:hi|hey|hello)?[\s,!]*(?:how are (?:you|things)|how(?:'|’)?s it going|how(?:'|’)?s everything|all well|you ok(?:ay)?)\b[^?]{0,24}\?/i;

export function linesOf(body: string): Line[] {
  const out: Line[] = [];
  let from = 0;
  for (const row of body.split("\n")) {
    const quoted = /^\s*>/.test(row);
    for (const part of quoted ? [{ text: row, at: 0 }] : split(row)) {
      const lead = part.text.length - part.text.trimStart().length;
      const text = part.text.trim();
      if (!text) continue;
      const start = from + part.at + lead;
      out.push({ start, end: start + text.length, text, quoted, question: !quoted && QUESTION.test(text) && /\p{L}/u.test(text) && !GREETING.test(text) });
    }
    from += row.length + 1;
  }
  return out;
}

// ---------------------------------------------------------------- an answer to one line

/** The most of a line that is quoted back. */
const QUOTE_MAX = 240;
const flat = (line: string, names: Names): string => previewText(line, names, QUOTE_MAX);

/**
 * An answer to one line, as it is sent: the line as a quote, then the words. It is a plain message that points at the one it
 * answers (`replyTo`), so a Mini without this reads it as a quote and a reply. A person named in the line is quoted by name,
 * not by address, so quoting never mentions them again.
 */
export const answerBody = (line: string, words: string, names: Names): string => `> ${flat(line, names)}\n\n${words.trim()}`;

/** What an answer quotes and what it says, or null for a message that is not one. */
export function readAnswer(m: Pick<ChatMessage, "body" | "replyTo">): { quote: string; words: string } | null {
  if (!m.replyTo) return null;
  const at = /^> ([^\n]+)\n\s*\n?([\s\S]*\S[\s\S]*)$/.exec(m.body);
  return at?.[1] && at[2] ? { quote: at[1].trim(), words: at[2].trim() } : null;
}

/** The line of `parent` an answer quotes, or null when the words are not in it any more. */
export function answeredLine(parent: Message, quote: string, names: Names): Line | null {
  return linesOf(parent.body).find((l) => !l.quoted && flat(l.text, names) === quote) ?? null;
}

export interface Answer { message: ChatMessage; words: string }
/** Every answer by the line it answers: `<message id>:<start>`. */
export type Answers = ReadonlyMap<string, readonly Answer[]>;
export const lineKey = (messageId: string, line: Pick<Line, "start">): string => `${messageId}:${line.start}`;

export function answersOf(items: readonly ChatMessage[], names: Names): Answers {
  const byId = new Map<string, Message>();
  for (const m of items) if (!m.pending && !m.notice) byId.set(m.id, m);
  const out = new Map<string, Answer[]>();
  for (const m of items) {
    const parent = m.replyTo ? byId.get(m.replyTo) : undefined;
    const said = parent && readAnswer(m);
    const line = said && answeredLine(parent, said.quote, names);
    if (!line) continue;
    const key = lineKey(parent.id, line);
    out.set(key, [...(out.get(key) ?? []), { message: m, words: said.words }]);
  }
  return out;
}

// ---------------------------------------------------------------- days

/** The day of a moment on this device's clock, `YYYY-MM-DD`. */
export function dayAt(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const WEEKDAY = "mon(?:day)?|tues?(?:day)?|wed(?:nesday)?|thur?s?(?:day)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?";
const DAY_WORDS = new RegExp(
  `\\b(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTH})\\b\\.?(?:,?\\s+\\d{4}\\b)?|(?:${MONTH})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?:,?\\s+\\d{4}\\b)?|today|tomorrow|(?:(?:this|next)\\s+)?(?:${WEEKDAY}))\\b`, "giu");
/** A weekday or "today" that looks back, or names a habit. */
const LOOKS_BACK = /\b(?:last|past|since|every|each|previous)\s+$/i;
/** Written small, these are words more often than days ("I sat down", "we may 5"), so they count only with a capital. */
const SMALL_WORDS = /^(?:sat|sun|mon|wed|fri)$|\bmay\b/;

/** The days a line names, counted from the day it was written, each once. */
export function daysIn(line: string, written: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(DAY_WORDS)) {
    const words = m[0];
    if (LOOKS_BACK.test(line.slice(0, m.index))) continue;
    if (SMALL_WORDS.test(words)) continue;
    const day = parseDay(words, written);
    if (day && !out.includes(day)) out.push(day);
  }
  return out;
}

// ---------------------------------------------------------------- what a conversation holds

/** A line worth going back to, and the message it is in. */
export interface Point { key: string; message: Message; line: Line }
export interface DayPoint extends Point { day: string }
export interface Brief {
  /** Questions still waiting, oldest first: no answer to that line, and nothing written after it but answers to other lines. */
  open: Point[];
  /** The days named, each with the last line that named it, earliest first. */
  days: DayPoint[];
  agreed: Point[];
}

// English only, like the other words Mini reads by pattern: in another language nothing is listed rather than something wrong.
const AGREED = /\b(?:let(?:'|’)?s go with|going with|we(?:'|’)?ll go with|(?:we |have |has |is |are |was )?(?:decided|agreed|approved|confirmed)|signed off)\b/i;
const NOT_YET = /\b(?:not|never|if|once|when|unless|until|before|should|could|would|can|to be|waiting|needs?|yet)\b|n(?:'|’)t\b/i;

export function briefOf(items: readonly ChatMessage[], answers: Answers): Brief {
  const said = items.filter((m): m is Message => !m.pending && !m.notice);
  const open: Point[] = [], agreed: Point[] = [], days = new Map<string, DayPoint>();
  // An answer to one line settles that line and leaves the message's other questions waiting; any other reply is taken to
  // have seen them all, since nothing says otherwise.
  const pinned = new Set([...answers.values()].flat().map((a) => a.message));
  for (const [i, m] of said.entries()) {
    const written = dayAt(m.at);
    const waits = !said.slice(i + 1).some((later) => later.from !== m.from && !pinned.has(later));
    for (const line of linesOf(m.body)) {
      if (line.quoted) continue;
      const point: Point = { key: lineKey(m.id, line), message: m, line };
      if (line.question && waits && !answers.has(point.key)) open.push(point);
      else if (!line.question && AGREED.test(line.text) && !NOT_YET.test(line.text)) agreed.push(point);
      for (const day of daysIn(line.text, written)) days.set(day, { ...point, day });
    }
  }
  return { open, agreed, days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)) };
}

// ---------------------------------------------------------------- whose turn

export type Turn = "yours" | "theirs" | "settled";
const CLOSING = /^(?:(?:ok(?:ay)?|great|perfect|lovely)[,.!\s]*)?(?:thanks|thank you|many thanks|sounds good|works for me|all set|all good|got it|done|agreed|approved|confirmed|will do|great|perfect|ok(?:ay)?)\b/i;
const names = (body: string, a: Address): boolean => body.includes(`@{${a}}`);

/** The last messages of a conversation that are enough to say whose turn it is, without opening it. */
export const RECENT = 8;
export interface Standing {
  turn: Turn | null;
  /** For `yours`: the line that asks, who asked and when, and how many more questions wait with it. */
  ask?: { text: string; from: string; at: number; more: number; message: string; line?: Pick<Line, "start"> };
}

/**
 * Where a conversation stands, by its last few messages. A question to the reader stays theirs to answer while others talk on
 * or answer the lines beside it. One that names nobody is asked of the reader in a pair or a mail; in a channel, of whoever knows.
 */
export function standingOf(c: Pick<Conversation, "kind" | "members">, recent: readonly ChatMessage[], me: Address, called: Names): Standing {
  const said = recent.filter((m): m is Message => !m.pending && !m.notice);
  const last = said.at(-1);
  if (!last || !c.members.includes(me)) return { turn: null };
  const { open } = briefOf(said, answersOf(said, called));
  const mine = said.map((m) => m.from).lastIndexOf(me);
  const named = said.slice(mine + 1).filter((m) => names(m.body, me));
  const pair = c.members.length === 2;
  const asked = open.filter((q) => q.message.from !== me && (names(q.message.body, me) || pair || (c.kind === "mail" && !q.message.body.includes("@{"))));
  // Naming the reader asks for them also where others have written since, or no question mark was used.
  const call = named.at(-1);
  if (call || asked.length) {
    const from = asked[0]?.message ?? call ?? last;
    const line = asked[0]?.line ?? linesOf(from.body).find((l) => l.question) ?? linesOf(from.body).find((l) => names(l.text, me));
    return { turn: "yours", ask: { text: line?.text ?? from.body, from: from.from, at: from.at, more: Math.max(0, asked.length - 1), message: from.id, ...(line ? { line: { start: line.start } } : {}) } };
  }
  if (open.some((q) => q.message.from === me)) return { turn: "theirs" };
  const lines = linesOf(readAnswer({ body: last.body, replyTo: "x" })?.words ?? last.body).filter((l) => !l.quoted);
  const closes = !lines.some((l) => l.question) && lines.length > 0 && lines.length <= 2 && CLOSING.test(lines[0]?.text ?? "");
  return { turn: closes && c.kind !== "channel" ? "settled" : null };
}

// ---------------------------------------------------------------- the days along the foot

export interface Stop {
  key: string; day: string; kind: "said" | "today" | "coming";
  /** `said`: how many messages, who wrote them (first to write first) and the first one's row. */
  count: number; who: string[]; first?: string;
  /** `coming`: the line that names the day. */
  point?: DayPoint;
}
const SAID_MAX = 12, COMING_MAX = 6;

/**
 * One row of days: the ones people wrote on, today, and the ones ahead that the messages name. Empty when it would say
 * nothing the messages do not already (one day, and none ahead).
 */
export function stopsOf(items: readonly ChatMessage[], days: readonly DayPoint[], today: string): Stop[] {
  const said = new Map<string, Stop>();
  for (const m of items) {
    if (m.pending || m.notice) continue;
    const day = dayAt(m.at);
    const stop = said.get(day) ?? { key: `said:${day}`, day, kind: "said" as const, count: 0, who: [], first: m.id };
    stop.count++;
    if (!stop.who.includes(m.from)) stop.who.push(m.from);
    said.set(day, stop);
  }
  const past = [...said.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(-SAID_MAX);
  const ahead = days.filter((d) => d.day > today).slice(0, COMING_MAX)
    .map((point): Stop => ({ key: `coming:${point.day}`, day: point.day, kind: "coming", count: 0, who: [], point }));
  if (past.length + ahead.length < 2) return [];
  const now: Stop[] = ahead.length && !said.has(today) ? [{ key: "today", day: today, kind: "today", count: 0, who: [] }] : [];
  return [...past, ...now, ...ahead];
}

/** "Today", "Tomorrow", "Yesterday", "Wed, Feb 3", with the year when it is another one. */
export function dayLabel(day: string, today: string): string {
  const at = (d: string) => { const [y, m, n] = d.split("-").map(Number); return Date.UTC(y ?? 0, (m ?? 1) - 1, n ?? 1); };
  const away = Math.round((at(day) - at(today)) / 86_400_000);
  if (away === 0) return "Today";
  if (away === 1) return "Tomorrow";
  if (away === -1) return "Yesterday";
  return new Date(at(day)).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC", ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}) });
}

/** Words for a small space, cut at a word. */
export function short(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${(cut.lastIndexOf(" ") > max / 2 ? cut.slice(0, cut.lastIndexOf(" ")) : cut).replace(/[\s,;:–-]+$/u, "")}…`;
}
