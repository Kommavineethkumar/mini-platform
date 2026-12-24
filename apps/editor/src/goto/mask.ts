// The text of a program with the insides of its comments and texts in quotes blanked, every position kept, so that a name found
// in it is code. One pass over the characters: the languages differ only in their marks. No imports.
import type { Family } from "./kinds";

interface Marks { line?: string[]; block?: [string, string]; quotes: string; /** Quotes that may run over lines. */ long?: string; triple?: boolean; regex?: boolean; template?: boolean }
const MARKS: Record<Family, Marks | null> = {
  js: { line: ["//"], block: ["/*", "*/"], quotes: "\"'", regex: true, template: true },
  py: { line: ["#"], quotes: "\"'", triple: true }, rust: { line: ["//"], block: ["/*", "*/"], quotes: '"', long: '"' },
  go: { line: ["//"], block: ["/*", "*/"], quotes: "\"'`", long: "`" }, jvm: { line: ["//"], block: ["/*", "*/"], quotes: "\"'", triple: true },
  c: { line: ["//"], block: ["/*", "*/"], quotes: "\"'" }, rb: { line: ["#"], quotes: "\"'" }, php: { line: ["//", "#"], block: ["/*", "*/"], quotes: "\"'", long: "\"'" },
  swift: { line: ["//"], block: ["/*", "*/"], quotes: '"', triple: true }, css: { block: ["/*", "*/"], quotes: "\"'" }, md: null, html: null,
};
/** A "/" after one of these starts a pattern, not a division. */
const BEFORE_REGEX = /(?:^|=>|[(,=:[!&|?{;+*%~^-]|\b(?:return|typeof|case|in|of|do|else|void|delete))\s*$/;

export function mask(text: string, family: Family): string {
  const m = MARKS[family];
  if (!m) return text;
  const out: string[] = [], n = text.length;
  let kept = 0;
  /** Blank [from, to). */
  const blank = (from: number, to: number) => { if (to <= from) return; out.push(text.slice(kept, from), text.slice(from, to).replace(/[^\n]/g, " ")); kept = to; };
  const until = (mark: string, from: number): number => { const at = text.indexOf(mark, from); return at < 0 ? n : at; };
  /** The end of a quoted text that opened at `at`: where its closing quote is. */
  const quoteEnd = (at: number, quote: string, long: boolean): number => {
    for (let i = at + 1; i < n; i++) { const c = text[i]; if (c === "\\" && !(family === "go" && quote === "`")) i++; else if (c === quote || (c === "\n" && !long)) return i; }
    return n;
  };
  /** Braces open inside each `${` of a template being read. */
  const templates: number[] = [];
  /** Reads a template's own words from `i`; stops after "`" or "${". */
  const words = (i: number): number => {
    const from = i;
    for (; i < n; i++) {
      if (text[i] === "\\") { i++; continue; }
      if (text[i] === "`") { blank(from, i); return i + 1; }
      if (text[i] === "$" && text[i + 1] === "{") { blank(from, i + 2); templates.push(0); return i + 2; }
    }
    blank(from, n);
    return n;
  };
  for (let i = 0; i < n;) {
    const c = text[i] ?? "";
    if (/[\w\s]/.test(c) && !(family === "rust" && c === "r")) { i++; continue; }
    if (m.line?.some((l) => text.startsWith(l, i))) { const end = until("\n", i); blank(i, end); i = end; continue; }
    if (m.block && text.startsWith(m.block[0], i)) { const end = Math.min(n, until(m.block[1], i + 2) + 2); blank(i, end); i = end; continue; }
    if (m.triple && (text.startsWith('"""', i) || text.startsWith("'''", i))) { const end = until(text.slice(i, i + 3), i + 3); blank(i + 3, end); i = Math.min(n, end + 3); continue; }
    if (family === "rust") {
      const raw = c === "r" && !/\w/.test(text[i - 1] ?? "") ? /^r(#*)"/.exec(text.slice(i, i + 12)) : null;
      if (raw) { const from = i + raw[0].length, end = until(`"${raw[1]}`, from); blank(from, end); i = Math.min(n, end + 1 + (raw[1]?.length ?? 0)); continue; }
      // 'a' is a letter, 'a alone a lifetime.
      const letter = c === "'" ? /^'(?:\\[^\n]{1,8}?|[^\\'\n])'/u.exec(text.slice(i, i + 14)) : null;
      if (letter) { blank(i + 1, i + letter[0].length - 1); i += letter[0].length; continue; }
      if (c === "r") { i++; continue; }
    }
    // The words on a page between tags ("Don't show") hold a lone quote: right after a letter it opens nothing.
    if (family === "js" && c !== "`" && m.quotes.includes(c) && /[\p{L}\p{N}]/u.test(text[i - 1] ?? "") && !/\b(?:return|case|in|of|typeof|from|import|as|default|else)$/.test(text.slice(Math.max(0, i - 8), i))) { i++; continue; }
    if (m.quotes.includes(c)) { const end = quoteEnd(i, c, !!m.long?.includes(c)); blank(i + 1, end); i = end + 1; continue; }
    if (m.template) {
      const top = templates.length - 1;
      if (c === "`") { i = words(i + 1); continue; }
      if (top >= 0 && c === "{") templates[top] = (templates[top] ?? 0) + 1;
      else if (top >= 0 && c === "}") {
        if ((templates[top] ?? 0) > 0) templates[top] = (templates[top] ?? 0) - 1;
        else { templates.pop(); blank(i, i + 1); i = words(i + 1); continue; }
      }
    }
    if (m.regex && c === "/" && text[i + 1] !== ">" && BEFORE_REGEX.test(text.slice(Math.max(0, i - 12), i))) {
      let end = i + 1, set = false;
      for (; end < n; end++) { const r = text[end]; if (r === "\\") end++; else if (r === "\n" || (r === "/" && !set)) break; else if (r === "[") set = true; else if (r === "]") set = false; }
      if (text[end] === "/") { blank(i + 1, end); i = end + 1; continue; }
    }
    i++;
  }
  out.push(text.slice(kept));
  return out.join("");
}
