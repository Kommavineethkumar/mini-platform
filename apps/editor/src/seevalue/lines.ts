// The one line of code that "See a value when it runs" (Labs, `labsSeeValue`) adds: how it is written in each language, and how it is
// known again, so that exactly the lines Mini added can be taken out. A line is known by what it prints, `mini:` and four letters, as
// the first thing in the language's own way of printing; one that the person wrote more code on is not Mini's any more. Pure.
import { CODE, partsOf } from "../commit/codeParts";
import type { Lang } from "../langs/names";

export type Family = "js" | "py" | "go" | "rust" | "ruby" | "php" | "shell";
const FAMILY: Partial<Record<Exclude<Lang, null>, Family>> = { javascript: "js", jsx: "js", typescript: "js", tsx: "js", python: "py", go: "go", rust: "rust", ruby: "ruby", php: "php", shell: "shell" };
export const familyOf = (lang: Lang): Family | null => (lang && FAMILY[lang]) || null;

const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
/** Four letters nobody has in `taken`. */
export function newId(taken: (id: string) => boolean, random: () => number = Math.random): string {
  for (;;) { const id = Array.from({ length: 4 }, () => LETTERS[Math.floor(random() * LETTERS.length)]).join(""); if (!taken(id)) return id; }
}

/** The value's name as it is printed: short, on one line, and nothing in it that the language would read as more than words. */
export function labelOf(expr: string): string {
  const one = expr.replace(/\s+/g, " ").trim().replace(/"/g, "'").replace(/ = /g, "=").replace(/\p{Cc}/gu, "");
  return one.length > 40 ? `${one.slice(0, 39)}…` : one;
}

export interface Words { /** Go: what the file prints with. */ go?: "fmt" | "log"; /** JavaScript: the file ends its statements with one. */ semi?: boolean }
const plainName = (s: string): boolean => /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(s);
/** The line, without its indentation. */
export function lineFor(family: Family, id: string, expr: string, w: Words = {}): string {
  const label = labelOf(expr), bare = label.replace(/[\\%{}#']/g, "");
  switch (family) {
    // An object with the value in it: Node and browsers print it with its quotes, also a circular one, and never fail on one.
    case "js": return `console.log("mini:${id}", { ${plainName(expr) && expr !== "this" ? expr : `${JSON.stringify(label)}: ${expr}`} })${w.semi === false ? "" : ";"}`;
    case "py": return `print("mini:${id} ${label.replace(/\\/g, "")} =", repr(${expr}))`;
    case "go": return `${w.go ?? "fmt"}.Printf("mini:${id} ${bare} = %+v\\n", ${expr})`;
    case "rust": return `eprintln!("mini:${id} ${bare} = {:?}", ${expr});`;
    // What these print goes where errors go: a script's own output is often read by another program, and in a shell by the script.
    case "ruby": return `warn("mini:${id} ${bare} = " + ${/^[\w@.]+$/.test(expr) ? expr : `(${expr})`}.inspect)`;
    // 832: slashes and letters as they are, and what can't be written is left out in place of all of it.
    case "php": return `error_log('mini:${id} ${label.replace(/[\\']/g, "")} = ' . json_encode(${expr}, 832));`;
    case "shell": return `printf 'mini:${id} ${bare} = %s\\n' "${expr}" >&2`;
  }
}

/** How each begins. A program that tidies code may have changed the quotes, or put it on several lines. */
const ID = "mini:([a-z0-9]{4})";
const BEGINS: Record<Family, RegExp> = {
  js: new RegExp(String.raw`^[ \t]*console\.log(\()\s*["']${ID}["'],\s*\{`, "gm"),
  py: new RegExp(String.raw`^[ \t]*print(\()\s*["']${ID} [^\n]*=["'],\s*repr\(`, "gm"),
  go: new RegExp(String.raw`^[ \t]*(?:fmt|log)\.Printf(\()\s*"${ID} [^\n]*= %\+v\\n",`, "gm"),
  rust: new RegExp(String.raw`^[ \t]*eprintln!(\()\s*"${ID} [^\n]*= \{:\?\}",`, "gm"),
  ruby: new RegExp(String.raw`^[ \t]*warn(\()\s*["']${ID} [^\n]*= ["'] \+`, "gm"),
  php: new RegExp(String.raw`^[ \t]*error_log(\()\s*'${ID} [^\n]*= '\s*\.\s*json_encode\(`, "gm"),
  shell: new RegExp(String.raw`^[ \t]*printf '${ID} [^'\n]*= %s\\n' "(?:[^"\\\n]|\\.)*" >&2[ \t]*$`, "gm"),
};
/** A quick no, for a whole project. */
export const ANY_LINE = /\bmini:[a-z0-9]{4}\b/;

export interface AddedLine {
  id: string;
  /** Where it stands: whole lines, from the first one's start to the last one's end (without its line break). */
  from: number; to: number;
  /** 1-based. */
  line: number;
  /** What it shows, for a list. */
  name: string;
  /** Taking it out would leave the code around it broken or doing something else (the only line of a block). */
  needed?: true;
}

/** The lines Mini added to this text, in their order. */
export function addedIn(text: string, lang: Lang): AddedLine[] {
  const family = familyOf(lang);
  if (!family || !ANY_LINE.test(text)) return [];
  const out: AddedLine[] = [], begins = BEGINS[family], parts = partsOf(text, lang);
  let line = 1, counted = 0;
  begins.lastIndex = 0;
  for (let m = begins.exec(text); m; m = begins.exec(text)) {
    const from = m.index, word = from + (/^[ \t]*/.exec(m[0])?.[0].length ?? 0);
    if (parts[word] !== CODE) continue; // written about, in a string or a comment
    let to = from + m[0].length, name = "", id = m[2] ?? "";
    if (family === "shell") { id = m[1] ?? ""; name = / "((?:[^"\\\n]|\\.)*)" >&2[ \t]*$/.exec(m[0])?.[1] ?? ""; }
    else {
      const open = text.indexOf("(", word), close = closing(text, parts, open);
      if (close < 0) continue;
      const end = /^[ \t]*;?[ \t]*(?=\r?\n|$)/.exec(text.slice(close + 1, close + 200));
      if (!end) continue; // more was written on it
      name = inner(family, text.slice(open + 1, close));
      to = close + 1 + end[0].length;
    }
    for (; counted < from; counted++) if (text.charCodeAt(counted) === 10) line++;
    out.push({ id, from, to, line, name: name.replace(/\s+/g, " ").trim().slice(0, 80), ...(needed(text, from, to, family) ? { needed: true as const } : {}) });
    begins.lastIndex = Math.max(to, begins.lastIndex);
  }
  return out;
}
function closing(text: string, parts: Uint8Array, open: number): number {
  let deep = 0;
  for (let i = open; i < text.length && i < open + 4_000; i++) if (parts[i] === CODE) { const c = text[i]; if (c === "(") deep++; else if (c === ")" && --deep === 0) return i; }
  return -1;
}
/** The value in the brackets of the call. */
function inner(family: Family, s: string): string {
  const after = (re: RegExp) => s.replace(re, "");
  switch (family) {
    case "js": { const v = after(/^\s*["'][^"']*["'],\s*\{\s*/).replace(/,?\s*\},?\s*$/, ""); return v.replace(/^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'):\s*/, ""); }
    case "py": return after(/^\s*["'][^\n]*?=["'],\s*repr\(/).replace(/\),?\s*$/, "");
    case "php": return after(/^\s*'[^\n]*?= '\s*\.\s*json_encode\(/).replace(/,\s*832\s*\)?,?\s*$/, "");
    case "ruby": return after(/^\s*["'][^\n]*?= ["'] \+\s*/).replace(/\.inspect\s*$/, "").replace(/^\(([\s\S]*)\)$/, "$1");
    default: return after(/^\s*"(?:[^"\\]|\\.)*",\s*/).replace(/,\s*$/, "");
  }
}
/** The only line of a block that needs one, or of a condition without braces. */
function needed(text: string, from: number, to: number, family: Family): boolean {
  const before = text.slice(Math.max(0, from - 2_000), from).trimEnd().split("\n").at(-1) ?? "";
  if (family === "js") return /^\s*(?:\}\s*)?(?:if|for|while|else)\b.*[^{;}\s]$/.test(before) && /\)$|\belse$/.test(before.trimEnd());
  if (family === "shell") {
    const next = /\S[^\n]*/.exec(text.slice(to, to + 2_000))?.[0] ?? "";
    return /(?:\bthen|\bdo|\belse|\{)$/.test(before) && /^(?:fi|done|else|elif|\})\b|^\}/.test(next);
  }
  if (family !== "py" || !/:\s*(?:#.*)?$/.test(before)) return false;
  const indent = (s: string) => /^[ \t]*/.exec(s)?.[0].length ?? 0, next = text.slice(to).split("\n").find((l, i) => i > 0 && l.trim());
  return next === undefined || indent(next) < indent(text.slice(from, to));
}

/** What to delete so that a line is gone as if it had never been there: with its line break, or the one before it at the very end. */
export function cutOf(text: string, a: Pick<AddedLine, "from" | "to">): { from: number; to: number } {
  const rest = /^\r?\n/.exec(text.slice(a.to, a.to + 2))?.[0].length ?? 0;
  if (rest || !a.from) return { from: a.from, to: a.to + rest };
  return { from: a.from - (/\r?\n$/.exec(text.slice(Math.max(0, a.from - 2), a.from))?.[0].length ?? 0), to: a.to };
}
/** The text without them. */
export function without(text: string, list: readonly AddedLine[]): string {
  let out = "", at = 0;
  for (const a of list) { const c = cutOf(text, a); out += text.slice(at, c.from); at = c.to; }
  return out + text.slice(at);
}
