// "A follow-up from meeting notes" (labs): what a note says was decided, who does what and what is still open, and the message
// made from it. Read from the note's own lines by simple rules, nothing guessed. No imports but the note rules in core.ts.
import { TASK_LINE, scanLines, titleOf } from "../core";

export type PartId = "decided" | "doing" | "open";
export type Format = "plain" | "markdown";
export const PARTS: readonly PartId[] = ["decided", "doing", "open"];
export const PART_LABEL: Record<PartId, string> = { decided: "What we decided", doing: "Who does what", open: "Still open" };
/** The group of to-dos that name no one, when others do. */
export const NO_ONE = "No name yet";

export interface FollowLine {
  /** Its part and words, so it stays the same line while the note changes around it. */
  key: string;
  /** The words, with their Markdown marks. */
  text: string;
  /** Who does it, as people write a name; null when the line names no one. */
  person: string | null;
  /** The line this one was indented under. */
  under: string | null;
  /** Where it is in the note, 0-based. */
  line: number;
}
export interface FollowUp { title: string; lines: Record<PartId, FollowLine[]> }
/** One line of the message; `id` says what it is, so a later version can be put into a message the person has changed. */
export interface MessageLine { id: string; text: string }

// ---------------------------------------------------------------- words

/** `[label](address "title")` and `![alt](address)`, where the address may hold one pair of brackets. */
const LINK = /(!?)\[([^[\]]*)\]\(\s*<?((?:[^\s()<>]|\([^\s()<>]*\))*)>?(?:\s+["'][^"']*["'])?\s*\)/g;
const isAddress = (s: string) => /^(?:https?:\/\/|mailto:)/i.test(s);
const MARKS = /(\*\*|__|~~|==)(\S(?:.*?\S)?)\1/g;

/** Links to other notes open only in this library, so they go out as their words (so do links to files beside the note). */
const noNoteLinks = (s: string) => s.replace(/!?\[\[([^[\]|]+)\|([^[\]]+)\]\]/g, "$2").replace(/!?\[\[([^[\]]+)\]\]/g, "$1");

/** A line as people read it: no Markdown marks, and a link as its words and its address. */
export function plainLine(text: string): string {
  const kept: string[] = [];
  const keep = (s: string) => `\u0000${kept.push(s) - 1}\u0000`;
  let s = text.replace(/(`+)(.+?)\1/g, (_m, _t, code: string) => keep(code.trim()));
  s = noNoteLinks(s).replace(LINK, (_m, _i, label: string, to: string) => {
    const address = to.replace(/^mailto:/i, "");
    if (!isAddress(to)) return label;
    return !label.trim() || label.trim() === address ? keep(address) : `${label.trim()} ${keep(`(${address})`)}`;
  });
  s = s.replace(/<((?:https?:\/\/|mailto:)[^\s>]+)>/gi, (_m, a: string) => keep(a.replace(/^mailto:/i, ""))).replace(/https?:\/\/[^\s]+/gi, (a) => keep(a));
  s = s.replace(/\\([\\`*_{}[\]()#+.!|>~-])/g, (_m, c: string) => keep(c));
  s = s.replace(MARKS, "$2").replace(MARKS, "$2").replace(/(^|[^\w*])\*(\S(?:[^*]*\S)?)\*(?![\w*])/g, "$1$2").replace(/(^|\W)_(\S(?:[^_]*\S)?)_(?!\w)/g, "$1$2");
  // A kept piece can sit inside another (code in a link's words), so they go back last in, first out.
  for (let i = kept.length - 1; i >= 0; i--) s = s.replace(`\u0000${i}\u0000`, () => kept[i] ?? "");
  return s.replace(/\s+/g, " ").trim();
}

const capital = (s: string) => s.replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase());

// ---------------------------------------------------------------- reading the note

const DECIDED_HEAD = /^(?:(?:key|main|our|the) )?(?:decisions?|agreements?)(?: (?:made|taken|reached))?$|^(?:what (?:we|was|we have|we've) )?(?:decided|agreed)(?: on)?$/;
const OPEN_HEAD = /^(?:(?:open|outstanding|unanswered|remaining) )?questions?$|^(?:still )?open(?: (?:questions?|points?))?$|^still to decide$|^to (?:decide|be decided)$|^decisions? needed$/;

function partOfHeading(words: string): PartId | null {
  const s = plainLine(words).toLowerCase().replace(/’/g, "'").replace(/^[\d.)\s]+/, "").replace(/[\s:.#]+$/, "");
  return DECIDED_HEAD.test(s) ? "decided" : OPEN_HEAD.test(s) ? "open" : null;
}

/** "Decision:", "**Agreed:**" and the like, which the part's own heading says already. */
const DECIDED_WORD = "(?:decisions?|decided|agreed|agreement|we decided|we agreed)";
const DECIDED_LEAD = new RegExp(`^(?:(\\*\\*|__|\\*|_)${DECIDED_WORD}\\s*(?::\\s*\\1|\\1\\s*:)|${DECIDED_WORD}\\s*:)\\s*`, "i");
const DECIDED_START = /^[*_]*(?:we )?(?:decided|agreed)\b/i;

const NAME = "\\p{Lu}[\\p{L}'’.-]*(?: \\p{Lu}[\\p{L}'’.-]*){0,2}";
const NAMES = `${NAME}(?:(?:, | and | & |/)${NAME}){0,3}`;
const NAME_FIRST = new RegExp(`^(\\*\\*|__|)(${NAMES})(?:\\1\\s*:|\\s*:\\1)\\s+(?=\\S)`, "u");
const NAME_ROUND = new RegExp(`(^|[^\\]\\p{L}])\\((${NAMES})\\)`, "u");
const AT_NAME = /(^|[\s(])@(\p{L}(?:[\p{L}\p{N}_-]|\.(?=[\p{L}\p{N}]))*)/u;
/** Words that stand where a name would and are not one. */
const NOT_A_NAME = new Set(("todo to-do task action actions note notes next question questions decision decisions agreed idea urgent important priority optional blocked waiting done later soon by due deadline date when " +
  "where who what why how update reminder warning info budget design marketing sales finance legal draft final new old high low medium today tomorrow monday tuesday wednesday thursday friday saturday sunday " +
  "january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec tbd tbc fyi asap q1 q2 q3 q4").split(" "));
/** Whether words written like a name can be one: "Monday" and "Budget" are not. */
export const aName = (s: string) => s.split(/, | and | & |\/| /).every((w) => !NOT_A_NAME.has(w.toLowerCase().replace(/\.$/, "")));

/** Who a to-do is for, and its words without the name where taking it out leaves a whole sentence. */
export function personOf(text: string): { person: string | null; text: string } {
  const first = text.match(NAME_FIRST);
  if (first?.[2] && aName(first[2])) return { person: first[2], text: capital(text.slice(first[0].length)) };
  const at = text.match(AT_NAME);
  if (at?.[2]) {
    const from = (at.index ?? 0) + (at[1] ?? "").length, to = from + at[2].length + 1;
    const before = text.slice(0, from).trim(), after = text.slice(to).trim();
    const person = capital(at[2]);
    if (!before) { const rest = after.replace(/^[:,–—-]\s*/, ""); return { person, text: rest ? capital(rest) : text }; }
    // At the end, or just before a date: the words read on without it. In the middle of a sentence it stays.
    if (!after || /^(?:by|before|on|due)\b/i.test(after)) return { person, text: capital(`${before} ${after}`.trim()) };
    if (before.endsWith("(") && after.startsWith(")")) return { person, text: capital(`${before.slice(0, -1).trim()} ${after.slice(1).trim()}`.trim()) };
    return { person, text };
  }
  const round = text.match(NAME_ROUND);
  if (round?.[2] && aName(round[2])) {
    const from = (round.index ?? 0) + (round[1] ?? "").length;
    const rest = `${text.slice(0, from).trim()} ${text.slice(from + round[2].length + 2).trim()}`.trim().replace(/ ([.,;:!?])/g, "$1");
    if (rest) return { person: round[2], text: capital(rest) };
  }
  return { person: null, text };
}

/** The line above that this one may be indented under. */
interface Above { indent: number; key: string; part: PartId }
const BULLET = /^(\s*)(?:[-*+]|\d{1,9}[.)])\s+(.*)$/;
const RULE = /^\s*(?:[-*_]\s*){3,}$/;
/** A line that is only a label: "Decisions:" or "**Decisions**". */
const labelOf = (s: string): string | null => {
  const bold = s.match(/^(\*\*|__)([^*_]+)\1\s*:?$/);
  if (bold?.[2]) return bold[2];
  return /^[^\s:][^:]{0,40}:$/.test(s) ? s.slice(0, -1) : null;
};

/** What the note holds for a follow-up. The note's first line is its title and is not looked at. */
export function readFollowUp(markdown: string): FollowUp {
  const lines: Record<PartId, FollowLine[]> = { decided: [], doing: [], open: [] };
  const seen = new Set<string>();
  let row = -1;
  const add = (part: PartId, raw: string, person: string | null, under: string | null): string | null => {
    const text = noNoteLinks(raw).replace(LINK, (whole, _i, label: string, to: string) => (isAddress(to) ? whole : label)).trim(), words = plainLine(text), key = `${part}:${person ?? ""}:${words}`;
    if (!words) return null;
    if (!seen.has(key)) { seen.add(key); lines[part].push({ key, text, person, under, line: row }); }
    return key;
  };
  // The part the heading above puts a line in, and how that heading ends: a heading by the next as big, a label by a gap.
  let part: PartId | null = null, level = 0, gap = false, titled = false;
  let above: Above | null = null;
  for (const { text: line, code } of scanLines(markdown)) {
    row++;
    if (code) { above = null; continue; }
    const words = line.trim();
    if (!words) { gap = true; continue; }
    if (!titled) { titled = true; if (!TASK_LINE.test(line)) continue; }
    const heading = words.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const size = (heading[1] ?? "").length, says = partOfHeading(heading[2] ?? "");
      if (says) { part = says; level = size; } else if (!part || size <= level) { part = null; level = 0; }
      above = null; gap = false;
      continue;
    }
    if (words.startsWith("|") || words.startsWith("<!--") || RULE.test(line)) continue;
    const bullet = line.match(BULLET), task = line.match(TASK_LINE);
    const label = bullet ? null : labelOf(words);
    if (label !== null) {
      const says = partOfHeading(label);
      if (says) { part = says; level = 7; } else if (level === 7) { part = null; level = 0; }
      above = null; gap = false;
      if (says) continue;
    }
    // Under a label, a paragraph after a gap is something else again.
    if (level === 7 && gap && !bullet && above) { part = null; level = 0; }
    gap = false;
    const indent = (bullet?.[1] ?? "").replace(/\t/g, "    ").length;
    const parent: Above | null = bullet && above && indent > above.indent ? above : null;
    const took = (part: PartId, key: string | null): Above | null => (key && !parent ? { indent, key, part } : parent);
    let body = (bullet?.[2] ?? words).replace(/^(?:>\s*)+/, "").trim();
    if (task) {
      body = (task[3] ?? "").slice(1).trim();
      if (task[2] === " " && part === "open") above = took("open", add("open", body, null, null));
      else if (task[2] === " ") { const who = personOf(body); add("doing", who.text, who.person, null); above = null; }
      else if (part === "decided") above = took("decided", add("decided", body, null, null));
      else above = null;
      continue;
    }
    const lead = body.match(DECIDED_LEAD);
    const said = lead ? capital(body.slice(lead[0].length)) : body;
    const plain = plainLine(said);
    const asks = /\?["'”’)]*$/.test(plain) && !/^\S+$/.test(plain.replace(/^.*(?=https?:)/, ""));
    const at: PartId | null = asks || part === "open" ? "open" : lead || part === "decided" || DECIDED_START.test(body) ? "decided" : null;
    if (at) above = took(at, add(at, said, null, parent?.part === at ? parent.key : null));
    else if (!parent) above = null;
  }
  return { title: titled ? plainLine(titleOf(markdown).replace(/^\[[ xX]\]\s*/, "")) || "Untitled" : "Untitled", lines };
}

export const isEmpty = (f: FollowUp): boolean => PARTS.every((p) => f.lines[p].length === 0);

/** To-dos under the people they name, in the order first named; those that name no one come last. */
export function byPerson(lines: readonly FollowLine[]): { person: string | null; lines: FollowLine[] }[] {
  const groups = new Map<string, { person: string | null; lines: FollowLine[] }>();
  for (const l of lines) {
    const key = l.person?.toLocaleLowerCase() ?? "";
    const g = groups.get(key);
    if (g) g.lines.push(l); else groups.set(key, { person: l.person, lines: [l] });
  }
  return [...groups.values()].sort((a, b) => Number(a.person === null) - Number(b.person === null));
}

// ---------------------------------------------------------------- the message

/** Whether the title already holds a date, so the opening line does not say a second one. */
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b";
const DATED = new RegExp(`\\d{4}-\\d{2}-\\d{2}|\\b\\d{1,2}[./]\\d{1,2}[./]\\d{2,4}\\b|\\b\\d{1,2}(?:st|nd|rd|th)?(?: of)? ${MONTH}|\\b${MONTH}\\.? \\d{1,2}\\b`, "i");
export const saysDate = (title: string): boolean => DATED.test(title);

/** The date a note gives itself near its top ("Date: 22 December 2026"), as written. */
export function dateLine(markdown: string): string | null {
  for (const line of markdown.split("\n", 12)) {
    const m = plainLine(line.replace(BULLET, "$2")).match(/^date\s*:\s*(\S.{2,40})$/i);
    if (m?.[1] && /\d/.test(m[1])) return m[1].trim();
  }
  return null;
}

/** The message's lines: the opening, then each part that has something left in it. `off` holds the lines left out. */
export function writeMessage(f: FollowUp, off: ReadonlySet<string>, format: Format, date: string): MessageLine[] {
  const md = format === "markdown";
  const out: MessageLine[] = [{ id: "opening", text: `Follow-up from ${f.title}${saysDate(f.title) ? "" : `, ${date}`}` }];
  for (const part of PARTS) {
    const lines = f.lines[part].filter((l) => !off.has(l.key));
    if (!lines.length) continue;
    out.push({ id: `${part} gap`, text: "" }, { id: `${part} head`, text: `${md ? "## " : ""}${PART_LABEL[part]}` });
    if (md) out.push({ id: `${part} head gap`, text: "" });
    const item = (l: FollowLine) => out.push({ id: l.key, text: `${l.under && !off.has(l.under) ? "  " : ""}- ${md ? l.text : plainLine(l.text)}` });
    const groups = part === "doing" ? byPerson(lines) : [];
    // No one is named at all: a plain list says it better than one group called "No name yet".
    if (!groups.some((g) => g.person)) { lines.forEach(item); continue; }
    groups.forEach((g, i) => {
      const who = g.person ?? NO_ONE, id = `${part} who ${who.toLocaleLowerCase()}`;
      if (i) out.push({ id: `${id} gap`, text: "" });
      out.push({ id, text: md ? `**${who}**` : `${who}:` });
      if (md) out.push({ id: `${id} head gap`, text: "" });
      g.lines.forEach(item);
    });
  }
  return out;
}

export const messageText = (lines: readonly MessageLine[]): string => lines.map((l) => l.text).join("\n");

/** For each line of `a`, the line of `b` that is the same one, in order (-1: gone). */
function matched(a: readonly string[], b: readonly string[]): number[] {
  const at = a.map(() => -1);
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) { at[start] = start; start++; }
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) at[--endA] = --endB;
  const n = endA - start, m = endB - start;
  // Two long and quite different texts: what the ends share is enough, and nothing written is ever dropped.
  if (n * m > 1_000_000) return at;
  const best = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  const len = (i: number, j: number) => best[i]?.[j] ?? 0;
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    const row = best[i];
    if (row) row[j] = a[start + i] === b[start + j] ? len(i + 1, j + 1) + 1 : Math.max(len(i + 1, j), len(i, j + 1));
  }
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[start + i] === b[start + j]) at[start + i++] = start + j++;
    else if (len(i + 1, j) >= len(i, j + 1)) i++; else j++;
  }
  return at;
}

/**
 * The next message (a line ticked, another format) with the person's own changes kept. `was` is the message as it was made,
 * `text` as it reads now. Their added lines stay after the line they were written under; a line they reworded stays reworded
 * unless it is now left out; a line they deleted stays deleted.
 */
export function carryOver(was: readonly MessageLine[], text: string, next: readonly MessageLine[]): string {
  if (text === messageText(was)) return messageText(next);
  const mine = text.split("\n");
  const at = matched(was.map((l) => l.text), mine);
  const gone = new Set<string>(), reworded = new Map<string, string>(), added = new Map<string, string[]>();
  let prev = "", lost: string[] = [], from = 0;
  const settle = (to: number) => {
    const wrote = mine.slice(from, to);
    // As many lines written as taken away: the same lines in other words. Otherwise they are the person's own.
    if (wrote.length === lost.length) lost.forEach((id, i) => { reworded.set(id, wrote[i] ?? ""); });
    else { for (const id of lost) gone.add(id); if (wrote.length) added.set(prev, wrote); }
    lost = [];
  };
  was.forEach((l, i) => {
    const j = at[i] ?? -1;
    if (j < 0) { lost.push(l.id); return; }
    settle(j);
    prev = l.id; from = j + 1;
  });
  settle(mine.length);
  const out: string[] = [...(added.get("") ?? [])];
  const inNext = new Set(next.map((l) => l.id)), order = was.map((l) => l.id);
  /** What was written under lines that are not in the next message, which come right after `id` in this one. */
  const orphans = (i: number) => { for (let k = i; k < order.length && !inNext.has(order[k] ?? ""); k++) out.push(...(added.get(order[k] ?? "") ?? [])); };
  if (!inNext.has(order[0] ?? "")) orphans(0);
  for (const l of next) {
    if (!gone.has(l.id)) out.push(reworded.get(l.id) ?? l.text);
    out.push(...(added.get(l.id) ?? []));
    const i = order.indexOf(l.id);
    if (i >= 0) orphans(i + 1);
  }
  return out.join("\n");
}
