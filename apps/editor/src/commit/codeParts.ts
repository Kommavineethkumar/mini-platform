// Which letters of a text are code, which stand in a string and which in a comment, so that a word is only taken for code where it
// is code. A light reader by family of languages, not a parser: a string that is not closed ends with its line. Pure.
import type { Lang } from "../langs/names";

export const CODE = 0, STRING = 1, COMMENT = 2;
export type Part = typeof CODE | typeof STRING | typeof COMMENT;

interface Family {
  /** What starts a comment to the end of the line. */
  line?: readonly string[];
  /** What a comment stands between. */
  block?: readonly [open: string, close: string];
  /** `#` starts one only at the start of a word (`$#`, `a#b`). */
  loose?: true;
  /** Quotes of strings that end with their line. */
  quotes: string;
  /** A string that runs over lines: its quote. */
  long?: string;
  triple?: true;
  js?: true;
  rust?: true;
}
const C: Family = { line: ["//"], block: ["/*", "*/"], quotes: `"'`, triple: true };
const JS: Family = { line: ["//"], block: ["/*", "*/"], quotes: `"'`, js: true };
const HASH: Family = { line: ["#"], loose: true, quotes: `"'` };
const MARKUP: Family = { block: ["<!--", "-->"], quotes: "" };
const DASHES: Family = { line: ["--"], block: ["/*", "*/"], quotes: `"'` };
const FAMILIES: Partial<Record<Exclude<Lang, null>, Family>> = {
  javascript: JS, jsx: JS, typescript: JS, tsx: JS, vue: JS, svelte: JS,
  python: { line: ["#"], quotes: `"'`, triple: true }, ruby: HASH, shell: HASH, yaml: HASH, toml: HASH, dockerfile: HASH, makefile: HASH, cmake: HASH, r: HASH, nginx: HASH, ignore: HASH, powershell: HASH,
  elixir: { ...HASH, triple: true }, ini: { ...HASH, line: ["#", ";"] }, graphql: { ...HASH, triple: true },
  rust: { line: ["//"], block: ["/*", "*/"], quotes: "", long: '"', rust: true }, go: { line: ["//"], block: ["/*", "*/"], quotes: `"'`, long: "`" },
  java: C, kotlin: C, swift: C, c: C, cpp: C, csharp: C, dart: C, scala: C, groovy: C, protobuf: C, php: { ...C, line: ["//", "#"] }, hcl: { ...C, line: ["//", "#"] },
  css: { block: ["/*", "*/"], quotes: `"'` }, scss: C, sass: C, less: C, jsonc: C,
  html: MARKUP, xml: MARKUP, sql: DASHES, lua: { line: ["--"], quotes: `"'` }, haskell: { line: ["--"], quotes: '"' },
};
/** Whether comments can be told in this language. */
export const hasComments = (lang: Lang): boolean => !!lang && !!FAMILIES[lang];

/** After these a slash starts a pattern, not a division. */
const BEFORE_PATTERN = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|in|of|do|else|void|delete|await|yield))$/;

/** For every letter of `text`, what it is part of. */
export function partsOf(text: string, lang: Lang): Uint8Array {
  const out = new Uint8Array(text.length), f = lang ? FAMILIES[lang] : undefined;
  if (!f) return out;
  const n = text.length, quotes = f.quotes;
  const eol = (i: number) => { const e = text.indexOf("\n", i); return e < 0 ? n : e; };
  /** Colours from `i` up to `to`, and goes on there. */
  const fill = (i: number, to: number, part: Part) => { out.fill(part, i, to); return to; };
  const closed = (from: number, close: string) => { const e = text.indexOf(close, from); return e < 0 ? n : e + close.length; };
  /** The end of a string that began at `i`. */
  const stringEnd = (i: number, q: string, long: boolean) => {
    for (let k = i + 1; k < n; k++) { const c = text[k]; if (c === "\\") k++; else if (c === q) return k + 1; else if (c === "\n" && !long) return k; }
    return n;
  };
  // In a template (`…${ here }…`) code goes on inside the braces: how deep each one is.
  const holes: number[] = [];
  const template = (i: number): number => {
    let k = i;
    for (; k < n; k++) { const c = text[k]; if (c === "\\") k++; else if (c === "`") return fill(i, k + 1, STRING); else if (c === "$" && text[k + 1] === "{") { holes.push(0); return fill(i, k + 2, STRING); } }
    return fill(i, n, STRING);
  };
  let i = 0;
  while (i < n) {
    const c = text[i] as string;
    if (c === " " || c === "\n" || c === "\t") { i++; continue; }
    if (f.block && text.startsWith(f.block[0], i)) {
      if (!f.rust) { i = fill(i, closed(i + f.block[0].length, f.block[1]), COMMENT); continue; }
      let deep = 1, k = i + 2;
      while (k < n && deep) { if (text.startsWith("/*", k)) { deep++; k += 2; } else if (text.startsWith("*/", k)) { deep--; k += 2; } else k++; }
      i = fill(i, k, COMMENT); continue;
    }
    if (f.line?.some((l) => text.startsWith(l, i)) && (!f.loose || i === 0 || /\s/.test(text[i - 1] ?? ""))) { i = fill(i, eol(i), COMMENT); continue; }
    if (f.triple && (c === '"' || c === "'") && text[i + 1] === c && text[i + 2] === c) { i = fill(i, closed(i + 3, c + c + c), STRING); continue; }
    if (quotes.includes(c)) { i = fill(i, stringEnd(i, c, false), STRING); continue; }
    if (f.long === c) {
      // r#"…"# ends only with as many signs as it began with. In Go a raw string knows no backslash.
      let signs = 0;
      if (f.rust) while (text[i - 1 - signs] === "#") signs++;
      const raw = f.rust ? text[i - 1 - signs] === "r" : true;
      i = fill(i, raw ? closed(i + 1, c + "#".repeat(signs)) : stringEnd(i, c, true), STRING); continue;
    }
    if (f.rust && c === "'") { const m = /^'(?:\\[^\n]{1,8}?|[^\\'\n]{1,2})'/.exec(text.slice(i, i + 12)); i = m ? fill(i, i + m[0].length, STRING) : i + 1; continue; }
    if (f.js) {
      if (c === "`") { out[i] = STRING; i = template(i + 1); continue; }
      if (c === "/" && BEFORE_PATTERN.test(text.slice(Math.max(0, text.lastIndexOf("\n", i - 1) + 1, i - 40), i).trimEnd())) {
        let set = false, k = i + 1;
        const end = eol(i);
        for (; k < end; k++) { const x = text[k]; if (x === "\\") k++; else if (x === "[") set = true; else if (x === "]") set = false; else if (x === "/" && !set) break; }
        if (k < end) { i = fill(i, k + 1, STRING); continue; }
      }
      const last = holes.length - 1;
      if (last >= 0 && c === "{") holes[last] = (holes[last] ?? 0) + 1;
      else if (last >= 0 && c === "}") { if (holes[last]) holes[last] = (holes[last] ?? 1) - 1; else { holes.pop(); out[i] = STRING; i = template(i + 1); continue; } }
    }
    i++;
  }
  return out;
}

/** One line of the text with only the letters of `part`; the others are spaces, so places stay. */
export function onlyPart(text: string, parts: Uint8Array, from: number, to: number, part: Part): string {
  let out = "";
  for (let i = from; i < to; i++) out += parts[i] === part ? text[i] : " ";
  return out;
}
