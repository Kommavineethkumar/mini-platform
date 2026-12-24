// Finding by when, not by name: "notes from last week", "files changed this morning", "tasks due friday", "done yesterday",
// "budget notes from monday", "what did I do yesterday". This file reads the phrase: which kind of thing, which words, which
// stretch of time, and what happened to it then. Pure: byTimeAsk.ts asks the apps, frame/palette/byTime.ts says it in rows.
//
// Only a whole phrase counts. Without a kind and a time (or "my tasks") a text is a search like any other, a question about the
// days ahead belongs to dayGlance.ts, and a line that begins like something to do ("send the notes from monday") is not read.
//
// A weekday, a date and a month go through quick add's own reader (`dayAlone`), asked from a while back, so that it answers with
// the last one instead of the next. Days are local midnights stepped by date, so a clock change moves nothing. English only.
import { readGlance } from "./dayGlance";
import { addDays, atMinute, dateOrder, dayAlone, startOfDay, type Reading } from "./quickAdd";

export type ByKind = "note" | "file" | "pdf" | "picture" | "task" | "page" | "bookmark" | "chat" | "notebook" | "event" | "session" | "any";
/** What happened to it in that time. `""`: whatever its app keeps a time of. */
export type ByWhat = "" | "changed" | "made" | "opened" | "done" | "due";
/** How a stretch of time is said: words as they are, or a day or a month to write in this person's way. */
export interface Said { prep: "" | "on" | "in" | "since"; text?: string; day?: number; month?: number }
/** `to` is the first moment after it. */
export interface TimeSpan { from: number; to: number; said: Said }
export interface ByTime {
  kind: ByKind;
  what: ByWhat;
  /** Words it has to hold as well. */
  words: string;
  span: TimeSpan | null;
  /** Tasks only: still open, past their day, this person's own. */
  open?: true; late?: true; mine?: true;
  /** No kind was said, or only a year beside it, so it may as well be a title: shown only when something is found. */
  quiet?: true;
}
export interface ByTimeReading extends Reading {
  /** The first day of this person's week, 0 for Sunday. */
  weekStart: number;
  /** An app with live sessions is on (liveSessions.ts). Without one, "sessions" is a word like any other. */
  sessions?: boolean;
}

/** The first day of the week where the person is, as the Schedule has it. Monday when the device does not say. */
export function weekStartOf(locale?: string): number {
  try {
    const l = new Intl.Locale(locale ?? navigator.language) as Intl.Locale & { weekInfo?: { firstDay?: number }; getWeekInfo?: () => { firstDay?: number } };
    return ((l.getWeekInfo?.() ?? l.weekInfo)?.firstDay ?? 1) % 7;
  } catch { return 1; }
}

let kept: Omit<ByTimeReading, "now"> | null = null;
/** How this person writes dates and starts a week, worked out once. */
export const readingAt = (now: number, sessions = false): ByTimeReading => { kept ??= { order: dateOrder(), weekStart: weekStartOf() }; return { now, ...kept, sessions }; };

// ---------------------------------------------------------------- when

const HOUR = 60 * 60_000;
/** The parts of a day, in hours. A night runs into the next morning. */
const PART: Record<string, readonly [number, number]> = { morning: [0, 12], afternoon: [12, 18], evening: [18, 24], night: [18, 29] };
const COUNT: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const countOf = (w: string): number => COUNT[w] ?? Number(w);
const N = "\\d{1,3}|an?|one|two|three|four|five|six";
const WEEKDAY = /^(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)$/;
const RANGE = new RegExp(`^(last|past|next)\\s+(?:(${N})\\s+)?(hour|day|week|month|year)s?$`);
const AGO = new RegExp(`^(${N})\\s+(day|week|month)s?\\s+ago$`);

const monthStart = (t: number, n = 0): number => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth() + n, 1).getTime(); };
/** The same day `n` months on; the last day of a month that has no such day. */
const monthsFrom = (t: number, n: number): number => { const d = new Date(t), last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0); return Math.min(last.getTime(), new Date(last.getFullYear(), last.getMonth(), d.getDate()).getTime()); };
const partOf = (day: number, part: string, text: string): TimeSpan => { const [a, b] = PART[part] ?? [0, 24]; return { from: atMinute(day, a * 60), to: atMinute(day, b * 60), said: { prep: "", text } }; };

/** The stretch of time these words name, or null. `r.now` is in it, before it or after it: the caller knows which it can use. */
export function spanOf(words: string, r: ByTimeReading): TimeSpan | null {
  const w = words.toLowerCase().trim().replace(/^the\s+/, ""), today = startOfDay(r.now);
  const span = (from: number, to: number, text: string, prep: Said["prep"] = ""): TimeSpan => ({ from, to, said: { prep, text } });
  const oneDay = (day: number, text?: string): TimeSpan => ({ from: day, to: addDays(day, 1), said: text ? { prep: "", text } : { prep: "on", day } });
  const week = addDays(today, -((new Date(today).getDay() - r.weekStart + 7) % 7));
  switch (w) {
    case "today": case "earlier today": return oneDay(today, "today");
    case "yesterday": return oneDay(addDays(today, -1), "yesterday");
    case "tomorrow": return oneDay(addDays(today, 1), "tomorrow");
    case "last night": return partOf(addDays(today, -1), "night", w);
    case "tonight": return partOf(today, "evening", w);
    case "this week": return span(week, addDays(week, 7), w);
    case "last week": return span(addDays(week, -7), week, w);
    case "next week": return span(addDays(week, 7), addDays(week, 14), w);
    case "this month": return span(monthStart(today), monthStart(today, 1), w);
    case "last month": return span(monthStart(today, -1), monthStart(today), w);
    case "next month": return span(monthStart(today, 1), monthStart(today, 2), w);
    case "this weekend": case "last weekend": case "weekend": {
      const sinceSat = (new Date(today).getDay() + 1) % 7, sat = addDays(today, -sinceSat);
      // On a weekend "last weekend" is the one before; from Monday on, "this weekend" is the one ahead.
      const from = w === "this weekend" ? (sinceSat < 2 ? sat : addDays(sat, 7)) : w === "last weekend" && sinceSat < 2 ? addDays(sat, -7) : sat;
      return span(from, addDays(from, 2), w === "weekend" ? "the weekend" : w, w === "weekend" ? "on" : "");
    }
    case "this year": case "last year": { const y = new Date(today).getFullYear() - (w === "last year" ? 1 : 0); return span(new Date(y, 0, 1).getTime(), new Date(y + 1, 0, 1).getTime(), w); }
  }
  const part = /^(this|yesterday|\S+)\s+(morning|afternoon|evening|night)$/.exec(w);
  if (part) {
    const [, day = "", p = ""] = part;
    if (day === "this") return partOf(today, p, w);
    const of = spanOf(day, r);
    return of && (day === "yesterday" || WEEKDAY.test(day)) ? { ...partOf(of.from, p, w), said: of.said.day === undefined ? { prep: "", text: w } : { prep: "on", text: w } } : null;
  }
  const range = RANGE.exec(w);
  if (range) {
    const [, way = "", said, unit = ""] = range, n = said ? countOf(said) : 1;
    if (n < 1 || (way === "next" && unit === "hour")) return null;
    // "The past week" is seven days up to now; "last week" is the one on the calendar, read above.
    const text = said || way !== "last" ? `the ${way === "next" ? "next" : "last"} ${n === 1 ? (unit === "week" ? "7 days" : unit) : `${n} ${unit}s`}` : `the last ${unit}`;
    if (unit === "hour") return span(r.now - n * HOUR, r.now + 1, text, "in");
    const sign = way === "next" ? 1 : -1, shift = (k: number): number => (unit === "month" || unit === "year" ? monthsFrom(today, unit === "year" ? 12 * k : k) : addDays(today, unit === "week" ? 7 * k : k));
    // "The last 7 days" hold today and the six before it.
    return sign > 0 ? span(today, addDays(shift(n), 1), text, "in") : span(addDays(shift(-n), 1), addDays(today, 1), text, "in");
  }
  const ago = AGO.exec(w);
  if (ago) {
    const n = countOf(ago[1] ?? ""), unit = ago[2];
    if (n < 1) return null;
    if (unit === "day") return n === 1 ? oneDay(addDays(today, -1), "yesterday") : oneDay(addDays(today, -n));
    return unit === "week" ? span(addDays(week, -7 * n), addDays(week, -7 * n + 7), n === 1 ? "last week" : w) : span(monthStart(today, -n), monthStart(today, -n + 1), n === 1 ? "last month" : w);
  }
  const last = /^last\s+/.test(w), name = w.replace(/^last\s+/, "");
  // The last one that is over: on a Monday, "monday" is a week ago, since today has a word of its own.
  if (WEEKDAY.test(name)) { const d = dayAlone(name, { ...r, now: addDays(today, -7) }); return d !== null && d < today ? oneDay(d) : null; }
  const year = /(?:^|\D)((?:19|20)\d\d)$/.exec(name)?.[1];
  if (year === name) { const y = Number(year); return span(new Date(y, 0, 1).getTime(), new Date(y + 1, 0, 1).getTime(), name, "in"); }
  // A year that was said is that year; without one it is the latest that is not ahead.
  const from = (back: number): Reading => ({ ...r, now: year ? new Date(Number(year), 0, 1).getTime() : addDays(today, back) });
  if (/^\p{L}{3,9}(?:,?\s+\d{4})?$/u.test(name) && !WEEKDAY.test(name)) {
    const first = dayAlone(`1 ${name.replace(",", "")}`, from(-364));
    if (first === null || new Date(first).getDate() !== 1 || first > today) return null;
    // "Last december" in December is a year ago.
    const at = last && !year && first === monthStart(today) ? monthStart(first, -12) : first;
    return { from: at, to: monthStart(at, 1), said: { prep: "in", month: at } };
  }
  if (last || !/\d/.test(name)) return null;
  const day = dayAlone(name, from(-364));
  return day !== null && day <= today ? oneDay(day) : null;
}

/** The next day of that name or date, for what lies ahead ("tasks due friday"): as quick add reads it. */
function aheadOf(words: string, r: ByTimeReading): TimeSpan | null {
  const day = dayAlone(words, r);
  return day === null ? null : { from: day, to: addDays(day, 1), said: { prep: "on", day } };
}

// ---------------------------------------------------------------- what

const NOUNS: readonly [ByKind, string][] = [
  ["pdf", "pdfs?(?:\\s+files?)?"],
  ["notebook", "(?:notebook|moldable)\\s+pages?"],
  ["chat", "(?:(?:agent\\s+)?(?:chats?|conversations?)(?:\\s+with\\s+(?:the\\s+|my\\s+)?agent)?)"],
  ["bookmark", "bookmarks?"],
  ["page", "(?:web\\s*|browser\\s+)?pages?|(?:web\\s*)?sites?|(?:(?:browser|browsing|web)\\s+)?history"],
  ["picture", "(?:pictures?|images?|photos?)(?:\\s+files?)?"],
  ["note", "notes?"],
  ["file", "files?|documents?"],
  ["task", "(?:board\\s+)?tasks?"],
  ["event", "events?|meetings?"],
];
const ENDS = NOUNS.map(([kind, n]) => [kind, new RegExp(`^(?:(.+)\\s+)??(?:${n})$`)] as const);
const STARTS = NOUNS.map(([kind, n]) => [kind, new RegExp(`^(?:${n})\\s+(.+)$`)] as const);
// Live sessions are asked for only when no other thing is named ("notes from the design session last week" are notes).
const SESSION_ENDS = /^(?:(.+)\s+)??(?:(?:live|creative)\s+)*(?:sessions?|brainstorms?)$/, SESSION_STARTS = /^(?:(?:live|creative)\s+)*(?:sessions|brainstorms)\s+(.+)$/;
/** Sessions of something else: a terminal's, a coding agent's. */
const OTHER_SESSION = /^(?:terminal|shell|agent|browser|browsing|coding|claude|codex)(?:\s|$)/;
const WHAT: readonly [ByWhat, string][] = [
  ["changed", "edited|edit|changed?|modified|modify|updated?|work(?:ed|ing)?(?:\\s+on)?"],
  ["made", "created?|made|make|added|add|wrote|written|write|saved?|bookmarked|took|taken"],
  ["opened", "opened|open|visited|visit|viewed|saw|seen|read|looked\\s+at"],
  ["done", "done|finished|finish|completed?|closed"],
  ["due", "due"],
];
const WHO = "(?:(?:that|which)\\s+)?(?:(?:(?:i|we)(?:['’]ve)?|(?:did|have|had|was|were)\\s+(?:i|we))\\s+)?(?:(?:have|had|was|were|are|is|just|recently)\\s+)*";
const TAILS = WHAT.map(([what, v]) => [what, new RegExp(`^(?:(.*?)\\s+)?${WHO}(?:${v})$`)] as const);
/** "what did I do yesterday": everything, or what was finished. */
const DAY_ASK = /^(?:what\s+(?:did|have|had|was|were)\s+(?:i|we)|what\s+(?:i|we)|(?:everything|anything|things|stuff)(?:\s+(?:i|we)|\s+from)?|my\s+activity|activity)(?:\s+(.+))?$/;
const DID = /^(?:do|done|did|doing|been\s+doing|up\s+to|(?:been\s+)?work(?:ed|ing)?(?:\s+on)?|change[sd]?|edit(?:ed)?|get\s+done|got\s+done|finish(?:ed)?|complete[d]?|visit(?:ed)?|read)$/;
/** The start of something to do or to ask: a line for quick add, a command or the agent. */
export const OTHER = /^(?:in|send|share|email|mail|move|copy|delete|remove|print|export|import|summari[sz]e|translate|rewrite|turn|make|create|add|new|write|start|stop|call|text|buy|pay|book|plan|prepare|finish|do|schedule|remind|reminder|focus|sort|clean|merge|compare|pin|unpin|publish|upload|download|ask|tell|how|why|who|whose|when|where|is|are|can|could|should|would|will|does)\b/;
const ABOUT = "about|on|with|for|from|by|called|named|titled|mentioning|containing|in";
const CONNECT = /^(?:due\s+(?:by|on|in|for)|from|on|in|during|over|since|of|for|at|by|due|within)\s+/;
const PAST_ONLY: ReadonlySet<ByKind> = new Set<ByKind>(["note", "file", "pdf", "picture", "page", "bookmark", "chat", "notebook", "any"]);
/** What each kind can be asked by: what its app keeps a time of. */
const CAN: Record<ByKind, readonly ByWhat[]> = {
  note: ["", "changed", "made"], file: ["", "changed"], picture: ["", "changed"], pdf: ["", "changed", "opened"], task: ["", "changed", "done", "due"],
  page: ["", "opened"], bookmark: ["", "made"], chat: ["", "changed", "opened"], notebook: ["", "changed"], event: [""], session: [""], any: ["", "changed", "done", "opened"],
};
const LONGEST = 80, WORDS_MOST = 5;

interface Cut { rest: string; words: string; link: string }
/** The line with the words that name a time taken off its end, the most of them first, or off its start ("last week's notes"). */
function* cuts(line: string): Generator<Cut & { front: boolean }> {
  const t = line.split(" ");
  for (let i = Math.max(0, t.length - 6); i < t.length; i++) {
    const tail = t.slice(i).join(" "), link = CONNECT.exec(tail)?.[0] ?? "";
    yield { rest: t.slice(0, i).join(" "), words: tail.slice(link.length), link: link.trim().replace(/^due\s+(?!by)\S+$/, "due").replace(/^due\s+by$/, "by"), front: false };
  }
  for (let i = Math.min(3, t.length - 1); i > 0; i--) {
    const head = t.slice(0, i).join(" "), own = /['’]s?$/.test(head), words = head.replace(/['’]s?$/, "");
    if (own || /^(?:yesterday|today|tomorrow|(?:last|this|next)\s)/.test(words)) yield { rest: t.slice(i).join(" "), words, link: "", front: true };
  }
}

type Read = Omit<ByTime, "span">;
/** Which thing the words beside the time name; null when they name none. */
function thingOf(text: string, sessions = false): Read | null {
  let s = text, mine = false, open = false, late = false, what: ByWhat = "";
  const day = DAY_ASK.exec(s);
  if (day) {
    const did = day[1];
    if (did !== undefined && !DID.test(did)) return null;
    if (did === undefined && /^what\b/.test(s)) return null;
    if (did && /finish|complete|(?:get|got)\s+done/.test(did)) return { kind: "task", what: "done", words: "", mine: true };
    return did && /visit/.test(did) ? { kind: "page", what: "opened", words: "" } : { kind: "any", what: did && /change|edit/.test(did) ? "changed" : "", words: "" };
  }
  s = s.replace(/^(?:show|find|list|see|get)\s+(?:me\s+)?/, "").replace(/^(?:what|which)\s+(?=\S+\s+(?:did|have|had|was|were)\s)/, "").replace(/^all\s+(?:of\s+)?/, "");
  if (OTHER.test(s) || /^what\b/.test(s)) return null;
  if (/^my\s+/.test(s)) { mine = true; s = s.replace(/^my\s+/, ""); }
  s = s.replace(/^the\s+/, "");
  if (/\s(?:(?:assigned\s+)?to\s+me|for\s+me)$/.test(s)) { mine = true; s = s.replace(/\s(?:(?:assigned\s+)?to\s+me|for\s+me)$/, ""); }
  for (const [w, re] of TAILS) {
    const m = re.exec(s);
    if (!m) continue;
    what = w; s = m[1] ?? "";
    break;
  }
  if (!s) return what === "done" ? { kind: "task", what, words: "", mine: true } : what === "opened" ? { kind: "page", what, words: "" } : what === "changed" ? { kind: "any", what, words: "" } : null;
  const before = /^(open|unfinished|pending|overdue|late|done|finished|completed|edited|changed|updated|recent)\s+(.+)$/.exec(s);
  if (before) {
    const [, state = "", after = ""] = before;
    if (/^(?:board\s+)?tasks?\b/.test(after) && /^(?:open|unfinished|pending|overdue|late|done|finished|completed)$/.test(state)) {
      s = after;
      if (/^(?:overdue|late)$/.test(state)) late = open = true;
      else if (/^(?:done|finished|completed)$/.test(state)) what = "done";
      else open = true;
    } else if (/^(?:edited|changed|updated)$/.test(state) && ENDS.some(([, re]) => re.test(after))) { what ||= "changed"; s = after; }
  }
  const end = ENDS.map(([kind, re]) => ({ kind, m: re.exec(s) })).find((x) => x.m), start = end ? undefined : STARTS.map(([kind, re]) => ({ kind, m: re.exec(s) })).find((x) => x.m);
  const live = sessions && !end && !start ? SESSION_ENDS.exec(s) ?? SESSION_STARTS.exec(s) : null;
  const kind = live ? "session" : (end ?? start)?.kind;
  // "task call mum friday" and "event lunch friday" are things to make.
  if (!kind || (start && /^(?:task|event|meeting|note)\s/.test(s))) return null;
  const words = ((live ?? end?.m ?? start?.m)?.[1] ?? "").replace(new RegExp(`^(?:${ABOUT})\\s+|\\s+(?:${ABOUT})$`, "g"), "").replace(/^(?:my|the)\s+/, "").replace(/^["“'‘]|["”'’]$/g, "").trim();
  if (words.split(" ").length > WORDS_MOST) return null;
  // Which kind of session it is stands in its row, so it is a word to look for.
  if (live) return OTHER_SESSION.test(words) || /^(?:by|on|in|for|from|with|about)$/.test(words) ? null : { kind: "session", what, words: /(?:^|\s)brainstorms?$|^(?:(?:live|creative)\s+)*brainstorms\s/.test(s) ? `${words} brainstorm`.trim() : words };
  return { kind, what, words, ...(open ? { open: true as const } : {}), ...(late ? { late: true as const } : {}), ...(mine && kind === "task" ? { mine: true as const } : {}) };
}

/** The phrase and the time together, or null when they do not fit: a note is not changed tomorrow, and a file has no due day. */
function fitted(t: Read, span: TimeSpan, link: string, words: string, r: ByTimeReading): ByTime | null {
  const today = startOfDay(r.now), named = span.said.day !== undefined;
  if (link === "since") return span.from <= r.now ? fitted(t, { from: span.from, to: Math.max(addDays(today, 1), span.to), said: { ...span.said, prep: "since" } }, "", words, r) : null;
  if (!CAN[t.kind].includes(t.what)) return null;
  // Pages are searched as any other thing until the words say that they were visited, or are the history itself.
  if (PAST_ONLY.has(t.kind)) return span.from <= r.now ? { ...t, span } : null;
  if (t.kind === "event" || t.kind === "session") {
    // A day of the week alone is the one ahead for a meeting or a session, unless "from" or "last" looks back.
    const at = named && !(t.kind === "session" && span.said.prep === "since") && link !== "from" && !/^last\s/.test(words) ? aheadOf(words, r) ?? span : span;
    return { ...t, span: at };
  }
  if (t.what === "done" || t.what === "changed") return span.from <= r.now ? { ...t, span } : null;
  if (t.late) return { ...t, what: "due", span };
  // A task "for friday" or "today" is due then; one "from last week" was touched then.
  const at = named && link !== "from" && !/^last\s/.test(words) ? aheadOf(words, r) ?? span : span;
  if (t.what === "due" || (at.to > r.now && link !== "from" && !/hour|last \d/.test(at.said.text ?? ""))) return { ...t, what: "due", open: true, span: at };
  return { ...t, what: "changed", span };
}

/** Times that can only be about something that was there: enough for words with no kind ("budget last week"). */
const LOOKS_BACK = /^(?:yesterday(?:\s+\S+)?|last\s+\S.*|(?:\d{1,3}|two|three|an?)\s+(?:day|week|month)s?\s+ago)$/;
/** These alone ask what the time held. */
const BARE = /^(?:yesterday(?:\s+(?:morning|afternoon|evening))?|earlier\s+today|this\s+morning|last\s+(?:night|week|month|weekend|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:\d{1,2}|two|three)\s+(?:day|week)s))$/;

/** What a typed line asks to find by when, or null when it is a search like any other. */
export function readByTime(typed: string, r: ByTimeReading): ByTime | null {
  const line = typed.trim().toLowerCase().replace(/\s+/g, " ").replace(/[?.]$/, "").trim();
  if (line.length < 4 || line.length > LONGEST || readGlance(line, r)) return null;
  if (BARE.test(line)) { const span = spanOf(line, r); return span && { kind: "any", what: "", words: "", span }; }
  // "notes from last week about budget": the words that come after the time.
  const about = /^(.+?)\s+(?:about|called|named|titled|mentioning|containing)\s+(.+)$/.exec(line);
  const plain = readParts(line, r);
  if (plain && !plain.quiet) return plain;
  const split = about?.[1] && about[2] ? readParts(about[1], r) : null;
  if (split && !split.quiet && !split.words && about?.[2] && about[2].split(" ").length <= WORDS_MOST) return { ...split, words: about[2] };
  return plain;
}

/** A month or a weekday by itself. */
const ALONE = /^(?!today$|yesterday$|tomorrow$|tonight$)\p{L}+$/u;

function readParts(line: string, r: ByTimeReading): ByTime | null {
  let quiet: ByTime | null = null;
  for (const { rest, words, link, front } of cuts(line)) {
    const span = spanOf(words, r) ?? (link === "due" || link === "by" || link === "for" || link === "on" || link === "" ? aheadOf(words, r) : null);
    if (!span) continue;
    if (!rest) return null;
    // "by friday" is up to that day, from now.
    const by = link === "by", named = thingOf(link === "due" || by ? `${rest.replace(/\s+due$/, "")} due` : rest, r.sessions);
    // "Yoga session tomorrow" is one to make; "sessions tomorrow" are those there are. One session is looked for only behind us.
    const thing = named?.kind === "session" && !/\b(?:sessions|brainstorms)\b/.test(rest) && (span.to > r.now || (link !== "from" && !LOOKS_BACK.test(words))) ? null : named;
    const page = thing?.kind === "page" && thing.what === "" && !/history$/.test(rest);
    // "files march" and "notes may" are names; "tasks friday" and "files edited monday" are not.
    if (thing && !link && !front && ALONE.test(words) && !thing.what && thing.kind !== "task" && thing.kind !== "event" && thing.kind !== "session") continue;
    if (thing && !page) {
      let f = fitted(thing, span, link, words, r);
      // "Meeting notes 2025" is as likely what one is called: what has the name comes first.
      if (f && !link && !front && /^\d{4}$/.test(words)) f = { ...f, quiet: true };
      if (f) return by && f.span && f.what === "due" && f.span.from > r.now ? { ...f, span: { from: startOfDay(r.now), to: f.span.to, said: f.span.said } } : f;
    } else if (!thing && !front && !quiet && rest.length > 2 && (LOOKS_BACK.test(words) || (link === "from" && span.to <= r.now)) && !OTHER.test(rest) && !/^(?:what|which)\b/.test(rest) && rest.split(" ").length <= 3 && /\p{L}{2}/u.test(rest)) {
      quiet = { kind: "any", what: "", words: rest.replace(/^(?:my|the)\s+/, ""), span, quiet: true };
    }
  }
  if (quiet) return quiet;
  // No time: only a task's own state is one ("my tasks", "open tasks").
  const t = thingOf(line);
  return t?.kind === "task" && (t.mine || t.open) && !t.words && (t.what === "" || t.what === "due") ? { ...t, open: true, span: null } : null;
}

// ---------------------------------------------------------------- the wider time

const WORD: Record<ByKind, string> = { note: "notes", file: "files", pdf: "pdfs", picture: "pictures", task: "tasks", page: "pages", bookmark: "bookmarks", chat: "chats", notebook: "notebook pages", event: "events", session: "sessions", any: "" };
const VERB: Record<ByWhat, string> = { "": "", changed: " changed", made: " made", opened: " opened", done: " done", due: " due" };

/** The phrase to offer when this one found nothing, and how its time is said; null when there is none wider. */
export function widerPhrase(b: ByTime, r: ByTimeReading): { typed: string; says: string } | null {
  if (!b.span || b.late) return null;
  if (b.what === "due") return { typed: `${b.mine ? "my " : ""}open tasks`, says: `${b.mine ? "your" : "all"} open tasks` };
  const today = startOfDay(r.now), ahead = b.span.from >= today && (b.kind === "event" || b.kind === "session");
  const covers = (n: number): boolean => (ahead ? addDays(today, n + 1) >= (b.span?.to ?? 0) : addDays(today, 1 - n) <= (b.span?.from ?? 0));
  const long = ([[7, "7 days"], [30, "30 days"], [365, "12 months"]] as const).find(([n, says]) => covers(n) && b.span?.said.text !== `the ${ahead ? "next" : "last"} ${says}`)?.[1];
  if (!long) return null;
  const time = `${ahead ? "next" : "last"} ${long}`;
  const thing = b.kind === "any" ? (b.what === "changed" ? "things I changed" : "what did I do in the") : `${b.words ? `${b.words} ` : ""}${WORD[b.kind]}${b.what === "made" && b.kind === "bookmark" ? "" : VERB[b.what]}`;
  return { typed: `${thing} ${time}`, says: `the ${time}` };
}
