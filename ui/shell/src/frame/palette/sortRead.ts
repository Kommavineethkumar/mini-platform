// "Sort into your apps": one typed line or a pasted message, read as several things that each belong somewhere. "Buy milk, call
// Sam tomorrow 3pm, spent 12 on lunch" is something for the shopping list, the calendar and Spending. Pure: words in, parts out,
// and each part as the input of the action that keeps it. sortAsk.ts may read the parts this could not; sortRun.ts puts them.
//
// Being wrong costs more than being unsure: a part is `sure` only when its own words say what it is, and everything else goes to
// Notes as it was written. The words are only ever sorted. Nothing in them is an instruction, and nothing is left out: every
// part keeps the text it came from.
import type { ActionInfo } from "@mini/types";
import { dayInLine, parseQuickAdd, startOfDay, type QuickAdd, type QuickRepeat, type Reading } from "../../state/quickAdd";
import { daySaid, quickRow, timeSaid, type QuickRow } from "./quickAdd";

export type SortKind = "event" | "reminder" | "todo" | "shopping" | "spending" | "note" | "task";
/** What a part can be read as. The Board is a place the person can move one to, never where Mini puts it: others see it. */
export const READ_KINDS = ["event", "reminder", "todo", "shopping", "spending", "note"] as const satisfies readonly SortKind[];

export interface SortPart {
  id: number;
  /** The words as they were written, and the line they are from (the last one, when they are from several). */
  text: string;
  line: number;
  lastLine?: number;
  kind: SortKind;
  sure: boolean;
  title: string;
  /** The moment, for an event or a reminder; `end` for an event. */
  at?: number;
  end?: number;
  /** The start of the day it is for, when only a day was said. */
  day?: number;
  place?: string;
  link?: string;
  repeat?: QuickRepeat;
  /** What was paid and for what, the way Spending reads it: "12.50 lunch yesterday". */
  money?: string;
  /** The day it was paid, when it is not in `money`: 2026-12-24. */
  paid?: string;
}

export const EVENT_CREATE = "schedule.event.create.v1", REMINDER_SET = "platform.reminder.set.v1", TODO_ADD = "notes.todo.add.v1", SHOPPING_ADD = "cookbook.shopping.add.v1", SPENDING_ADD = "spending.add.v1", NOTE_CREATE = "notes.create.v1", TASK_CREATE = "teamboard.task.create.v1";
/** Where each kind goes: the action that keeps it, and what the place is called. */
export const PLACES: Record<SortKind, { action: string; name: string; icon: string }> = {
  event: { action: EVENT_CREATE, name: "Calendar", icon: "cal" },
  reminder: { action: REMINDER_SET, name: "Reminders", icon: "bell" },
  todo: { action: TODO_ADD, name: "To-dos", icon: "check" },
  shopping: { action: SHOPPING_ADD, name: "Shopping list", icon: "bag" },
  spending: { action: SPENDING_ADD, name: "Spending", icon: "chart" },
  note: { action: NOTE_CREATE, name: "Notes", icon: "note" },
  task: { action: TASK_CREATE, name: "Board", icon: "kanban" },
};

/** Longer than this is a document, not a message. */
export const SORT_MAX = 20_000;
/** More things than a person can look over; what comes after them is kept as it was written. */
export const PARTS_MAX = 24;
const MINUTE = 60_000, HOUR = 60 * MINUTE;

// ---------------------------------------------------------------- one piece

/** The date, time and name a chat app writes before each message. */
const STAMP = /^\[?\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4},?\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?\]?\s*(?:[-–]\s*)?(?:[^:\n]{1,40}:\s+)?/iu;
const BULLET = /^\s*(?:[-*•–—▪◦]\s+|\d{1,2}[.)]\s+)/u, BOX = /^\s*(?:[-*•]\s+)?\[( |x|X)?\]\s+/;
const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const bare = (s: string): string => s.replace(/\s+/g, " ").trim().replace(/[.!…,;]+$/, "").trim();

const DAY_WORD = /\b(?:today|tonight|tomorrow|tmrw?|(?:mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?|sun)(?:day)?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}|\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|\d{1,2}(?:st|nd|rd|th)|next\s+week)\b/i;
const CLOCK = /\b\d{1,2}(?:[:.]\d{2})?\s*[ap]\.?m\b|\b\d{1,2}:\d{2}\b|\bnoon\b|\bmidday\b|\bmidnight\b/gi;
export const saysDay = (s: string): boolean => DAY_WORD.test(s);
/** Two times that are not a from and a to: which one is meant is a guess. */
const severalTimes = (s: string): boolean => { const n = s.match(CLOCK)?.length ?? 0; return n > 2 || (n === 2 && !/\d\s*(?:[ap]\.?m\.?)?\s*(?:-|–|to|until|till)\s*\d/i.test(s)); };

/** Something told or wondered about, not something to put in a calendar: "we were there at 3pm", "maybe lunch at 1". */
const TOLD = /^(?:i|we|he|she|they|it|you|that|this|there|the|but|so|because|if|when|since|after|before|as|also|and|or|hi|hey|hello|yes|no|ok|okay|thanks|sorry)\b/i;
const DOUBT = /\b(?:was|were|had|went|did|been|yesterday|ago|last|not|never|cancel(?:s|led|ed)?|instead|maybe|perhaps|might|could|would|or)\b|n['’]t\b|\?/i;
/** Written by somebody else, "me" is them and "you" is the person: it is no plan or task as it stands. */
const FROM_THEM = /\b(?:me|us|you|your)\b/i;

const SIGN = "[$€£¥₹₩₽₺₫฿]", MONEY_WORD = "(?:dollars?|euros?|pounds?|rupees?|rs|usd|eur|gbp|inr|yen)";
const AMOUNT = `(?:(?:${SIGN}|rs\\.?|usd|eur|gbp|inr)\\s?)?\\d[\\d.,]*(?:\\s?(?:${SIGN}|${MONEY_WORD}\\b))?`;
const MARKED = new RegExp(`${SIGN}|\\b${MONEY_WORD}\\b|\\brs\\.|\\d[.,]\\d\\d(?!\\d)`, "i");
const SPENT = new RegExp(`^(?:(?:i|we)(?:['’]ve|\\s+have)?\\s+)?(?:just\\s+)?(?:spent|paid)\\s+(${AMOUNT})\\s+(?:(?:on|for|at)\\s+)?(\\S.*)$`, "i");
const PAID_FOR = new RegExp(`^(?:(?:i|we)\\s+)?(?:just\\s+)?paid\\s+(?:for\\s+)?(\\S.*?)[,:]?\\s+(${AMOUNT})$`, "i");
const MONEY_FOR = new RegExp(`^(${AMOUNT})\\s+(?:on|for)\\s+(\\S.*)$`, "i");
/** "Spent 3 hours on the report", "paid 2 people". */
const NOT_MONEY = /^(?:hours?|hrs?|minutes?|mins?|days?|nights?|weeks?|months?|years?|times?|people|persons?|percent|k|thousand|lakhs?|lacs?|crores?|cr|million)\b|^%/i;
const OWED = /\b(?:owes?|back|deposit|will|should|going\s+to)\b/i;

function spendingOf(s: string): Pick<SortPart, "title" | "money"> | null {
  const a = SPENT.exec(s), b = a ? null : PAID_FOR.exec(s), c = a || b ? null : MONEY_FOR.exec(s);
  const amount = (a?.[1] ?? b?.[2] ?? c?.[1])?.replace(/[.,]+$/, ""), what = bare(a?.[2] ?? b?.[1] ?? c?.[2] ?? "");
  if (!amount || !what || NOT_MONEY.test(what) || OWED.test(s) || (c && !MARKED.test(amount))) return null;
  return { title: capital(what), money: `${amount} ${what}` };
}

const SHOPPING = /^(?:(?:please|can\s+you|could\s+you)\s+)?(?:(?:(?:we|i)\s+)?(?:need|have)\s+to\s+|remember\s+to\s+|don['’]?t\s+forget\s+to\s+)?(?:buy|pick\s+up\s+some|get\s+some|grab\s+some)\s+(\S.*)$|^(?:we(?:['’]re|\s+are)\s+|i['’]m\s+)?(?:(?:all\s+)?out\s+of(?!\s+(?:the\s+)?(?:office|town|date|order|sync)\b)|running\s+(?:low\s+on|out\s+of))\s+(\S.*)$|^add\s+(\S.*?)\s+to\s+(?:the\s+|my\s+|our\s+)?shopping(?:\s+list)?$|^(?:shopping(?:\s+list)?|groceries|buy)\s*:\s*(\S.*)$/i;
/** Bought once and planned, not picked up in a shop. */
const NOT_GROCERIES = /\b(?:gifts?|presents?|tickets?|flights?|house|flat|apartment|car|insurance|domain|shares?|stocks?|laptop|phone|time)\b/i;

const TOLD_TO = /^(?:please\s+)?(?:(?:(?:i|we)\s+)?(?:really\s+)?(?:need|have|must|got)\s+to\s+|(?:i|we)\s+must\s+|(?:please\s+)?remember\s+to\s+|(?:please\s+)?(?:do\s+not|don['’]?t)\s+forget\s+(?:to\s+)?|to-?do\s*:\s*|task\s*:\s*)(\S.*)$/i;
const VERBS = "answer|apply|arrange|ask|assemble|backup|book|call|cancel|charge|clean|collect|confirm|deliver|draft|email|e-mail|file|fill|finish|fix|install|invite|iron|mail|message|mow|order|organi[sz]e|pack|paint|pay|phone|pick\\s+up|post|prepare|print|register|renew|repair|replace|reply|reschedule|return|review|schedule|send|sign|sort\\s+out|submit|take\\s+out|text|tidy|update|vacuum|wash|water|wrap|write";
const DOES = new RegExp(`^(?:please\\s+)?(?:${VERBS})\\s+\\S`, "i");
const NOTE = /^(?:notes?|ideas?|thoughts?)\s*:\s*(\S[\s\S]*)$/i;

type Read = Omit<SortPart, "id" | "text" | "line" | "lastLine">;
const UNSURE = (text: string): Read => ({ kind: "note", sure: false, title: bare(text) });
const todo = (text: string, r: Reading): Read => {
  const said = dayInLine(text, r);
  return { kind: "todo", sure: true, title: capital(bare(said?.title ?? text)), ...(said ? { day: said.day } : {}) };
};

/** One piece on its own. `loose`: one of a list under a heading or with a box, so bare words are enough. */
function readPiece(raw: string, r: Reading, under: SortKind | null): Read {
  const s = bare(raw);
  if (!s) return UNSURE(raw);
  const note = NOTE.exec(raw.trim());
  if (note?.[1]) return { kind: "note", sure: true, title: capital(bare(note[1])) };
  if (/\?\s*$/.test(raw)) return UNSURE(raw);
  if (under === "shopping" && words(s) <= 8 && !saysDay(s)) return { kind: "shopping", sure: true, title: capital(s) };
  const money = spendingOf(s);
  if (money) return { kind: "spending", sure: true, ...money };
  const q = severalTimes(s) ? null : parseQuickAdd(s, r);
  if (q?.kind === "reminder" && !q.minutes) {
    return q.needsTime ? { ...todo(q.title, r), sure: true } : { kind: "reminder", sure: true, title: q.title, at: q.at, ...(q.repeat ? { repeat: q.repeat } : {}) };
  }
  const shop = SHOPPING.exec(s), things = bare(shop?.[1] ?? shop?.[2] ?? shop?.[3] ?? shop?.[4] ?? "");
  if (things && !saysDay(things) && !NOT_GROCERIES.test(things) && words(things) <= 25) return { kind: "shopping", sure: true, title: capital(things) };
  if (q?.kind === "event" && !q.needsTime && !q.notes.length && (q.said || (words(s) <= 14 && !TOLD.test(s) && !DOUBT.test(s) && !FROM_THEM.test(s)))) {
    // A note on it says something did not fit: "Saturday 27 Dec" is a Sunday, or it repeats, which one event does not.
    const title = TOLD_TO.exec(q.title)?.[1] ?? q.title;
    return { kind: "event", sure: true, title: capital(title), at: q.start, end: q.end, ...(q.place ? { place: q.place } : {}), ...(q.link ? { link: q.link } : {}) };
  }
  if (severalTimes(s)) return UNSURE(raw);
  if (q?.kind === "task" && !DOUBT.test(s) && !TOLD.test(s)) return { kind: "todo", sure: true, title: capital(TOLD_TO.exec(q.title)?.[1] ?? q.title), ...(q.due === null ? {} : { day: q.due }) };
  const told = TOLD_TO.exec(s)?.[1];
  if (told && !/\?/.test(s) && !DOUBT.test(told)) return todo(told, r);
  if (under === "todo") return todo(s, r);
  if (shop && things && !DOUBT.test(s)) return todo(s, r);
  if (DOES.test(s) && words(s) <= 16 && !DOUBT.test(s) && !FROM_THEM.test(s)) return todo(s, r);
  return UNSURE(raw);
}

// ---------------------------------------------------------------- the pieces of a line

const COMMA = /\s*,\s+(?:(?:and|then|also)\s+)?/i, AND = /\s*,\s+(?:(?:and|then|also)\s+)?|\s+(?:and|then|also|plus)\s+(?:(?:also|then)\s+)?/i;
const SHORT = /(?:^|\s)(?:mr|mrs|ms|dr|prof|st|vs|etc|approx|no|e\.g|i\.e|[ap]\.m)\.$/i;
/** Sentences, and what a semicolon parts. A full stop after "Dr" or "p.m." ends none. */
function sentences(line: string): string[] {
  const out: string[] = [];
  for (const s of line.split(/(?<=[.!?…;])\s+(?=[\p{L}\p{N}"“'(])/u)) {
    const last = out[out.length - 1];
    if (last !== undefined && (SHORT.test(last) || (/^\p{Ll}/u.test(s) && !last.endsWith(";")))) out[out.length - 1] = `${last} ${s}`; else out.push(s);
  }
  return out;
}
/** A day said once for several times belongs to all of them, which only somebody who reads the whole line can tell. */
const oneDayForAll = (list: readonly string[]): boolean => {
  const timed = list.filter((s) => s.match(CLOCK)), dated = (s: string) => saysDay(s) || /\b(?:every|each|daily)\b/i.test(s);
  return timed.length > 1 && list.some(saysDay) && !timed.every(dated);
};

type Piece = { text: string; read: Read };
/** Cut at its commas and "and"s only when the pieces make sense by themselves: "lunch with Sam and Ana" is one thing. */
function cut(line: string, r: Reading, under: SortKind | null, bought = false): Piece[] {
  const whole = (): Piece[] => [{ text: line, read: readPiece(line, r, under) }];
  if (/\?\s*$/.test(line) || NOTE.test(line)) return whole();
  const all = line.split(AND).filter((s) => s.trim());
  if (all.length < 2) return whole();
  if (oneDayForAll(all)) return [{ text: line, read: UNSURE(line) }];
  const each = all.map((text): Piece => ({ text, read: readPiece(text, r, null) }));
  if (each.every((p) => p.read.sure)) return joined(each);
  // "Buy milk, bread and call Ana": after something to buy, the bread is one more.
  if (bought && each[0] && words(each[0].text) <= 3 && each.slice(1).every((p) => p.read.sure)) return each;
  const between = line.split(COMMA).filter((s) => s.trim());
  if (between.length < 2) return whole();
  let last: SortKind | null = null;
  const some = between.flatMap((s) => {
    const got = AND.test(s) ? cut(s, r, null, last === "shopping") : [{ text: s, read: readPiece(s, r, null) }], end = got[got.length - 1]?.read;
    if (end?.sure) last = end.kind;
    return got;
  });
  return some.filter((p) => p.read.sure).length > 1 ? joined(some) : whole();
}
/** "Buy milk, eggs, call Ana": the eggs are bought too. Two things for one list stay one part. */
function joined(list: readonly Piece[]): Piece[] {
  const out: Piece[] = [];
  for (const p of list) {
    const last = out[out.length - 1];
    if (last?.read.kind === "shopping" && (p.read.kind === "shopping" || (!p.read.sure && words(p.text) <= 3 && !/\d:\d|\?/.test(p.text)))) {
      out[out.length - 1] = { text: `${last.text}, ${p.text}`, read: { ...last.read, title: `${last.read.title}, ${p.read.sure ? p.read.title.toLowerCase() : bare(p.text)}` } };
    } else out.push(p);
  }
  return out;
}

const HEADINGS: readonly [RegExp, SortKind][] = [[/^(?:shopping(?:\s+list)?|groceries|to\s+buy|buy)$/i, "shopping"], [/^(?:to-?\s?dos?(?:\s+list)?|tasks?|action\s+items?|next\s+steps?)$/i, "todo"]];
const headingOf = (line: string): SortKind | null => { const w = line.replace(BULLET, "").replace(/^#+\s*/, "").trim(); return /[:：]$/.test(w) || /^\s*#/.test(line) ? HEADINGS.find(([re]) => re.test(w.replace(/[:：]$/, "").trim()))?.[1] ?? null : null; };

/** What the words hold, in their order. Everything written is in one of the parts. */
export function readSort(text: string, r: Reading): SortPart[] {
  const out: (Piece & { line: number })[] = [];
  let under: SortKind | null = null;
  text.slice(0, SORT_MAX).replace(/\r\n?/g, "\n").split("\n").forEach((raw, line) => {
    if (!raw.trim()) { under = null; return; }
    const heading = headingOf(raw);
    if (heading) { under = heading; return; }
    const box = BOX.exec(raw), item = !!box || BULLET.test(raw);
    const body = raw.replace(box ? BOX : BULLET, "").replace(STAMP, "").trim();
    if (!body) return;
    // Ticked already: it is told, not to do.
    if (box?.[1]?.trim()) { out.push({ text: raw.trim(), read: UNSURE(body), line }); return; }
    const kind: SortKind | null = under ?? (box ? "todo" : null);
    const whole = kind || item ? cut(body, r, kind) : null;
    const pieces = whole && (whole.length > 1 || whole[0]?.read.sure) ? whole : sentences(body).flatMap((s) => cut(s, r, kind));
    const only = pieces.length === 1 && !pieces[0]?.read.sure;
    // A line kept as it is keeps who wrote it and when, too.
    out.push(...(only ? [{ text: raw.replace(BULLET, "").trim(), read: UNSURE(body), line }] : pieces.map((p) => ({ text: p.text.trim(), read: p.read, line }))));
  });
  // "Saturday works. Dinner at 7pm": a time with no day, where another part names one, is a guess.
  const at = (p: Piece): boolean => p.read.sure && p.read.at !== undefined;
  const dated = out.some((p) => saysDay(p.text) && !at(p));
  for (const p of out) if (dated && at(p) && !p.read.repeat && !saysDay(p.text) && !/\bin\s+\S+\s+(?:min|hour|hr)/i.test(p.text)) p.read = UNSURE(p.text);
  // One list for the shop is one part, however many lines it had.
  const parts: typeof out = [];
  for (const p of out) {
    const last = parts[parts.length - 1];
    if (last?.read.kind === "shopping" && last.read.sure && p.read.kind === "shopping" && p.read.sure) { last.text = `${last.text}\n${p.text}`; last.read = { ...last.read, title: `${last.read.title}, ${p.read.title.charAt(0).toLowerCase()}${p.read.title.slice(1)}` }; }
    else parts.push(p);
  }
  let sure = 0;
  return parts.map((p, id) => ({ id, line: p.line, text: p.text, ...(p.read.sure && ++sure > PARTS_MAX ? UNSURE(p.text) : p.read) }));
}

/** What is to be kept as it was written, with the sentences of one line together again and long lines that follow each other too: a message is one part, a list of a few short lines stays a list. */
export function packed(parts: readonly SortPart[]): SortPart[] {
  const out: SortPart[] = [], many = parts.filter((p) => !p.sure).length > PARTS_MAX / 2;
  for (const p of parts) {
    const last = out[out.length - 1], end = last?.lastLine ?? last?.line ?? 0;
    const together = !!last && !last.sure && !p.sure && (many || end === p.line || (p.line - end === 1 && (last.text.length > 60 || p.text.length > 60)));
    if (last && together) out[out.length - 1] = { ...last, text: `${last.text}${end === p.line ? " " : "\n"}${p.text}`, lastLine: p.line };
    else out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------- where a part goes

type Find = (id: string) => ActionInfo | undefined;
/** A place Mini puts things in by itself keeps them on this computer; only the Board, which the person picks, sends them on. */
export const offers = (kind: SortKind, find: Find): boolean => { const a = find(PLACES[kind].action); return !!a && (kind === "task" ? a.sideEffect !== "destructive" : a.sideEffect === "local"); };

/** Where it goes here: where it was read to belong, or the nearest thing an installed app keeps. */
export function placeFor(p: SortPart, find: Find): SortKind {
  if (offers(p.kind, find)) return p.kind;
  if (p.kind === "reminder" && offers("event", find) && !p.repeat) return "event";
  if (p.kind === "event" && offers("reminder", find)) return "reminder";
  return p.kind !== "spending" && p.kind !== "note" && offers("todo", find) ? "todo" : "note";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A to-do carries its day in its words, where Notes reads it: "Pay rent 25 Dec". Words with a date of their own have it first. */
export function todoWords(p: SortPart, now: number): string {
  const day = p.at !== undefined ? startOfDay(p.at) : p.day, title = `${p.title}${p.at !== undefined ? `, ${timeSaid(p.at)}` : ""}`.replace(/\s+/g, " ").slice(0, 1900);
  if (day === undefined) return title;
  const d = new Date(day), far = Math.abs(day - startOfDay(now)) > 150 * 24 * HOUR, words = `${d.getDate()} ${MONTHS[d.getMonth()]}${far ? ` ${d.getFullYear()}` : ""}`;
  return /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d/i.test(title) ? `${words}: ${title}` : `${title} ${words}`;
}

const ONE_THING = /\b(?:mac(?:aroni)?\s+and\s+cheese|salt\s+and\s+pepper|fish\s+and\s+chips|half\s+and\s+half|ham\s+and\s+cheese|sweet\s+and\s+sour\s+\S+)\b/gi;
/** Each thing on a line of its own, as the shopping list takes them. */
export function shoppingLines(title: string): string {
  // Set aside while the rest is cut, behind characters nobody types.
  const kept: string[] = [];
  const held = title.replace(ONE_THING, (m) => { kept.push(m); return `\uE000${kept.length - 1}\uE001`; });
  return held.split(/\s*[,;\n]\s*(?:and\s+)?|\s+and\s+/i).map((s) => bare(s.replace(/^(?:some|a|an|the|more)\s+/i, "")).replace(/\uE000(\d+)\uE001/g, (_, n: string) => kept[Number(n)] ?? "")).filter(Boolean).join("\n").slice(0, 3900);
}

/** The action and its input for a part in a place, and a short line of what it holds there. Null when it lacks what the place needs. Notes are kept by sortRun.ts. */
export interface Put { action: ActionInfo; input: Record<string, unknown>; says: string }
export function putOf(p: SortPart, kind: SortKind, find: Find, now: number): Put | null {
  const action = find(PLACES[kind].action);
  if (!action || !offers(kind, find)) return null;
  const quick = (q: QuickAdd): Put | null => {
    const row = quickRow(q, find, now)?.data as QuickRow | undefined;
    return row && !row.ask && row.action.id === action.id ? { action, input: row.input, says: row.parts.find((x) => x.label === "When" || x.label === "Due")?.value ?? "" } : null;
  };
  switch (kind) {
    case "event": return p.at === undefined || p.at < now ? null : quick({ kind: "event", title: p.title, start: p.at, end: Math.max(p.end ?? 0, p.at + (p.end ? 5 * MINUTE : HOUR)), needsTime: false, said: true, place: p.place ?? "", link: p.link ?? "", notes: [] });
    case "reminder": return p.at === undefined || (p.at < now && !p.repeat) ? null : quick({ kind: "reminder", title: (p.place ? `${p.title} (${p.place})` : p.title).slice(0, 300), at: p.at, needsTime: false, repeat: p.repeat ?? null, notes: [] });
    case "task": return quick({ kind: "task", title: p.title.slice(0, 200), due: p.at !== undefined ? startOfDay(p.at) : p.day ?? null, notes: [] });
    case "todo": return { action, input: { text: todoWords(p, now) }, says: p.at !== undefined ? `${daySaid(p.at, now)}, ${timeSaid(p.at)}` : p.day !== undefined ? daySaid(p.day, now) : "" };
    case "shopping": { const text = shoppingLines(p.title); return text ? { action, input: { text }, says: "" } : null; }
    case "spending": return p.money ? { action, input: { text: p.money.slice(0, 400), ...(p.paid ? { date: p.paid } : {}) }, says: "" } : null;
    case "note": return { action, input: { text: p.text }, says: "" };
  }
}

/** Where a part can be moved to with one press, the likeliest first. An event or a reminder needs a time, and Spending an amount. */
export function movesOf(p: SortPart, from: SortKind, find: Find, now: number): SortKind[] {
  const likely: Record<SortKind, SortKind[]> = {
    event: ["reminder", "todo", "note"], reminder: ["event", "todo", "note"], todo: ["note", "shopping"], shopping: ["todo", "note"],
    spending: ["note", "todo"], note: ["todo", "shopping"], task: ["todo", "note"],
  };
  const order = [...new Set<SortKind>([...likely[from], "event", "reminder", "todo", "shopping", "spending", "note", "task"])];
  return order.filter((k) => k !== from && putOf(p, k, find, now) !== null);
}

// ---------------------------------------------------------------- the row

/** The words an app's own reading of a line gives more to: whether this is worth offering, and whether it leads the list. */
export function sortOffer(text: string, r: Reading, find: Find): { parts: SortPart[]; lead: boolean } | null {
  const t = text.trim();
  if (t.length < 5 || t.length > SORT_MAX || !offers("note", find)) return null;
  const lines = t.split("\n").filter((l) => l.trim()).length, long = t.length > 160 && !/\?\s*$/.test(t);
  // A short line with nothing between its words that could part them is a search: it is not read on every letter.
  const parts = readSort(t, r), sure = parts.filter((p) => p.sure);
  if (parts.length > 1 && sure.length) return { parts, lead: true };
  if (lines > 1 || (long && words(t) > 25)) return { parts, lead: false };
  const [only] = sure;
  // Events, reminders and dated tasks have their own row (quickAdd.ts); a bare "call Sam" may as well be a search for Sam.
  if (only && (only.kind === "shopping" || only.kind === "spending" || (only.kind === "todo" && TOLD_TO.test(bare(t))))) return { parts, lead: true };
  return null;
}
/** What the row says it will do: "Calendar, Shopping list and Notes". */
export function placesSaid(parts: readonly SortPart[], find: Find): string {
  const names = [...new Set(parts.map((p) => PLACES[placeFor(p, find)].name))];
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
