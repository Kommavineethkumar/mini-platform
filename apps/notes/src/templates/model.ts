// "Your own templates" (labs): what a template is, its blanks, starting a note from one, and going from blank to blank.
// Pure logic over text; the rules that make a template out of a note are in propose.ts.
//
// A blank is a word in braces, "{Client}". Braces are plain text, so a template and a note half filled in survive export,
// Preview, a shared room and the switch being turned off; and in Markdown they mean nothing, where [Client] is half a link,
// <Client> is a tag that vanishes in Preview and __Client__ is bold. Unfilled, a reader still sees what belongs there.
// "{Today}" and "{Today as 5 December 2026}" are filled in as the note is made, the second in the style it shows.
import { scanLines } from "../core";
import { dayInFull, dayOfTime, writeDay } from "./dates";

export interface Template {
  id: string; name: string; text: string; createdAt: number; updatedAt: number;
  /** When notes were started from it: the newest ten. */
  used: number[];
}

/** One key each, so two windows never write over each other's, and never "note:", which is all that lists, search, to-dos, Schedule and the Agent read. */
export const TEMPLATE_PREFIX = "template:";
/** The layouts "Make a template" was turned down for. */
export const DECLINED_KEY = "templates.declined";
export const MOST_TEMPLATES = 100;
export const MAX_NAME = 80;

/** What storage holds, made safe. */
export function templateOf(stored: unknown): Template | null {
  const t = stored as Partial<Template> | null;
  if (!t || typeof t !== "object" || typeof t.id !== "string" || !t.id || typeof t.name !== "string" || typeof t.text !== "string") return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return { id: t.id, name: t.name.slice(0, MAX_NAME) || "Template", text: t.text, createdAt: num(t.createdAt), updatedAt: num(t.updatedAt), used: Array.isArray(t.used) ? t.used.filter((u): u is number => typeof u === "number").slice(-10) : [] };
}

const MONTH = 30 * 86_400_000;
/**
 * The order templates are offered in: the one started from most often in the last 30 days first; among equals the one used
 * last. Making a template counts as using it once, so a new one is not lost under the rest.
 */
export function inUseOrder(templates: readonly Template[], now = Date.now()): Template[] {
  const often = (t: Template) => [t.createdAt, ...t.used].filter((at) => at > now - MONTH).length;
  const last = (t: Template) => Math.max(t.createdAt, ...t.used);
  return [...templates].sort((a, b) => often(b) - often(a) || last(b) - last(a) || a.name.localeCompare(b.name));
}

type Named = Pick<Template, "id" | "name">;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const nameTaken = (name: string, templates: readonly Named[], but?: string): boolean => templates.some((t) => t.id !== but && same(t.name, name));
/** `name`, or "Name 2" and so on where there is one already. */
export function freeName(name: string, templates: readonly Named[]): string {
  const base = name.trim().slice(0, MAX_NAME - 4) || "Template";
  for (let n = 1; ; n++) { const tried = n === 1 ? base : `${base} ${n}`; if (!nameTaken(tried, templates)) return tried; }
}

// ---- blanks

export interface Blank { from: number; to: number; name: string }
/** Not after a letter, "$" or a backslash (`${x}`, `\frac{a}`), nor in double braces, nor holding a sign code uses. */
const BLANK = /(?<![A-Za-z0-9_\\$^{}])\{([\p{L}\p{N}](?:[^{}\n:;="<>|\\`]{0,58}[^{}\n:;="<>|\\`\s])?)\}(?!\})/gu;
const TODAY = /^today(?: as (.+))?$/i;
export const isToday = (name: string): boolean => TODAY.test(name);
/** Words as the name of a blank: nothing a blank cannot hold. */
export function blankName(words: string): string {
  const s = words.replace(/[{}\n:;="<>|\\`*_~#[\]]+/g, " ").replace(/\s+/g, " ").trim().replace(/^[^\p{L}\p{N}]+/u, "").slice(0, 40).trim();
  return /[\p{L}\p{N}]/u.test(s) ? s : "Text";
}
const spansOf = (line: string): [number, number][] => [...line.matchAll(/(`+)[\s\S]*?\1/g)].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);

/** Every blank in a text, in order, none in code. "{Today}" is one too. */
export function blanksIn(text: string): Blank[] {
  if (!text.includes("{")) return [];
  const out: Blank[] = [];
  let at = 0;
  for (const line of scanLines(text)) {
    if (!line.code && line.text.includes("{")) {
      const code = spansOf(line.text);
      for (const m of line.text.matchAll(BLANK)) {
        const from = m.index ?? 0;
        if (!code.some(([a, b]) => from >= a && from < b)) out.push({ from: at + from, to: at + from + m[0].length, name: m[1] ?? "" });
      }
    }
    at += line.text.length;
    at += text[at] === "\r" ? 2 : 1;
  }
  return out;
}

/** The names of what is filled in by hand, each once. */
export const blanksOf = (text: string): string[] => blanksIn(text).map((b) => b.name).filter((n, i, all) => !isToday(n) && all.indexOf(n) === i);

const key = (name: string) => name.trim().toLowerCase();
/** The names of the blanks a person fills in, so a "{word}" that is nobody's blank stays an ordinary word. */
export const namesIn = (texts: readonly string[]): Set<string> => new Set(texts.flatMap((t) => blanksIn(t).filter((b) => !isToday(b.name)).map((b) => key(b.name))));
export const leftIn = (text: string, known: ReadonlySet<string>): Blank[] => (known.size ? blanksIn(text).filter((b) => known.has(key(b.name))) : []);
export const sameBlank = (a: string, b: string) => key(a) === key(b);

/** The text a new note starts with: today's date where the template asks for it, every other blank left to fill in. */
export function startText(template: string, now = Date.now(), locales?: readonly string[]): string {
  const day = dayOfTime(now);
  let out = "", at = 0;
  for (const b of blanksIn(template)) {
    const m = TODAY.exec(b.name);
    if (!m) continue;
    // A style nobody can read is the date in full, never a blank that looks filled in.
    out += template.slice(at, b.from) + ((m[1] && writeDay(m[1], day, locales)) || dayInFull(day));
    at = b.to;
  }
  return out + template.slice(at);
}

/** An open box with nothing after it: somewhere to write a to-do. */
const EMPTY_BOX = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[ \][ \t]*$/gm;
/**
 * Where Tab goes from `at`: the next blank, or the one before it with `back`; round to the first (or last) while any is
 * left. From a blank just filled in (`filled`), an empty box that comes sooner is next, since that is the to-do to write.
 */
export function nextStop(text: string, at: number, known: ReadonlySet<string>, back: boolean, filled: boolean): Blank | null {
  const left = leftIn(text, known);
  if (back) return [...left].reverse().find((b) => b.to <= at) ?? left[left.length - 1] ?? null;
  const next = left.find((b) => b.from >= at);
  if (filled) {
    for (const m of text.matchAll(EMPTY_BOX)) {
      const end = (m.index ?? 0) + m[0].length;
      if (end <= at) continue;
      if (!next || end < next.from) return { from: end, to: end, name: "" };
      break;
    }
  }
  return next ?? left[0] ?? null;
}

// ---- a blank being filled in

/** The blank being typed over, and the others with its name. All places are in `text`. */
export interface Filling { text: string; name: string; from: number; to: number; others: { from: number; to: number }[] }

export const beginFilling = (text: string, blank: Blank, known: ReadonlySet<string>): Filling =>
  ({ text, name: blank.name, from: blank.from, to: blank.to, others: leftIn(text, known).filter((b) => b.from !== blank.from && sameBlank(b.name, blank.name)).map(({ from, to }) => ({ from, to })) });

/** The same after something was typed; null when the change was anywhere but in it. */
export function follow(f: Filling, text: string): Filling | null {
  if (text === f.text) return f;
  const to = text.length - (f.text.length - f.to);
  if (to < f.from || text.slice(0, f.from) !== f.text.slice(0, f.from) || text.slice(to) !== f.text.slice(f.to)) return null;
  const by = to - f.to;
  return { ...f, text, to, others: f.others.map((o) => (o.from >= f.to ? { from: o.from + by, to: o.to + by } : o)) };
}

/** What was typed, put in the others too, as one change; null when there is nothing to put, or it is there already. */
export function fillOthers(f: Filling): { from: number; to: number; insert: string; after: Filling } | null {
  // A new line ends what was typed for the blank.
  const value = f.text.slice(f.from, f.to).split("\n")[0]?.trim() ?? "";
  if (!value || !f.others.length || blanksIn(value).some((b) => sameBlank(b.name, f.name))) return null;
  if (f.others.every((o) => f.text.slice(o.from, o.to) === value)) return null;
  const start = Math.min(...f.others.map((o) => o.from)), end = Math.max(...f.others.map((o) => o.to));
  let insert = "", at = start, from = f.from, to = f.to;
  const others: Filling["others"] = [];
  for (const o of f.others) {
    insert += f.text.slice(at, o.from);
    others.push({ from: start + insert.length, to: start + insert.length + value.length });
    insert += value;
    at = o.to;
    const by = value.length - (o.to - o.from);
    if (o.from < f.from) { from += by; to += by; }
  }
  insert += f.text.slice(at, end);
  return { from: start, to: end, insert, after: { ...f, text: f.text.slice(0, start) + insert + f.text.slice(end), from, to, others } };
}

// ---- the ready-made ones

/** The starters Notes has always had, with their blanks marked. Kept short: a person's own templates are the point. */
export const STARTERS: readonly { name: string; icon: string; text: string }[] = [
  { name: "Meeting notes", icon: "users", text: "# {Subject}, {Today}\n\nWith: {People}\n\n## Agenda\n\n- {Topic}\n\n## Decisions\n\n- \n\n## To-dos\n\n- [ ] " },
  { name: "To-do list", icon: "check", text: "# {List name}\n\n- [ ] \n- [ ] \n- [ ] " },
  { name: "Daily journal", icon: "edit", text: "# Journal, {Today}\n\n" },
];
