// A task typed in one line: "Send the slides @Asha #launch !high Fri". The date, the person, the labels and the priority are
// read from the end of the line, and what is left is the title. Pure, and the same readers as a pasted list (listTasks.ts).
//
// What it reads shows as chips under the box while the person types, so it reads a date with no word before it, which a pasted
// list does not. It still reads only what is certain, and what it read can be put back into the title (`kept`).
import type { FieldDef, Person, Task } from "./core";
import { visibleFields } from "./core";
import { suggestions } from "./mentionPick";
import { namesById } from "./boardPeople";
import { LOOSE_BEFORE, cut, dayWords, fold, parseDay, takeDue, takeWho } from "./listTasks";

export type PartKind = "due" | "who" | "label" | "priority";
/** One thing read from the line. `words`: as they were typed, with what set them apart. `value`: a day, a person's id, a label or an option's id. */
export interface LinePart { kind: PartKind; words: string; value: string; label: string; /** A label nobody on this board has used yet. */ fresh?: true }
export interface PriorityField { id: string; name: string; options: { id: string; label: string }[] }
export interface LineContext {
  today: string; people: readonly Person[]; meId: string;
  /** The labels the board has, the most used first. */
  labels: readonly string[];
  priority: PriorityField | null;
  /** The person picked from the list for a name, so two people who share one stay two people. */
  picked?: ReadonlyMap<string, string>;
}
export interface QuickLine { title: string; /** In the order they were typed. */ parts: LinePart[]; /** Why something that looks like a name or a date stays in the title. */ hint: string | null }

export const LABEL_MAX = 40;
/** Labels taken from one line. */
const LABELS_AT_ONCE = 8;

/** The board's own Priority field, the one "!high" sets. */
export function priorityField(defs: readonly FieldDef[]): PriorityField | null {
  const picks = visibleFields([...defs]).filter((d) => d.type === "select" && d.options?.length);
  const def = picks.find((d) => fold(d.name) === "priority") ?? picks.find((d) => d.id === "priority") ?? picks.find((d) => /\bpriority\b/i.test(d.name));
  return def ? { id: def.id, name: def.name, options: (def.options ?? []).map((o) => ({ id: o.id, label: o.label })) } : null;
}

/** The labels on these tasks, the most used first. */
export function boardLabels(tasks: readonly Pick<Task, "labels">[]): string[] {
  const seen = new Map<string, { label: string; n: number }>();
  for (const t of tasks) for (const l of t.labels) {
    const label = l.trim(), at = seen.get(label.toLowerCase());
    if (at) at.n++; else if (label) seen.set(label.toLowerCase(), { label, n: 1 });
  }
  return [...seen.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)).map((x) => x.label);
}

// ---------------------------------------------------------------- the end of the line

/** Before a day these make it a part of the title: "every Friday", "Black Friday", "her birthday is today". */
const NOT_DUE = new Set(["every", "each", "last", "past", "all", "a", "an", "my", "our", "your", "his", "her", "their", "about", "this", "first", "second", "third", "fourth", "1st", "2nd", "3rd", "4th", "early", "late", "mid", "is", "was", "are", "were", "vs", "&", "+",
  "black", "good", "cyber", "easter", "super", "casual", "happy", "ash", "palm"]);
const lastWord = (text: string): string => fold(/(\S+)\s*$/.exec(text)?.[1] ?? "").replace(/^[("“]+/, "");
const isPart = (word: string): boolean => LOOSE_BEFORE.has(word) || NOT_DUE.has(word);
/** Digits alone ("1.2.24", "3/4") are as often a version or a part as a day, unless the whole year is there. */
const sureDay = (words: string): boolean => /\p{L}/u.test(words) || /\d{4}/.test(words);

/** A day that is the last words of the line, with nothing or "on" before it: "Send the slides Fri", "Call the bank on 12 Jan". */
function takeBare(text: string, today: string): { text: string; words: string; day: string } | null {
  const starts = [...text.matchAll(/\S+/g)].map((m) => m.index);
  for (let i = Math.max(1, starts.length - 5); i < starts.length; i++) {
    const words = text.slice(starts[i]).replace(/[.;,]$/, "");
    const day = sureDay(words) ? parseDay(words, today) : null;
    if (!day) continue;
    const on = lastWord(text.slice(0, starts[i])) === "on" && i > 1;
    const from = starts[on ? i - 1 : i] ?? 0;
    if (isPart(lastWord(text.slice(0, from)))) return null;
    const c = cut(text, from);
    return c.text ? { ...c, day } : null;
  }
  return null;
}
const said = (words: string): boolean => /^[\s,;:(–—|-]*(?:due|by)\b/i.test(words);
/** "Trip Fri - Sun", "Trip 12 - 14 Jan": the start of a stretch stands before the day. */
const stretch = (head: string, words: string, today: string): boolean => (/[-–—]/.test(words) && /\d$/.test(head)) || !!takeBare(head, today) || !!parseDay(lastWord(head), today) && /\p{L}/u.test(lastWord(head));

/** A day with no year that has gone by is next year's: a line typed now is about what is still to come. */
function ahead(day: string, words: string, today: string): string {
  return day < today && !/\d{4}/.test(words) ? parseDay(`${Number(day.slice(0, 4)) + 1}${day.slice(4)}`, today) ?? day : day;
}

type Took = { text: string; part: LinePart } | { hint: string | null } | null;
function readDue(text: string, c: LineContext): Took {
  const d = takeDue(text, c.today);
  const at = d && "day" in d ? d : takeBare(text, c.today);
  if (!at) return d && "hint" in d && !d.soft ? { hint: d.hint } : null;
  if (!said(at.words)) {
    if (isPart(lastWord(at.text)) && !/[,;(–—|]|\s-\s/.test(at.words)) return null;
    if (stretch(at.text, at.words, c.today)) return { hint: "Two dates, so both stay in the title. Write “due” before the day it is due." };
  }
  const day = ahead(at.day, at.words, c.today);
  return { text: at.text, part: { kind: "due", words: at.words, value: day, label: dayWords(day, c.today) } };
}
function readWho(text: string, c: LineContext): Took {
  const typed = /(?:^|[\s,;(])@([^@]+)$/u.exec(text)?.[1] ?? "", id = c.picked?.get(fold(typed));
  const chosen = id ? c.people.filter((p) => p.id === id) : [];
  // Only the one that was picked answers to that name.
  const w = takeWho(text, chosen.length ? { ...c, people: chosen } : c);
  if (!w) return null;
  if ("hint" in w) return { hint: w.hint };
  return { text: w.text, part: { kind: "who", words: w.words, value: w.id, label: namesById(c.people, c.meId).get(w.id) ?? w.name } };
}
/** "Getting started" is written "#Getting started" or "#getting-started". */
const labelKey = (s: string): string => fold(s).replace(/[\s_-]+/g, "-");
/** A label nobody has used yet: one word that starts with a letter, so "#3" is a number. */
const newLabel = (s: string): boolean => /^\p{L}[\p{L}\p{M}\p{N}_-]*$/u.test(s) && s.length <= LABEL_MAX;
function readLabel(text: string, c: LineContext): Took {
  const at = text.lastIndexOf("#");
  if (at < 1 || !/[\s,;(]/.test(text.charAt(at - 1))) return null;
  const typed = text.slice(at + 1).replace(/[).,;\s]+$/, "");
  if (!/\p{L}/u.test(typed)) return null;
  const known = c.labels.find((l) => labelKey(l) === labelKey(typed)), head = cut(text, at);
  // "Post in #general" names a place, unless the board has that label.
  if (!head.text || (!known && (!newLabel(typed) || LOOSE_BEFORE.has(lastWord(head.text))))) return null;
  return { text: head.text, part: { kind: "label", words: head.words, value: known ?? typed, label: known ?? typed, ...(known ? {} : { fresh: true as const }) } };
}
const PRIORITY_WORDS = new Set(["low", "medium", "high", "urgent"]);
function readPriority(text: string, c: LineContext): Took {
  const m = /[\s,;(]!(\p{L}[^!@#]*?)[).,;]*$/u.exec(text);
  if (!m?.[1]) return null;
  const typed = fold(m[1]), option = c.priority?.options.find((o) => fold(o.label) === typed || fold(o.id) === typed);
  if (!option) return !c.priority && PRIORITY_WORDS.has(typed) ? { hint: `This board has no Priority field, so “!${m[1]}” stays in the title.` } : null;
  const head = cut(text, m.index + 1);
  return head.text ? { text: head.text, part: { kind: "priority", words: head.words, value: option.id, label: option.label } } : null;
}

const READERS: readonly [PartKind, (text: string, c: LineContext) => Took][] = [["due", readDue], ["who", readWho], ["label", readLabel], ["priority", readPriority]];

/** Names some words as one to leave in the title. */
export const keepKey = (p: Pick<LinePart, "kind" | "words">): string => `${p.kind}:${bareWords(p.words)}`;
const bareWords = (words: string): string => fold(words).replace(/^[\s,;:(–—|-]+|[\s).,;]+$/g, "");

/** Reads one line. `kept`: what the person put back into the title ({@link keepKey}). */
export function readQuick(text: string, c: LineContext, kept: ReadonlySet<string> = new Set()): QuickLine {
  const whole = text.trim(), parts: LinePart[] = [], labels = new Set<string>();
  let head = whole, tail = "", hint: string | null = null;
  const has = (k: PartKind) => k !== "label" && parts.some((p) => p.kind === k);
  for (let round = 0; round < 16; round++) {
    let took: Took = null;
    for (const [kind, read] of READERS) {
      if (has(kind) || labels.size >= LABELS_AT_ONCE && kind === "label") continue;
      const t = read(head, c);
      if (t && "part" in t) { took = t; break; }
      // Only what stands at the very end of the line is worth a word.
      if (t && !parts.length && !tail) hint ??= t.hint;
    }
    if (!took || !("part" in took)) break;
    const { part } = took;
    if (kept.has(keepKey(part))) tail = part.words + tail;
    else if (part.kind === "label" && labels.has(part.value.toLowerCase())) { /* named twice */ }
    else { parts.unshift(part); if (part.kind === "label") labels.add(part.value.toLowerCase()); }
    head = took.text;
  }
  return { title: parts.length || tail ? head + tail : whole, parts, hint };
}

/** What was put back and is still in the line: words that were deleted and typed again are read again. */
export function stillKept(text: string, kept: ReadonlySet<string>): ReadonlySet<string> {
  const now = fold(text), left = [...kept].filter((k) => now.includes(k.slice(k.indexOf(":") + 1)));
  return left.length === kept.size ? kept : new Set(left);
}

/** The line without one part, for a value that was then chosen some other way. */
export function withoutPart(text: string, part: LinePart): string {
  const at = text.lastIndexOf(part.words);
  return at < 0 ? text : `${text.slice(0, at)}${text.slice(at + part.words.length)}`;
}

// ---------------------------------------------------------------- completing a word

export interface LineOption { key: string; kind: Exclude<PartKind, "due">; label: string; /** Written in place of what was typed. */ insert: string; /** The person the inserted name stands for. */ person?: string; fresh?: true }
export interface Completion { from: number; options: LineOption[]; /** The one Enter takes, or -1: Enter then adds the task. */ active: number }
const MOST = 6;

/** What can stand for the "@…", "#…" or "!…" at the caret, or null when there is nothing to offer. */
export function completionAt(text: string, caret: number, c: LineContext): Completion | null {
  const before = text.slice(0, caret), m = /(?:^|[\s,;(])([@#!])([^@#!]*)$/u.exec(before);
  if (!m?.[1] || m[2] === undefined || /^\s|\s$/.test(m[2]) || /^\S/.test(text.slice(caret))) return null;
  const query = m[2], q = fold(query), from = caret - query.length - 1;
  const starts = (s: string) => fold(s).startsWith(q);
  let options: LineOption[] = [];
  if (m[1] === "@") {
    const names = namesById(c.people, c.meId), mine = c.people.find((p) => p.id === c.meId);
    if (c.people.length > 1) {
      if (mine && ("me".startsWith(q) || starts(mine.name))) options.push({ key: mine.id, kind: "who", label: names.get(mine.id) ?? mine.name, insert: "@me" });
      options.push(...suggestions(c.people, query, c.meId, MOST).map((p) => ({ key: p.id, kind: "who" as const, label: names.get(p.id) ?? p.name, insert: `@${p.name.replace(/\s+/g, " ").trim()}`, person: p.id })));
    }
    // "@Asha" already names somebody for certain: there is nothing left to pick.
    if (q && options.length === 1 && readQuick(`x @${query}`, c).parts[0]?.value === options[0]?.key) return null;
  } else if (m[1] === "#") {
    const key = labelKey(query);
    options = c.labels.filter((l) => labelKey(l).startsWith(key) || (key && labelKey(l).split("-").some((w) => w.startsWith(key)))).map((l) => ({ key: l, kind: "label" as const, label: l, insert: `#${l}` }));
    const exact = c.labels.some((l) => labelKey(l) === key);
    if (options.length === 1 && exact) return null;
    options = options.slice(0, MOST);
    if (options.length && !exact && newLabel(query)) options.push({ key: "+", kind: "label", label: query, insert: `#${query}`, fresh: true });
  } else {
    options = (c.priority?.options ?? []).filter((o) => starts(o.label)).map((o) => ({ key: o.id, kind: "priority" as const, label: o.label, insert: `!${o.label}` }));
    if (options.length === 1 && options[0] && fold(options[0].label) === q) return null;
  }
  options = options.slice(0, MOST + 1);
  if (!options.length) return null;
  // A sign alone, or a word that is whole already: Enter goes on adding the task unless something is chosen with the arrows.
  const whole = !q || options.some((o) => !o.fresh && fold(o.insert.slice(1)) === q);
  return { from, options, active: whole ? -1 : 0 };
}

/** The line with an option in place of what was typed, and where the writing goes on. */
export function complete(text: string, caret: number, at: Completion, option: LineOption): { text: string; caret: number } {
  const after = text.slice(caret), words = `${option.insert}${after.startsWith(" ") ? "" : " "}`;
  return { text: text.slice(0, at.from) + words + after, caret: at.from + option.insert.length + 1 };
}

/** What was read, as a sentence for a screen reader: "Due Fri, Mar 13. For Asha. Label launch." */
export function partsSaid(parts: readonly LinePart[]): string {
  const word: Record<PartKind, string> = { due: "Due", who: "For", label: "Label", priority: "Priority" };
  return parts.map((p) => `${word[p.kind]} ${p.label}.`).join(" ");
}
