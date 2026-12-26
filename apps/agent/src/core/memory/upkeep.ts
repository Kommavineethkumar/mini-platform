// Upkeep of what is remembered (D162): whose words a note is in, which notes the person should look at, and the marks that
// keep a forgotten note from coming back. Pure and deterministic; no I/O, no model.
//
//   own words   a note counts as the person's own when nearly all of its words are in one thing they typed in that chat.
//               Anything else the agent learned after reading a page, a file or another app is "unconfirmed" until the person
//               says so: from a page it waits (it is not used), from a file or an app it is used but always says it.
//   to check    notes that disagree, notes nobody confirmed, and notes whose time may have passed.
//   forgotten   a one-way mark of the words, so the agent does not save them again. The words themselves are not kept.
import { DAY } from "./config";
import { contentSet, isNegated } from "./text";
import type { MemoryItem } from "./types";

// ---------------------------------------------------------------- the person's own words

/** A message longer than this is likely to hold something pasted (a mail, a page), so it does not vouch for a note. */
export const OWN_WORDS_MAX = 600;
/** Share of a note's words that must be in one message of the person's. */
export const OWN_WORDS_SHARE = 0.75;

/** Words that only say who the note is about: "The user prefers tea" is the person's "I prefer tea". */
const SUBJECT = new Set(["user", "person", "owner", "they", "their", "them"]);
/** The ways to say what someone likes or does, read as one word. */
const LIKES = /^(?:prefer|favor|favour|favorit|favourit|like|love|enjoy|use|want|need)$/;
const FORGET_CUE = /\b(?:forget|delete|remove|erase|don'?t (?:remember|save|keep)|do not (?:remember|save|keep)|stop (?:remembering|saving))\b/i;

const ASKS = /^(?:want|need)$/;

/** The words a text turns on. `strict`: wanting something now ("I want to read about X") is not liking it. */
function gist(text: string, strict = false): Set<string> {
  const out = new Set<string>();
  for (const w of contentSet(text)) if (!SUBJECT.has(w)) out.add(LIKES.test(w) && !(strict && ASKS.test(w)) ? "like" : w);
  return out;
}

/** Did the person type this themself? One message must hold nearly all of the note's words and mean the same way round. */
export function inOwnWords(note: string, said: readonly string[] | undefined): boolean {
  const want = gist(note);
  if (!want.size || !said?.length) return false;
  const plain = squash(note);
  return said.some((raw) => {
    const m = String(raw ?? "").trim();
    if (!m || m.length > OWN_WORDS_MAX || FORGET_CUE.test(m)) return false;
    // A language written without spaces reads as one long word, so the note itself must be in the message.
    if (plain.length >= 4 && squash(m).includes(plain)) return true;
    // A question states nothing ("what is FastPay?"), unless it asks to remember ("can you remember that …?").
    return m.split(/(?<=[.!?\n])\s+/).some((part) => {
      if (/\?\s*$/.test(part) && !/\b(?:remember|note|save)\b/i.test(part)) return false;
      if (isNegated(part) !== isNegated(note)) return false;
      const have = gist(part, want.size < 3);
      let n = 0;
      for (const w of want) if (have.has(w)) n++;
      return n / want.size >= OWN_WORDS_SHARE;
    });
  });
}

const squash = (s: string) => String(s ?? "").toLowerCase().normalize("NFKC").replace(/[\s.,;:!?。、！？]+/g, " ").trim();

/**
 * Has nobody but the agent vouched for this note, and had it been reading something else when it saved it? The person's
 * own notes, notes in their words, and notes they kept, settled or confirmed are never unconfirmed.
 */
export function unconfirmed(i: MemoryItem): boolean {
  if (i.type === "episode" || (i.author !== "agent" && i.author !== "dream")) return false;
  if (i.cleared || i.checkedAt || i.source.said) return false;
  return !!(i.source.flagged || i.source.web?.length || i.source.tools?.length);
}

/**
 * Is this a finished task whose outcome was written after reading a web page? What the person asked for is theirs; how it
 * ended may be the page's words, so it is not put in front of the model in a later chat on its own. One the person pinned
 * counts as read by them.
 */
export function pageTask(i: MemoryItem): boolean {
  return i.type === "episode" && !i.digest && i.author === "agent" && !i.pinned && !i.cleared && !i.checkedAt && !!i.source.web?.length;
}

/** A site's name, not the name of an app or a tool whose words stand under the same guard ("your schedule", "Slack"). */
const isSite = (s: string): boolean => /^[^\s/]+\.[^\s/.]+$/.test(s);
export const sitesIn = (web: readonly string[]): string[] => web.filter(isSite);
/** What such a task had read, in a few words: a web page only where there was one. */
export const readFrom = (i: MemoryItem): string => (!i.source.web?.length || sitesIn(i.source.web).length ? "a web page" : "words in an app that others can write");

// ---------------------------------------------------------------- forgotten notes stay forgotten

/** How long the agent does not save a forgotten note again on its own, and how many marks a scope keeps. */
export const FORGOTTEN_DAYS = 365;
export const FORGOTTEN_MAX = 200;

/** A 53-bit one-way hash (cyrb53), enough to tell notes apart. It is a mark, not a secret. */
function hash(s: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let k = 0; k < s.length; k++) {
    const c = s.charCodeAt(k);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** The mark kept in place of a note's words: the same for another order or form of them ("I prefer tea", "Prefers tea"). */
export function forgottenMark(text: string): string {
  const words = [...gist(text)].sort();
  return `#${hash(words.length ? `${words.join(" ")}${isNegated(text) ? "|not" : ""}` : squash(text))}`;
}

// ---------------------------------------------------------------- notes whose time may have passed

/** A fact nobody confirmed, changed or typed again for this long is worth asking about, however often it is used. */
export const OLD_FACT_DAYS = 180;
/** "Today", "this week": a note that says so means the time it was written. */
const SOON_DAYS = 14;
/** Old notes are asked about a few at a time, so To check never becomes a chore. */
export const OLD_AT_ONCE = 5;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DATES = [
  { re: /\b(\d{4})-(\d{2})-(\d{2})\b/g, read: (m: RegExpMatchArray) => [Number(m[1]), Number(m[2]) - 1, Number(m[3])] },
  { re: new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, "gi"), read: (m: RegExpMatchArray) => [m[3] ? Number(m[3]) : undefined, MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()), Number(m[2])] },
  { re: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?:,?\\s+(\\d{4}))?\\b`, "gi"), read: (m: RegExpMatchArray) => [m[3] ? Number(m[3]) : undefined, MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()), Number(m[1])] },
] as const;
/** Days that come round again, or that a note is about because they are past. */
const RECURS = /\b(?:birthdays?|anniversar(?:y|ies)|born|every|each|yearly|annual(?:ly)?|since|founded|started|joined|moved|graduated|married)\b/i;
const SOON = /\b(?:today|tonight|tomorrow|this (?:week|weekend|month)|next (?:week|weekend|month))\b/i;

/** The last date a note names, when that day is over. A date with no year is the first one after the note was written. */
export function dateGone(text: string, written: number, now: number): number | undefined {
  if (RECURS.test(text)) return undefined;
  let last: number | undefined;
  for (const { re, read } of DATES) {
    for (const m of text.matchAll(re)) {
      const [y, mo, d] = read(m) as [number | undefined, number, number];
      if (mo < 0 || mo > 11 || d < 1 || d > 31) continue;
      let at = Date.UTC(y ?? new Date(written).getUTCFullYear(), mo, d);
      if (y === undefined && at < written - DAY) at = Date.UTC(new Date(written).getUTCFullYear() + 1, mo, d);
      if (Number.isFinite(at) && (last === undefined || at > last)) last = at;
    }
  }
  // Over everywhere on Earth, whatever the person's time zone.
  return last !== undefined && now >= last + 2 * DAY ? last : undefined;
}

/** Why a note may be out of date, in words, or undefined. */
export function maybeOld(i: MemoryItem, now: number): string | undefined {
  if (i.type === "episode" || i.status !== "active" || i.struck) return undefined;
  const written = Math.max(i.updatedAt, i.checkedAt ?? 0);
  // Said to be still true after the date it names: they know.
  if (dateGone(i.text, i.createdAt, now) !== undefined && (!i.checkedAt || dateGone(i.text, i.createdAt, i.checkedAt) === undefined)) return "The date in this has passed.";
  if (i.checkedAt && now - i.checkedAt < OLD_FACT_DAYS * DAY) return undefined;
  if (SOON.test(i.text) && !RECURS.test(i.text) && now - written > SOON_DAYS * DAY) return `This was about the days around ${when(written)}.`;
  if (i.type === "fact" && !i.pinned && now - written > OLD_FACT_DAYS * DAY) return `Nobody has confirmed this since ${when(written)}.`;
  return undefined;
}

const when = (t: number) => new Date(t).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

// ---------------------------------------------------------------- what the person should look at

export interface MemoryChecks {
  /** Suggestions that wait for a yes. */
  waiting: MemoryItem[];
  /** Notes that say different things about one subject: two or more in each group, newest first. */
  disagree: MemoryItem[][];
  /** Notes the agent took from a page, a file or an app, that nobody confirmed. */
  outside: MemoryItem[];
  /** Notes whose time may have passed, and why: the oldest few (`OLD_AT_ONCE`). */
  old: { item: MemoryItem; why: string }[];
  /** How many things there are to look at: a disagreement counts once. */
  count: number;
}

/** Everything worth a look, each note in one place only: a disagreement first, then where it came from, then its age. */
export function memoryChecks(items: readonly MemoryItem[], now = Date.now()): MemoryChecks {
  const waiting = items.filter((i) => i.status === "proposed");
  const live = items.filter((i) => i.status === "active" && !i.struck && i.type !== "episode");
  const byId = new Map(live.map((i) => [i.id, i]));
  const taken = new Set<string>();
  const disagree: MemoryItem[][] = [];
  for (const i of live) {
    if (taken.has(i.id) || !i.conflictWith?.length) continue;
    // Follow the links, so three notes about one thing are one question.
    const group = new Map([[i.id, i]]);
    for (const x of group.values()) for (const id of x.conflictWith ?? []) { const o = byId.get(id); if (o && !taken.has(id)) group.set(id, o); }
    if (group.size < 2) continue;
    for (const id of group.keys()) taken.add(id);
    disagree.push([...group.values()].sort((a, b) => b.updatedAt - a.updatedAt));
  }
  const outside = live.filter((i) => !taken.has(i.id) && unconfirmed(i));
  for (const i of outside) taken.add(i.id);
  const old = live.flatMap((item) => {
    const why = taken.has(item.id) ? undefined : maybeOld(item, now);
    return why ? [{ item, why }] : [];
  }).sort((a, b) => a.item.updatedAt - b.item.updatedAt).slice(0, OLD_AT_ONCE);
  return { waiting, disagree, outside, old, count: waiting.length + disagree.length + outside.length + old.length };
}

// ---------------------------------------------------------------- where a note came from, in plain words

const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const APP_WORDS: Record<string, string> = { files: "your files", terminal: "a terminal", browser: "the browser", calendar: "your calendar", schedule: "your schedule", notes: "your notes", mail: "your mail", inbox: "your inbox", local_agent: "another assistant", attachment: "something you attached" };
/** The apps behind a note's tool results, as a person would name them. */
export const appsRead = (tools: readonly string[]): string => list([...new Set(tools.map((t) => { const app = t.split(".")[0] || t; return APP_WORDS[app] ?? app; }))]);

/** Who a note comes from, as the start of a sentence: "You added this", "The agent picked this up". */
export function cameFrom(i: MemoryItem): string {
  if (i.source.via === "paste") return "You pasted this from another assistant";
  if (i.source.kind === "migration" || i.author === "import") return "From your earlier notes";
  if (i.author === "external" || i.source.kind === "external") return "Another app suggested this";
  if (i.author === "person") return i.source.kind === "sheet" ? "You added this" : "You changed this after the agent saved it";
  if (i.digest) return "A summary of finished tasks";
  if (i.type === "episode") return "A task the agent finished";
  if (i.source.said) return "You said this";
  const did = i.status === "proposed" ? "wants to remember" : "saved";
  if (i.source.web?.length) return `The agent ${did} this after reading ${list(i.source.web)}`;
  if (i.source.tools?.length) return `The agent ${did} this after looking at ${appsRead(i.source.tools)}`;
  if (i.status === "proposed") return "The agent wants to remember this";
  if (i.author === "dream") return "The agent put this together from other notes";
  return "The agent picked this up";
}
