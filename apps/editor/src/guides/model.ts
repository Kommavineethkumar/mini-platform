// See how code is nested (Labs, `labsGuides`): the reading of it, without a view. How many steps in each line is, which block a
// line is in, and what the functions and classes around it are called, all from the lines themselves, so it is the same for
// every language and never waits for one. No imports but how white space is measured.
import { leadOf } from "../indent/convert";
import type { Indent } from "../indent/detect";
import type { Lang } from "../langs/names";

/** A line's text by its number, from 1. */
export type LineAt = (n: number) => string;
/** How far a guide looks for the end of what it is in, before it gives up. */
const FAR = 5_000;

/** Steps in, a started one counted whole; -1 for a line with nothing on it. */
export function levelOf(text: string, indent: Indent): number {
  const { cols, chars } = leadOf(text, indent.size);
  return chars === text.length ? -1 : Math.ceil(cols / indent.size);
}

/** The levels of lines `from` to `to`; an empty line belongs to what is around it. */
export function levels(line: LineAt, from: number, to: number, last: number, indent: Indent): number[] {
  const out: number[] = [];
  const near = (n: number, dir: 1 | -1): number => { for (let i = n, left = 200; i >= 1 && i <= last && left > 0; i += dir, left--) { const l = levelOf(line(i), indent); if (l >= 0) return l; } return 0; };
  for (let n = from; n <= to;) {
    const l = levelOf(line(n), indent);
    if (l >= 0) { out.push(l); n++; continue; }
    const above = out.length ? out[out.length - 1] ?? 0 : near(n - 1, -1), below = near(n + 1, 1), fill = below > above ? above + 1 : below;
    for (; n <= to && levelOf(line(n), indent) < 0; n++) out.push(fill);
  }
  return out;
}

const CLOSER = /^(?:[)\]}]|<\/|end\b|fi\b|done\b|esac\b)/;

/** The block the line at `at` is in, opens or closes: its guide's step, and its first and last line as far as `reach` asks. */
export function blockAt(line: LineAt, at: number, last: number, indent: Indent, reach: { from: number; to: number }): { step: number; from: number; to: number } | null {
  const [own = 0] = levels(line, at, at, last, indent), text = line(at).trim();
  const next = (n: number, dir: 1 | -1): number => { for (let i = n, left = 200; i >= 1 && i <= last && left > 0; i += dir, left--) { const l = levelOf(line(i), indent); if (l >= 0) return l; } return -1; };
  const opens = !!text && next(at + 1, 1) > own, closes = !opens && CLOSER.test(text) && next(at - 1, -1) > own;
  const step = opens || closes ? own : own - 1;
  if (step < 0) return null;
  let from = opens ? at + 1 : at, to = closes ? at - 1 : at, blank = 0;
  const inside = (n: number): boolean => { const l = levelOf(line(n), indent); return l < 0 || l > step; };
  if (!opens) for (let left = FAR; from - 1 >= Math.max(1, reach.from) && left > 0 && inside(from - 1); left--) from--;
  if (!closes) for (let left = FAR; to + 1 <= Math.min(last, reach.to) && left > 0 && inside(to + 1); left--) { to++; blank = levelOf(line(to), indent) < 0 ? blank + 1 : 0; }
  return { step, from, to: to - blank };
}

// ---------------------------------------------------------------- names

/** Kinds of file that have no functions or classes to name. */
const NAMELESS = new Set<Lang>([null, "markdown", "json", "jsonc", "css", "scss", "sass", "less", "html", "xml", "yaml", "toml", "ini", "diff", "ignore", "sql", "makefile", "dockerfile", "nginx"]);
export const hasNames = (lang: Lang): boolean => !NAMELESS.has(lang);

const BEFORE = String.raw`(?:(?:export|default|public|private|protected|internal|static|final|abstract|async|pub(?:\([^)]*\))?|unsafe|extern|override|open|sealed|data|inline|suspend|virtual|partial|local|declare|fileprivate|mutating|case|implicit|const)\s+)*`;
const NAMED = new RegExp(`^${BEFORE}(function(?:\\s*\\*)?|class|interface|struct|enum|union|trait|impl|def|defp|defmodule|defmacro|defimpl|defprotocol|fn|func|fun|module|namespace|mod|object|protocol|extension|actor|record|sub|message|service|resource|type)(?![\\w$])\\s*(.*)$`);
const HELD = new RegExp(`^${BEFORE}(?:const|let|var|val)?\\s*([\\p{L}_$][\\w$]*)\\s*(?::[^=]+)?=\\s*(.*)$`, "u");
const CALLED = /(?:^|[\s*&:.])([\p{L}_$~#][\p{L}\p{N}_$]*[?!]?)\s*(?:<[^()]*>)?\s*\(/u;
const CONTROL = /^(?:if|else|elif|elsif|for|foreach|while|until|switch|match|case|catch|with|return|new|await|do|try|when|using|lock|synchronized|unless|loop|select|defer|go|assert|throw|yield|require)$/;
const NOT_CODE = /^(?:\/\/|\/\*|\*(?!\w)|#(?!\[)|--|"""|'''|(?:case\b.*|default|public|private|protected)\s*:\s*$|@)/;
const short = (s: string): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > 48 ? `${t.slice(0, 47)}…` : t; };

/**
 * What the function, class or block that starts on this line is called, or null when it is none of those. `tail`: the line its
 * block begins at, when its own goes on over several (`) {`, or a bracket on a line of its own).
 */
export function nameOf(text: string, tail = text): string | null {
  const s = text.trim(), named = NAMED.exec(s);
  // `struct a *b(int c) {`: in C the kind is part of what the function gives back.
  if (named && !/^(?:struct|enum|union)\b[^(]*\w\s*[*&\s]\s*\w+\s*\(/.test(`${named[1]} ${named[2]}`)) {
    const [, word = "", rest = ""] = named;
    if (word === "impl") return short(`impl ${rest.replace(/\s*(?:\bwhere\b.*|\{.*)?$/, "")}`);
    // `func (s *Stall) Name(`: Go says whose it is first.
    const owned = word === "func" ? /^\(\s*\w*\s*\*?\s*(\w+)[^)]*\)\s*(\w+)/.exec(rest) : null;
    if (owned) return `${owned[1]}.${owned[2]}`;
    const quoted = word === "resource" || word === "module" ? [...rest.matchAll(/"([^"]*)"/g)].map((m) => m[1]).join(".") : "";
    if (quoted) return short(quoted);
    const name = /^(?:<[^>]*>\s*)?([\p{L}_$][\p{L}\p{N}_$.:]*[?!]?)/u.exec(rest)?.[1]?.replace(/:+$/, "");
    if (name && !/^(?:=|\()/.test(name)) return short(name);
    if (word === "type" || word === "object" || word === "module" || word === "data") return null;
  }
  const held = HELD.exec(s);
  if (held) return /=>\s*[{(]?\s*$|^(?:async\s+)?(?:function\b|\(\s*$)|\bfun\b.*\{\s*$/.test(held[2] ?? "") ? held[1] ?? null : null;
  // `name(…) {`, with whatever a language puts around it; not a call that is handed a function.
  if (!/\{\s*(?:\/\/.*)?$/.test(tail) || /=>|\bfunction\b|\|[^|]*\|\s*\{/.test(s) || /^(?:return|await|new|throw)\b/.test(s)) return null;
  const called = CALLED.exec(s)?.[1];
  return called && !CONTROL.test(called) && !CONTROL.test(/^\w*/.exec(s)?.[0] ?? "") ? short(called) : null;
}

export interface Around { line: number; name: string }

/**
 * The named blocks around line `n`, which is `cols` columns in, the outermost first. `less`: the nearest line above another
 * one that has something on it and is less than so many columns in.
 */
export function around(less: (n: number, cols: number) => { n: number; text: string } | null, n: number, cols: number, tabSize: number): Around[] {
  const out: Around[] = [];
  let limit = cols, tail: string | null = null;
  while (limit > 0) {
    const up = less(n, limit);
    if (!up) break;
    n = up.n;
    const lead = leadOf(up.text, tabSize), code = up.text.slice(lead.chars);
    if (NOT_CODE.test(code)) continue;
    // `) {` and a `{` alone go with the line above them that is as far in.
    if (/^[)\]}{]/.test(code)) { tail ??= code; limit = lead.cols + 1; continue; }
    const name = nameOf(code, tail ?? code);
    if (name) out.unshift({ line: n, name });
    tail = null; limit = lead.cols;
  }
  return out;
}

/** The names shown side by side: all of them, or the outermost and the two nearest. */
export const fewer = (all: readonly Around[]): (Around | null)[] => (all.length <= 4 ? [...all] : [all[0] ?? null, null, ...all.slice(-2)]);

// ---------------------------------------------------------------- white space

export interface Stray { from: number; to: number; kind: "end" | "mixed" }

/** White space nobody sees and somebody will trip over: at the end of a line, and of the other kind than the file's at its start. */
export function strays(text: string, indent: Indent): Stray[] {
  const out: Stray[] = [], { chars } = leadOf(text, indent.size);
  const end = text.length - (/[ \t]+$/.exec(text)?.[0].length ?? 0);
  if (end < text.length) out.push({ from: end, to: text.length, kind: "end" });
  if (chars === text.length) return out;
  const lead = text.slice(0, chars);
  // Spaces after the tabs are how things are lined up; a whole step of them, or a tab after a space, is not.
  const wrong = indent.tabs ? / +(?=\t)|^ +$/.exec(lead) : /\t+/.exec(lead);
  if (wrong && !(indent.tabs && wrong[0].length < indent.size && !lead.includes("\t"))) out.unshift({ from: wrong.index, to: wrong.index + wrong[0].length, kind: "mixed" });
  return out;
}
