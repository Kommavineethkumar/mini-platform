// "Your own templates" (labs): what changes each time in a note, worked out on this device by the rules below, no model.
//
// One note alone: ticked boxes open; "Label: value" keeps the label; a date that is the day the note was written becomes
// today's date, any other date or time a blank; a label's value that is also in the title or a heading is the same blank.
// With other notes laid out the same way there is no guessing: a line that most of them have stays, one that differs keeps
// what they share and the rest is a blank, and lines only this note has become one blank for the whole stretch.
// Code blocks are left alone, and so is anything the rules are not sure of: the person presses it to make it a blank.
import { scanLines, titleSpan, type Note } from "../core";
import { dayOfTime, findDates, findTimes, isDay, styleOf, type Day } from "./dates";
import { blankName, blanksIn, startText } from "./model";

/** A stretch of the note that changes each time. `put` is what stands there in the template, as template text. */
export interface Part {
  from: number; to: number; put: string;
  /** Off: the person said it stays the same. */
  on: boolean;
  /** Whole lines, one or more, as one blank. */
  whole?: boolean;
  /** Already a blank in the note: there is no other way to read it. */
  fixed?: boolean;
}
export interface Plan { text: string; parts: Part[]; /** How many notes like this one it was compared with. */ compared: number; name: string }
export interface Source { text: string; createdAt: number }

// ---- lines

const BULLET = /^((?:\s*>)*\s*)(?:([-*+]|\d{1,9}[.)])(\s+)(\[[ xX]\](?:\s+|$))?)?/;
const HEADING = /^(\s*#{1,6}\s+)(.*?)\s*#*\s*$/;
const LABEL = /^(\*\*|__)?([^:：*_`|[\]{}#]{1,40}?)(\*\*|__)?\s*([:：])(\*\*|__)?(\s*)(.*)$/;
const TABLE = /^\s*\|.*\|\s*$/;
const DRAWN = /^\s*(?:(?:[-*_]\s*){3,}|[-:|\s]*-[-:|\s]*)$/;

interface Line {
  text: string; from: number; code: boolean; blank: boolean;
  kind: "heading" | "task" | "item" | "table" | "drawn" | "front" | "plain"; level: number;
  /** Where the line's own words start, after its marks. */
  words: number;
  label?: { name: string; value: number };
}

/** `list[i]`, where the loop round it has made sure there is one. */
const nth = <T,>(list: ArrayLike<T>, i: number): T => list[i] as T;
const isWordy = (s: string) => s.trim().split(/\s+/).length;
/** The line's label and where its value starts, for "Client: Acme" and "**Client:** Acme"; none for a web address, a time or a sentence. */
function labelOf(text: string, words: number): Line["label"] {
  const m = LABEL.exec(text.slice(words));
  if (!m) return undefined;
  const [, open = "", name = "", close = "", colon, after = "", gap = ""] = m;
  if (isWordy(name) > 4 || !/\p{L}/u.test(name) || (open !== "" && open !== close && open !== after)) return undefined;
  if (colon === ":" && !gap && !after && m[7]) return undefined;
  // "Remember: …" starts like a label; "we agreed: …" is a sentence going on.
  if (/^\p{Ll}/u.test(name.trim()) && !open) return undefined;
  return { name: name.trim(), value: words + text.slice(words).length - (m[7]?.length ?? 0) };
}

function linesOf(text: string): Line[] {
  let at = 0, front = text.startsWith("---\n") && /\n---[ \t]*(?:\n|$)/.test(text.slice(3));
  return scanLines(text).map(({ text: t, code }, i) => {
    const from = at;
    at += t.length + 1;
    const line: Line = { text: t, from, code, blank: !t.trim(), kind: "plain", level: 0, words: t.search(/\S/) < 0 ? t.length : t.search(/\S/) };
    if (front) { line.kind = "front"; if (i > 0 && /^---[ \t]*$/.test(t)) front = false; return line; }
    if (code || line.blank) return line;
    const h = HEADING.exec(t);
    if (h) return { ...line, kind: "heading", level: (h[1] ?? "").trim().length, words: (h[1] ?? "").length };
    if (TABLE.test(t)) return { ...line, kind: DRAWN.test(t) ? "drawn" : "table" };
    if (DRAWN.test(t)) return { ...line, kind: "drawn" };
    const b = BULLET.exec(t), words = b?.[0].length ?? 0;
    const kind = b?.[4] ? "task" : b?.[2] ? "item" : "plain";
    return { ...line, kind, words, ...(kind === "task" ? {} : { label: labelOf(t, words) }) };
  });
}

/** Ticked boxes open again, outside code: a template never holds a finished to-do. */
export function openBoxes(text: string): string {
  const lines = scanLines(text);
  return lines.map((l) => (l.code ? l.text : l.text.replace(/^((?:\s*>)*\s*(?:[-*+]|\d{1,9}[.)])\s+\[)[xX](\](?:\s|$))/, "$1 $2"))).join("\n");
}

/** Places in a line whose words mean something to a program: code, web addresses, links' addresses, links to notes, blanks. */
const kept = (line: string): [number, number][] => [...line.matchAll(/(`+)[\s\S]*?\1|\[\[[^\]\n]*\]\]|\]\([^)\n]*\)|<[^>\s]+>|\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:)\S+|\{[^{}\n]*\}/gi)].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);

// ---- which notes are laid out the same way

const NUMBERS = /\p{N}+(?:[.,:/-]\p{N}+)*/gu;
/** Words without what changes from one time to the next: dates, times and numbers. */
function steady(words: string): string {
  let s = words;
  for (const f of [...findDates(words)].reverse()) s = `${s.slice(0, f.from)} ${s.slice(f.to)}`;
  for (const f of findTimes(s).reverse()) s = `${s.slice(0, f.from)} ${s.slice(f.to)}`;
  return s.replace(/\{[^{}\n]*\}/g, " ").replace(NUMBERS, " ").replace(/[^\p{L}\p{M}]+/gu, " ").trim().toLowerCase();
}
export interface Shape { heads: string; count: number; title: string; /** The title holds a date or a number that a series would change. */ dated: boolean }
export function shapeOf(text: string): Shape {
  const at = titleSpan(text), title = at ? text.slice(at.start, Math.min(at.end, at.start + 200)) : "";
  const heads: string[] = [];
  // Most notes have no headings below the title, and need no closer look.
  if (/\n\s*#{1,6}\s/.test(text)) {
    let start = 0;
    for (const l of scanLines(text)) {
      if (!l.code && start > (at?.start ?? 0)) { const h = HEADING.exec(l.text); if (h?.[2]) heads.push(steady(h[2])); }
      start += l.text.length + 1;
    }
  }
  const pattern = steady(title);
  return { heads: heads.join("\n"), count: heads.length, title: pattern, dated: pattern !== title.replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim().toLowerCase() };
}
const sameHeads = (a: Shape, b: Shape) => a.count >= 2 && a.heads === b.heads && /\p{L}/u.test(a.heads);
const sameTitle = (a: Shape, b: Shape) => a.title.length > 2 && a.title === b.title;
/** Lines two notes share word for word, their titles left out. */
function sharedLines(a: string, b: string): number {
  const rest = (t: string) => new Set(openBoxes(t).split("\n").map((l) => l.trim()).filter((l) => /\p{L}/u.test(l)).slice(1));
  const has = rest(b);
  let n = 0;
  for (const l of rest(a)) if (has.has(l)) n++;
  return n;
}
export const alike = (a: string, b: string, sa = shapeOf(a), sb = shapeOf(b)): boolean => sameHeads(sa, sb) || (sameTitle(sa, sb) && sharedLines(a, b) >= 1);

type Seen = Pick<Note, "id" | "text" | "createdAt" | "updatedAt"> & { kind?: Note["kind"] };
const COMPARED = 6;
/** The other notes laid out like `note`, the newest first. */
export const notesLike = (note: { id: string | null; text: string }, notes: readonly Seen[], shape: (n: Seen) => Shape = (n) => shapeOf(n.text)): Seen[] => {
  const s = shapeOf(note.text);
  return notes.filter((n) => n.id !== note.id && (!n.kind || n.kind === "note") && alike(note.text, n.text, s, shape(n))).sort((a, b) => b.updatedAt - a.updatedAt);
};

/**
 * The layout an offer to make a template is about, as a key; null when these notes are not plainly a series the person
 * writes by hand. Stricter than `alike`: two headings or more in the same order, or a title that differs only in its date
 * or number over two lines that are the same.
 */
export function seriesKey(note: { id: string; text: string }, others: readonly Seen[]): { key: string; count: number } | null {
  const s = shapeOf(note.text);
  const strict = others.filter((n) => { const o = shapeOf(n.text); return sameHeads(s, o) || (s.dated && o.dated && sameTitle(s, o) && sharedLines(note.text, n.text) >= 2); });
  if (strict.length < 2) return null;
  return { key: (s.count >= 2 ? `h:${s.heads}` : `t:${s.title}`).slice(0, 300), count: strict.length + 1 };
}

// ---- names

/** Gives each blank its name: the same words are the same blank, other words under the same name are "Name 2". */
class Namer {
  private readonly had = new Map<string, string[]>();
  name(name: string, value: string | null): string {
    const base = blankName(name), key = base.toLowerCase(), was = this.had.get(key) ?? [];
    const v = value?.trim() ?? null, at = v === null ? -1 : was.indexOf(v);
    const n = at < 0 ? was.push(v ?? "\u0000") : at + 1;
    this.had.set(key, was);
    return n === 1 ? base : `${base} ${n}`;
  }
}
const AMOUNT = /^(?:[$€£¥₹]\s?[\d.,]+|[\d.,]*\d\s?(?:[$€£¥₹%]|USD|EUR|GBP|INR|JPY))$/u;
/** What to call words that change, from the words themselves. */
function callIt(value: string, fallback: string): string {
  const v = value.trim();
  if (AMOUNT.test(v)) return "Amount";
  if (/^[#№]?\p{N}[\p{N}.,]*$/u.test(v)) return "Number";
  if (/^(?:https?:|www\.)\S+$/i.test(v)) return "Link";
  const words = v.split(/\s+/);
  if (words.length <= 3 && words.every((w) => /^\p{Lu}/u.test(w))) return "Name";
  return fallback;
}
const plain = (heading: string) => heading.replace(/[\s:：]+$/u, "");

// ---- one line

const punctuation = (s: string) => !/[\p{L}\p{N}]/u.test(s.replace(/\b(?:at|to|from|until|till)\b/gi, ""));

/** The dates and times in `line` from `start`, as parts: the day the note was written is today's date, any other a blank called `name`. */
function whens(line: Line, start: number, day: Day, namer: Namer, name: { date: string; time: string }, all = false): Part[] {
  const off = kept(line.text), free = (f: { from: number; to: number }) => f.from >= start && !off.some(([a, b]) => f.from < b && f.to > a);
  const parts: Part[] = [];
  for (const f of findDates(line.text)) {
    if (!free(f)) continue;
    const today = isDay(f, day);
    // "December 2026" in a sentence is as likely a plan as the month it was written in: only a title or a heading's is taken.
    if (f.unit === "month" && line.kind !== "heading" && !all) continue;
    parts.push({ from: line.from + f.from, to: line.from + f.to, on: true, put: today ? `{Today as ${styleOf(f, day)}}` : `{${namer.name(name.date, f.text)}}` });
  }
  for (const t of findTimes(line.text)) if (free(t) && !parts.some((p) => p.from < line.from + t.to && p.to > line.from + t.from)) parts.push({ from: line.from + t.from, to: line.from + t.to, on: true, put: `{${namer.name(name.time, t.text)}}` });
  return parts.sort((a, b) => a.from - b.from);
}

/** A label's value: its dates and times where it is nothing else, or all of it as one blank. */
function valueParts(line: Line, day: Day, namer: Namer): Part[] {
  const l = line.label;
  if (!l) return [];
  const value = line.text.slice(l.value).trimEnd();
  // A label over a paragraph ("Note: …") is as likely to be the same every time: its dates change, its words are left.
  if (!value || blanksIn(value).length || isWordy(value) > 8 || /[.!?]\s+\p{Lu}/u.test(value)) return [];
  const when = whens(line, l.value, day, namer, { date: "\u0001", time: "\u0001" }, true);
  let rest = value;
  for (const p of [...when].reverse()) rest = rest.slice(0, p.from - line.from - l.value) + rest.slice(p.to - line.from - l.value);
  if (when.length && punctuation(rest)) return whens(line, l.value, day, namer, { date: l.name, time: when.length === 1 ? l.name : "Time" }, true);
  // Each label is its own blank, also where two hold the same words for now.
  return [{ from: line.from + l.value, to: line.from + l.value + value.length, on: true, put: `{${namer.name(l.name, null)}}` }];
}

// ---- against other notes

const MOST_LINES = 1200;
/** For each line of `a`, the same line in `b` (`exact`), or the one in its place that says something else, or -1. */
function pair(a: readonly Line[], b: readonly Line[]): { at: number; exact: boolean }[] {
  const out = a.map(() => ({ at: -1, exact: false }));
  const A = a.map((l, i) => [l, i] as const).filter(([l]) => !l.blank), B = b.map((l, i) => [l, i] as const).filter(([l]) => !l.blank);
  const ids = new Map<string, number>(), idOf = ([l]: readonly [Line, number]) => { const k = `${l.code ? "c" : "w"}${l.text.trimEnd()}`; const id = ids.get(k) ?? ids.size; ids.set(k, id); return id; };
  const ia = A.map(idOf), ib = B.map(idOf), n = A.length, m = B.length, eq = (i: number, j: number) => ia[i] === ib[j];
  const w = m + 1, best = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i * w + j] = eq(i, j) ? nth(best, (i + 1) * w + j + 1) + 1 : Math.max(nth(best, (i + 1) * w + j), nth(best, i * w + j + 1));
  let gapA = 0, gapB = 0;
  const gap = (toA: number, toB: number) => {
    let from = gapB;
    for (let i = gapA; i < toA; i++) for (let j = from; j < toB; j++) if (inPlace(nth(A, i)[0], nth(B, j)[0], i === 0 && j === 0)) { out[nth(A, i)[1]] = { at: nth(B, j)[1], exact: false }; from = j + 1; break; }
  };
  for (let i = 0, j = 0; i < n && j < m;) {
    if (eq(i, j)) { gap(i, j); out[nth(A, i)[1]] = { at: nth(B, j)[1], exact: true }; gapA = ++i; gapB = ++j; }
    else if (nth(best, (i + 1) * w + j) >= nth(best, i * w + j + 1)) i++; else j++;
  }
  gap(n, m);
  return out;
}

/** Two lines that are one line of the layout with other words in it. */
function inPlace(a: Line, b: Line, first: boolean): boolean {
  if (a.kind !== b.kind || a.code || b.code) return false;
  if (first) return true;
  if (a.kind === "heading" && a.level !== b.level) return false;
  if (a.label || b.label) return !!a.label && !!b.label && a.label.name.toLowerCase() === b.label.name.toLowerCase();
  const wa = a.text.slice(a.words), wb = b.text.slice(b.words), sa = steady(wa);
  if (sa.length > 2 && sa === steady(wb)) return true;
  const ta = sa.split(" "), tb = new Set(steady(wb).split(" "));
  const both = ta.filter((t) => t && tb.has(t)).length;
  return both >= 2 && both * 2 >= Math.max(ta.length, tb.size) + 1;
}

interface Token { from: number; to: number; text: string; when?: "date" | "time"; space: boolean }
/** A script without spaces between words is taken sign by sign. */
const WORDS = /[$€£¥₹]\s?\p{N}[\p{N}.,]*\p{N}|[$€£¥₹]\s?\p{N}|\p{N}[\p{N}.,]*(?:\s?[€£¥₹%])|[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}]|[\p{L}\p{M}\p{N}_](?:[\p{L}\p{M}\p{N}_'’.-]*[\p{L}\p{M}\p{N}_])?|\s+|[^\s]/gu;
function tokens(line: Line): Token[] {
  const out: Token[] = [], text = line.text.trimEnd(), off = kept(text);
  const found = [...findDates(text).map((f) => ({ ...f, when: "date" as const })), ...findTimes(text).map((f) => ({ ...f, when: "time" as const }))].filter((f) => f.from >= line.words && !off.some(([a, b]) => f.from < b && f.to > a)).sort((a, b) => a.from - b.from);
  const words = (from: number, to: number) => { for (const m of text.slice(from, to).matchAll(WORDS)) out.push({ from: from + (m.index ?? 0), to: from + (m.index ?? 0) + m[0].length, text: m[0], space: !m[0].trim() }); };
  let at = line.words;
  for (const f of found) { if (f.from < at) continue; words(at, f.from); out.push({ from: f.from, to: f.to, text: f.text, when: f.when, space: false }); at = f.to; }
  words(at, text.length);
  return out;
}
const eqToken = (a: Token | undefined, b: Token | undefined) => !!a && !!b && (a.text === b.text || (!!a.when && a.when === b.when));

/** A line against the same line in other notes: what differs, as parts. "whole" when nothing but its marks is the same. */
function differing(line: Line, others: readonly { line: Line; day: Day }[], day: Day, namer: Namer, heading: string): Part[] | "whole" {
  const mine = tokens(line), theirs = others.map((o) => ({ list: tokens(o.line), day: o.day }));
  const stay = mine.map(() => false);
  if (theirs.every((t) => t.list.length === mine.length)) mine.forEach((t, i) => { stay[i] = theirs.every((o) => eqToken(t, o.list[i])); });
  else {
    const most = Math.min(mine.length, ...theirs.map((t) => t.list.length));
    let head = 0, tail = 0;
    while (head < most && theirs.every((o) => eqToken(mine[head], o.list[head]))) head++;
    while (tail < most - head && theirs.every((o) => eqToken(mine[mine.length - 1 - tail], o.list[o.list.length - 1 - tail]))) tail++;
    for (let i = 0; i < head; i++) stay[i] = true;
    for (let i = 0; i < tail; i++) stay[mine.length - 1 - i] = true;
  }
  const solid = mine.map((t, i) => ({ t, i })).filter(({ t }) => /[\p{L}\p{N}]/u.test(t.text));
  if (!line.label && solid.length && !solid.some(({ t, i }) => stay[i] && !t.when)) return "whole";
  if (line.label) {
    const value = line.text.slice(line.label.value).trimEnd();
    // Empty here and filled in elsewhere: it is there to be filled in.
    if (!value) return [{ from: line.from + line.text.length, to: line.from + line.text.length, on: true, put: `${/\s$/.test(line.text) ? "" : " "}{${namer.name(line.label.name, null)}}` }];
    const inValue = (t: Token) => t.from >= (line.label?.value ?? 0);
    if (!mine.some((t) => inValue(t) && (t.when || !stay[mine.indexOf(t)]))) return [];
    const v = valueParts(line, day, namer);
    return v.length ? v : [{ from: line.from + line.label.value, to: line.from + line.label.value + value.length, on: true, put: `{${namer.name(line.label.name, null)}}` }];
  }
  const parts: Part[] = [];
  mine.forEach((t, i) => {
    if (!t.when || !stay[i] || theirs.every((o) => o.list.length === mine.length && o.list[i]?.text === t.text)) return;
    const f = t.when === "date" ? findDates(t.text)[0] : undefined;
    const today = f && isDay(f, day);
    parts.push({ from: line.from + t.from, to: line.from + t.to, on: true, put: f && today ? `{Today as ${styleOf(f, day)}}` : `{${namer.name(t.when === "date" ? "Date" : "Time", t.text)}}` });
  });
  // Words next to each other that all change are one blank.
  for (let i = 0; i < mine.length; i++) {
    if (stay[i] || mine[i]?.space) continue;
    let j = i;
    for (let k = i + 1; k < mine.length && (!stay[k] || mine[k]?.space); k++) if (!stay[k] && !mine[k]?.space) j = k;
    const { from, when } = nth(mine, i), { to } = nth(mine, j), words = line.text.slice(from, to), f = when && i === j ? findDates(words)[0] : undefined;
    parts.push({ from: line.from + from, to: line.from + to, on: true, put: f && isDay(f, day) ? `{Today as ${styleOf(f, day)}}` : `{${namer.name(f ? "Date" : line.kind === "table" && line.text.indexOf("|", line.text.indexOf("|") + 1) < from ? heading : callIt(words, heading), words)}}` });
    i = j;
  }
  return parts.sort((a, b) => a.from - b.from);
}

// ---- the proposal

const headingWords = (l: Line) => plain(HEADING.exec(l.text)?.[2] ?? "").replace(/[*_`]/g, "");
/** What the words at `line` are about: the heading above it (not the title), or a "Label:" that stands on its own line over a list. */
function aboutOf(lines: readonly Line[], line: number, steadyHead: (i: number) => boolean = () => true): string {
  const title = lines.findIndex((l) => !l.blank && l.kind !== "front");
  for (let i = line - 1; i > title; i--) {
    const l = nth(lines, i);
    if (l.kind === "heading") return steadyHead(i) ? headingWords(l) : "Text";
    if (l.label && l.kind === "plain" && !l.text.slice(l.label.value).trim() && steadyHead(i)) return l.label.name;
  }
  return "Text";
}

/** What stands in place of whole lines: the first one's marks and a blank; for a to-do only its empty box, which is no to-do yet; for table rows one row of blanks. */
function wholePut(lines: readonly Line[], first: number, last: number, namer: Namer, about: string): { from: number; to: number; put: string } {
  const l = nth(lines, first), end = nth(lines, last), to = end.from + end.text.trimEnd().length;
  if (l.kind === "table") {
    let top = first;
    while (top > 0 && (lines[top - 1]?.kind === "table" || lines[top - 1]?.kind === "drawn")) top--;
    const cells = (s: string) => s.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    const heads = top < first ? cells(nth(lines, top).text) : [];
    return { from: l.from + l.words, to, put: `| ${cells(l.text).map((_, i) => `{${namer.name(heads[i] || "Text", null)}}`).join(" | ")} |` };
  }
  if (l.kind === "task") return { from: l.from + l.words, to, put: "" };
  return { from: l.from + l.words, to, put: `{${namer.name(first === lines.findIndex((x) => !x.blank && x.kind !== "front") ? "Title" : l.kind === "heading" ? "Heading" : about, null)}}` };
}

/** The template this note would make: its text, and the parts of it that change each time. */
export function propose(note: Source, others: readonly Source[] = []): Plan {
  const text = openBoxes(note.text.replace(/\r\n/g, "\n")).replace(/\s+$/, ""), day = dayOfTime(note.createdAt), lines = linesOf(text), namer = new Namer();
  const had: Part[] = blanksIn(text).map((b) => { namer.name(b.name, `{${b.name}}`); return { from: b.from, to: b.to, put: `{${b.name}}`, on: true, fixed: true }; });
  const use = lines.length > MOST_LINES ? [] : others.slice(0, COMPARED).map((o) => ({ lines: linesOf(openBoxes(o.text.replace(/\r\n/g, "\n"))), day: dayOfTime(o.createdAt) })).filter((o) => o.lines.length <= MOST_LINES);
  const parts = use.length ? compare(lines, use, day, namer) : lines.flatMap((l) => alone(l, day, namer));
  const all = [...had, ...parts.filter((p) => !had.some((h) => p.from < h.to && p.to > h.from))].sort((a, b) => a.from - b.from);
  const plan: Plan = { text, parts: linked(text, lines, all), compared: use.length, name: "" };
  return { ...plan, name: nameOf(plan) };
}

function alone(line: Line, day: Day, namer: Namer): Part[] {
  if (line.code || line.blank || line.kind === "drawn") return [];
  if (line.label) { const v = valueParts(line, day, namer); if (v.length) return v; }
  return whens(line, 0, day, namer, { date: "Date", time: "Time" });
}

function compare(lines: readonly Line[], others: readonly { lines: Line[]; day: Day }[], day: Day, namer: Namer): Part[] {
  const pairs = others.map((o) => pair(lines, o.lines)), most = (n: number) => n * 2 > others.length;
  const state = lines.map((l, i): "stays" | "differs" | "only" => {
    if (l.blank || l.code || l.kind === "drawn" || most(pairs.filter((p) => p[i]?.exact).length)) return "stays";
    return most(pairs.filter((p) => (p[i]?.at ?? -1) >= 0).length) ? "differs" : "only";
  });
  const parts: Part[] = [];
  let run: number[] = [];
  const steadyHead = (i: number) => state[i] === "stays";
  const end = () => {
    const first = run[0], last = run[run.length - 1];
    if (first !== undefined && last !== undefined) parts.push({ ...wholePut(lines, first, last, namer, aboutOf(lines, first, steadyHead)), on: true, whole: true });
    run = [];
  };
  lines.forEach((l, i) => {
    if (l.blank) return;
    let whole = state[i] === "only";
    // The same date in notes written on one day says nothing: it is that day's date in each of them.
    if (state[i] === "stays") {
      const twins = pairs.flatMap((p, k) => (p[i]?.exact ? [others[k]?.day] : []));
      const now = !l.code && twins.length > 0 && twins.every((d) => d?.y === day.y && d.m === day.m && d.d === day.d) ? whens(l, 0, day, new Namer(), { date: "Date", time: "Time" }).filter((p) => p.put.startsWith("{Today as")) : [];
      if (now.length) { end(); parts.push(...now); return; }
    }
    if (state[i] === "differs") {
      const got = differing(l, pairs.flatMap((p, k) => { const at = p[i]?.at ?? -1, o = others[k]; return at >= 0 && o ? [{ line: nth(o.lines, at), day: o.day }] : []; }), day, namer, l.kind === "table" ? l.text.split("|")[1] ?? "" : aboutOf(lines, i, steadyHead));
      if (got !== "whole") { end(); parts.push(...got); return; }
      whole = true;
    }
    if (!whole || l.kind === "front") { end(); return; }
    // The title is a blank of its own; so are a heading, and table rows beside words.
    const before = run.length ? nth(lines, nth(run, run.length - 1)) : null;
    if (before && (l.kind === "heading" || before.kind === "heading" || (l.kind === "table") !== (before.kind === "table"))) end();
    run.push(i);
  });
  end();
  return parts;
}

/** A label's value that also stands in the title or a heading is the same blank there: "Kickoff with Acme" over "Client: Acme". */
function linked(text: string, lines: readonly Line[], parts: Part[]): Part[] {
  const out = [...parts], first = lines.find((l) => !l.blank && l.kind !== "front");
  for (const l of lines) {
    const start = l.label && l.from + l.label.value;
    const p = start === undefined ? undefined : parts.find((x) => x.on && !x.fixed && x.from === start && x.to > x.from && /^\{[^{}]+\}$/.test(x.put) && !/^\{Today\b/.test(x.put));
    const value = p ? text.slice(p.from, p.to).trim() : "";
    if (!p || value.length < 3 || isWordy(value) > 4 || !/^[\p{Lu}\p{Lo}]/u.test(value)) continue;
    for (const h of lines) {
      if (h.code || (h !== first && h.kind !== "heading")) continue;
      for (let at = h.text.indexOf(value, h.words); at >= 0; at = h.text.indexOf(value, at + value.length)) {
        const edge = (c: string | undefined) => !c || /\p{Lo}/u.test(value) || !/[\p{L}\p{N}_]/u.test(c);
        const from = h.from + at, to = from + value.length;
        if (!edge(h.text[at - 1]) || !edge(h.text[at + value.length])) continue;
        const over = out.filter((x) => from < x.to && to > x.from);
        if (over.some((x) => x.fixed || x.from !== from || x.to !== to)) continue;
        for (const x of over) out.splice(out.indexOf(x), 1);
        out.push({ from, to, on: true, put: p.put });
      }
    }
  }
  return out.sort((a, b) => a.from - b.from);
}

// ---- what the person changes, and what comes of it

/** The template: the note with every part that changes replaced. */
export function templateText({ text, parts }: Pick<Plan, "text" | "parts">): string {
  let out = "", at = 0;
  for (const p of parts) if (p.on) { out += text.slice(at, p.from) + p.put; at = p.to; }
  return out + text.slice(at);
}

/** A name for the template: the title without what changes. */
export function nameOf(plan: Pick<Plan, "text" | "parts">): string {
  const at = titleSpan(plan.text);
  if (!at) return "Template";
  const parts = plan.parts.filter((p) => p.on && p.from >= at.start && p.to <= at.end).map((p) => ({ ...p, from: p.from - at.start, to: p.to - at.start, put: " " }));
  const words = templateText({ text: plan.text.slice(at.start, at.end), parts }).replace(/[*_`]+/g, "").replace(/\(\s*\)|\[\s*\]/g, " ").replace(/\s+/g, " ")
    .replace(/^[\s,;:·•|–—-]+|(?:[\s,;:·•|–—-]+|\s(?:with|for|of|on|at|and|from|to))+$/giu, "").trim();
  return /[\p{L}\p{N}]/u.test(words) ? words.slice(0, 60).trim() : "Template";
}

export interface Piece { from: number; to: number; text: string; part?: Part }
export interface Row { /** The line's marks: "- ", "## ". */ marks: string; kind: Line["kind"] | "code"; level: number; from: number; pieces: Piece[] }

/** The note as rows of pieces to press: a part that changes, or the words between two of them. */
export function rowsOf(plan: Plan): Row[] {
  const rows: Row[] = [];
  let past = -1;
  for (const l of linesOf(plan.text)) {
    if (l.from < past) continue;
    const end = l.from + l.text.trimEnd().length, start = l.from + Math.min(l.words, l.text.trimEnd().length);
    const row: Row = { marks: l.text.slice(0, l.words), kind: l.code ? "code" : l.kind, level: l.level, from: l.from, pieces: [] };
    if (l.code || l.blank || l.kind === "drawn") { rows.push({ ...row, marks: "", pieces: l.blank ? [] : [{ from: l.from, to: end, text: l.text }] }); continue; }
    let at = start;
    for (const part of plan.parts.filter((p) => p.from >= start && p.from <= end)) {
      if (part.from > at) row.pieces.push({ from: at, to: part.from, text: plan.text.slice(at, part.from) });
      row.pieces.push({ from: part.from, to: part.to, text: plan.text.slice(part.from, part.to), part });
      at = Math.max(at, part.to);
    }
    if (at < end) row.pieces.push({ from: at, to: end, text: plan.text.slice(at, end) });
    past = Math.max(past, at);
    rows.push(row);
  }
  return rows;
}

/** Say of a part that it stays the same, or that it changes after all. Several lines that stay are lines again, each its own to press. */
export function flip(plan: Plan, part: Part): Plan {
  if (part.fixed) return plan;
  if (part.on && part.whole && plan.text.slice(part.from, part.to).includes("\n")) return { ...plan, parts: plan.parts.filter((p) => p !== part) };
  return { ...plan, parts: plan.parts.map((p) => (p === part ? { ...p, on: !p.on } : p)) };
}

/** `from`..`to` of the note becomes a blank: a few words of one line, or whole lines. Null when there is nothing there to blank. */
export function addBlank(plan: Plan, from: number, to: number): Plan | null {
  const lines = linesOf(plan.text), first = lines.findIndex((l) => l.from + l.text.length >= from), lastAt = lines.findIndex((l) => l.from + l.text.length >= to);
  if (first < 0 || lastAt < 0) return null;
  const names = new Namer();
  for (const p of plan.parts) for (const b of blanksIn(p.put)) names.name(b.name, null);
  const free = (name: string) => names.name(name.replace(/ \d+$/, ""), null);
  let last = lastAt;
  while (last > first && (nth(lines, last).blank || to <= nth(lines, last).from)) last--;
  const a = nth(lines, first);
  if (first === last && (a.code || a.blank || a.kind === "drawn")) return null;
  const about = aboutOf(lines, first), clear = (f: number, t: number) => plan.parts.filter((p) => p.to <= f || p.from >= t);
  if (first === last) {
    // Whole words, without the spaces round them.
    let f = Math.max(from, a.from + a.words), t = Math.min(to, a.from + a.text.trimEnd().length);
    const letter = (i: number) => /[\p{L}\p{M}\p{N}_]/u.test(plan.text[i] ?? "") && !/\p{Lo}/u.test(plan.text[i] ?? "");
    while (f < t && /[\s,;:]/.test(nth(plan.text, f))) f++;
    while (t > f && /[\s,;:]/.test(nth(plan.text, t - 1))) t--;
    if (f >= t) return null;
    while (f > a.from + a.words && letter(f) && letter(f - 1)) f--;
    while (t < a.from + a.text.length && letter(t - 1) && letter(t)) t++;
    if (plan.parts.some((p) => p.fixed && p.from < t && p.to > f)) return null;
    const all = f === a.from + a.words && t === a.from + a.text.trimEnd().length;
    if (!all || a.kind === "heading" || a.kind === "front") {
      const words = plan.text.slice(f, t), title = lines.findIndex((l) => !l.blank && l.kind !== "front") === first;
      const date = findDates(words)[0], time = findTimes(words)[0], whole = (x?: { from: number; to: number }) => !!x && x.from === 0 && x.to === words.length;
      const name = whole(date) ? "Date" : whole(time) ? "Time" : callIt(words, title ? "Title" : a.kind === "heading" ? "Heading" : a.label && f >= a.from + a.label.value ? a.label.name : about);
      return { ...plan, parts: [...clear(f, t), { from: f, to: t, on: true, put: `{${free(name)}}` }].sort((x, y) => x.from - y.from) };
    }
  }
  let start = first, stop = last;
  if (lines.slice(start, stop + 1).some((l) => l.code)) return null;
  if (a.kind === "heading" || a.kind === "front") return null;
  // A line next to a stretch that is one blank already joins it: five points are one blank to fill in, not five.
  const near = (i: number, by: number) => { let k = i + by; while (lines[k]?.blank) k += by; return k; };
  const wholeAt = (i: number) => { const l = lines[i]; return l && plan.parts.find((p) => p.whole && p.on && p.from <= l.from + l.words && p.to >= l.from + l.text.trimEnd().length); };
  const above = wholeAt(near(start, -1)), below = wholeAt(near(stop, 1));
  const lineOf = (pos: number) => lines.findIndex((l) => l.from + l.text.length >= pos);
  if (above && lines[lineOf(above.from)]?.kind === a.kind) start = lineOf(above.from);
  if (below && lines[lineOf(below.from)]?.kind === a.kind) stop = lineOf(below.to);
  const joined = plan.parts.filter((p) => p === above || p === below), had = joined.flatMap((p) => blanksIn(p.put))[0]?.name;
  const wide = new Namer();
  const made = wholePut(lines, start, stop, a.kind === "table" || had ? wide : names, about);
  return { ...plan, parts: [...clear(made.from, made.to), { ...made, ...(had && a.kind !== "table" ? { put: `{${had}}` } : {}), on: true, whole: true }].sort((x, y) => x.from - y.from) };
}

/** What a part reads as in a new note made on `now`: the date written out, or the blanks' names. */
export const shownAs = (part: Part, now = Date.now()): string => startText(part.put, now);
