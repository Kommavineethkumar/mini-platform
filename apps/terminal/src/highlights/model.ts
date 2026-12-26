// Highlights: words or patterns a person wants coloured in what their terminals print, and told about when they are elsewhere. Pure.
import { freeName } from "../themes/model";
import { checkPattern, LINE_MAX, type Checked } from "./pattern";

export const COLORS = ["red", "yellow", "green", "cyan", "blue", "magenta", "brightBlack"] as const;
export type Color = (typeof COLORS)[number];
export const COLOR_WORDS: Record<Color, string> = { red: "Red", yellow: "Yellow", green: "Green", cyan: "Teal", blue: "Blue", magenta: "Purple", brightBlack: "Grey" };
const USUAL: Color = COLORS[1];
export const LOOKS = [{ value: "text", label: "Text" }, { value: "background", label: "Background" }, { value: "underline", label: "Underline" }, { value: "line", label: "Whole line" }] as const;
export type Look = (typeof LOOKS)[number]["value"];

export interface Rule {
  id: string;
  name: string;
  /** Words (several, with commas between them) or a regular expression. */
  kind: "words" | "pattern";
  find: string;
  matchCase: boolean;
  wholeWord: boolean;
  color: Color;
  look: Look;
  on: boolean;
  /** Tell the person when it matches in a terminal they are not looking at. */
  tell: boolean;
  /** The ids of the profiles it is for. Empty: every terminal. */
  profiles: string[];
}

export const RULES_MAX = 60, NAME_MAX = 40, FIND_MAX = 300, WORDS_MAX = 40, PROFILES_MAX = 40;
let made = 0;
export const newId = (): string => `h${Date.now().toString(36)}${(made++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const blank = (): Rule => ({ id: newId(), name: "", kind: "words", find: "", matchCase: false, wholeWord: true, color: USUAL, look: "background", on: true, tell: false, profiles: [] });

const oneLine = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, max).trim() : "");
/** The words as they are listed: "a, b" in double quotes is one of them, comma and all. */
export function wordsOf(find: string): string[] {
  const out: string[] = [];
  for (const m of find.matchAll(/"([^"]*)"|([^,"]+)/g)) { const w = (m[1] ?? m[2] ?? "").trim(); if (w && !out.includes(w) && out.length < WORDS_MAX) out.push(w); }
  return out;
}
export const nameFor = (r: Pick<Rule, "name" | "find" | "kind">): string => oneLine(r.name, NAME_MAX) || oneLine(r.kind === "words" ? wordsOf(r.find).join(", ") : r.find, NAME_MAX) || "Highlight";

const has = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);
/** A rule as it was stored or written in a file, or null when it is none. Whether its pattern may run is `compile`'s to say. */
export function readRule(raw: unknown): Rule | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== "string" || !/^[\w-]{1,40}$/.test(o.id) || typeof o.find !== "string") return null;
  const find = o.find.replace(/[\r\n]+/g, " ");
  if (!find.trim() || find.length > FIND_MAX || !has(["words", "pattern"], o.kind)) return null;
  const rule = {
    id: o.id, kind: o.kind, find, matchCase: o.matchCase === true, wholeWord: o.wholeWord === true,
    color: has(COLORS, o.color) ? o.color : USUAL, look: has(LOOKS.map((l) => l.value), o.look) ? o.look : "text",
    on: o.on !== false, tell: o.tell === true,
    profiles: Array.isArray(o.profiles) ? o.profiles.filter((p): p is string => typeof p === "string" && !!p && p.length <= 80).slice(0, PROFILES_MAX) : [],
  };
  return { ...rule, name: nameFor({ ...rule, name: oneLine(o.name, NAME_MAX) }) };
}

// ---- the ready-made ones

export interface ReadySet { id: "errors" | "warnings" | "addresses"; label: string; says: string; rules: readonly Rule[] }
const ready = (id: string, name: string, find: string, color: Color, look: Look): Rule => ({ id, name, kind: "pattern", find, matchCase: false, wholeWord: false, color, look, on: true, tell: false, profiles: [] });
const PART = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
export const READY: readonly ReadySet[] = [
  { id: "errors", label: "Errors", says: "Words such as error, failed and fatal, but not “0 errors”", rules: [ready("ready-errors", "Errors", "(?<!\\b(?:0|no) |\\w)(?:\\w*error|errors|err!|fail(?:ed|ure|ures|s)?|fatal|panic|\\w*exception|denied)(?!\\w)", "red", "text")] },
  { id: "warnings", label: "Warnings", says: "Words such as warning and deprecated, but not “0 warnings”", rules: [ready("ready-warnings", "Warnings", "(?<!\\b(?:0|no) |\\w)(?:warn|\\w*warning|warnings|deprecated)(?!\\w)", "yellow", "text")] },
  { id: "addresses", label: "Addresses", says: "Web addresses and IP addresses", rules: [
    ready("ready-web", "Web addresses", "\\b(?:https?|wss?|ftp)://[^\\s\"'`<>]*[^\\s\"'`<>.,;:!?)\\]}]", "blue", "underline"),
    ready("ready-ip", "IP addresses", `(?<![\\w.])(?:${PART}\\.){3}${PART}(?::\\d{1,5})?(?!\\w|\\.\\d)|(?<![\\w:])(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?![\\w:])`, "cyan", "text"),
  ] },
];
const SAYS = new Map(READY.flatMap((s) => s.rules.map((r) => [r.id, s] as const)));
/** What a rule looks for, in a line under its name. A ready-made one that was not changed says it in words. */
export function saysOf(r: Rule): string {
  const from = SAYS.get(r.id)?.rules.find((x) => x.id === r.id);
  if (from && from.find === r.find) return r.id === "ready-web" ? "Starts with http://, https:// or the like" : r.id === "ready-ip" ? "Such as 192.168.1.20" : SAYS.get(r.id)!.says;
  const what = r.kind === "pattern" ? r.find : wordsOf(r.find).join(", ");
  // Named after what it looks for: that is said once.
  return what !== r.name ? what : r.kind === "pattern" ? "A pattern" : `${r.wholeWord ? "Whole words" : "Also inside words"}, ${r.matchCase ? "capitals as written" : "capitals or not"}`;
}
/** The sets of which nothing is in the list yet. */
export const readyLeft = (rules: readonly Rule[]): ReadySet[] => READY.filter((s) => !s.rules.some((r) => rules.some((x) => x.id === r.id)));

// ---- the list

export const full = (n: number): boolean => n > RULES_MAX;
export function addRules(list: readonly Rule[], add: readonly Rule[]): Rule[] {
  const next = [...list];
  for (const r of add) if (!next.some((x) => x.id === r.id)) next.push(r);
  if (full(next.length)) throw new Error(`Terminal keeps up to ${RULES_MAX} highlights. Delete one first.`);
  return next;
}
export const moveRule = (list: readonly Rule[], id: string, by: -1 | 1): Rule[] => {
  const at = list.findIndex((r) => r.id === id), to = at + by, next = [...list];
  if (at < 0 || to < 0 || to >= list.length) return next;
  [next[at], next[to]] = [next[to]!, next[at]!];
  return next;
};
export function duplicateRule(list: readonly Rule[], id: string): Rule[] {
  const at = list.findIndex((r) => r.id === id), from = list[at];
  if (!from) return [...list];
  const copy = { ...from, id: newId(), name: freeName(`${from.name.slice(0, NAME_MAX - 5)} copy`, list.map((r) => r.name)) };
  const next = [...list.slice(0, at + 1), copy, ...list.slice(at + 1)];
  if (full(next.length)) throw new Error(`Terminal keeps up to ${RULES_MAX} highlights. Delete one first.`);
  return next;
}

// ---- looking

export interface Matcher { rule: Rule; re: RegExp; /** As much of a line as it is given. */ line: number }
export type Compiled = { ok: true; matcher: Matcher } | { ok: false; why: string };
const escaped = (w: string) => w.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

export function compile(rule: Rule): Compiled {
  if (rule.find.length > FIND_MAX) return { ok: false, why: `Use up to ${FIND_MAX} letters.` };
  let source: string, checked: Checked = { ok: true, line: LINE_MAX };
  if (rule.kind === "words") {
    const words = wordsOf(rule.find).sort((a, b) => b.length - a.length);
    if (!words.length) return { ok: false, why: "Write a word to look for." };
    source = words.map((w) => (rule.wholeWord ? `${/^[\p{L}\p{N}_]/u.test(w) ? "(?<![\\p{L}\\p{N}_])" : ""}${escaped(w)}${/[\p{L}\p{N}_]$/u.test(w) ? "(?![\\p{L}\\p{N}_])" : ""}` : escaped(w))).join("|");
  } else {
    if (!rule.find.trim()) return { ok: false, why: "Write a pattern to look for." };
    source = rule.find;
    checked = checkPattern(source, rule.matchCase);
  }
  if (!checked.ok) return checked;
  try { return { ok: true, matcher: { rule, re: new RegExp(source, rule.matchCase ? "gu" : "giu"), line: checked.line } }; }
  catch { return { ok: false, why: "This cannot be used as a pattern." }; }
}

export type Range = readonly [from: number, to: number];
/** More places than anyone looks at in one line. */
const HITS_MAX = 200;
export function hits(m: Matcher, line: string): Range[] {
  const text = line.length > m.line ? line.slice(0, m.line) : line, out: Range[] = [];
  m.re.lastIndex = 0;
  for (let r = m.re.exec(text); r && out.length < HITS_MAX; r = m.re.exec(text)) {
    if (r[0]) out.push([r.index, r.index + r[0].length]); else m.re.lastIndex = r.index + ((text.codePointAt(r.index) ?? 0) > 0xffff ? 2 : 1);
  }
  return out;
}

/** A stretch of a line in one rule's look. `ground`: a rule for the whole line lies under it. */
export interface Span { from: number; to: number; rule: Rule; ground?: Rule }
/** Who colours what: the first rule in the list that matches a stretch has it. A whole line goes on under what earlier rules coloured in it. */
export function spansOf(found: readonly { rule: Rule; ranges: readonly Range[] }[], length: number): Span[] {
  let out: Span[] = [], ground: Rule | undefined;
  const add = (rule: Rule, from: number, to: number) => {
    let at = from;
    for (const s of out) {
      if (s.to <= at || s.from >= to) continue;
      if (s.from > at) out = [...out, { from: at, to: s.from, rule }];
      at = Math.max(at, s.to);
    }
    if (at < to) out = [...out, { from: at, to, rule }];
    out.sort((a, b) => a.from - b.from);
  };
  for (const { rule, ranges } of found) {
    if (!ranges.length) continue;
    if (rule.look === "line") { if (!ground) { ground = rule; out = out.map((s) => (s.rule.look === "background" ? s : { ...s, ground: rule })); } add(rule, 0, length); }
    else for (const [from, to] of ranges) add(rule, from, to);
  }
  return out;
}

// ---- in a file

const FILE_KIND = "mini-terminal-highlights";
export const FILE_NAME = "terminal-highlights.json", FILE_BYTES = 256 * 1024;
/** Which profiles a rule is for is left out: they are this computer's own. */
export const writeRules = (rules: readonly Rule[]): string => `${JSON.stringify({ kind: FILE_KIND, version: 1, highlights: rules.map(({ id: _, profiles: __, ...r }) => r) }, null, 2)}\n`;
export interface Found { rule: Rule; /** Why it cannot be used. */ why?: string; /** The same one is in the list. */ known: boolean }
export type FileRead = { ok: true; found: Found[]; /** Rows that are no highlight. */ unread: number; /** Rows past the limit. */ over: number } | { ok: false; why: string };
const same = (a: Rule, b: Rule) => a.kind === b.kind && a.find === b.find && a.matchCase === b.matchCase && a.wholeWord === b.wholeWord && a.look === b.look && a.color === b.color;

export function readRules(text: string, list: readonly Rule[]): FileRead {
  if (text.length > FILE_BYTES) return { ok: false, why: "This file is too large to hold highlights." };
  let raw: unknown;
  try { raw = JSON.parse(text.replace(/^\ufeff/, "")); } catch { return { ok: false, why: "This is not a file that Terminal saved highlights to." }; }
  const o = raw as { kind?: unknown; highlights?: unknown } | null;
  if (!o || typeof o !== "object" || o.kind !== FILE_KIND || !Array.isArray(o.highlights)) return { ok: false, why: "This is not a file that Terminal saved highlights to." };
  if (!o.highlights.length) return { ok: false, why: "There are no highlights in this file." };
  const found: Found[] = [], rows = o.highlights.slice(0, RULES_MAX);
  let unread = 0;
  for (const row of rows) {
    // A file never decides an id, a profile, or that it may send alerts.
    const rule = row && typeof row === "object" ? readRule({ ...row, id: newId(), profiles: [], tell: false }) : null;
    if (!rule) { unread++; continue; }
    const c = compile(rule);
    found.push({ rule, known: list.some((r) => same(r, rule)), ...(c.ok ? {} : { why: c.why }) });
  }
  if (!found.length) return { ok: false, why: "None of the highlights in this file can be read." };
  return { ok: true, found, unread, over: Math.max(0, o.highlights.length - rows.length) };
}
