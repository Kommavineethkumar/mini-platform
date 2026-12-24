// Tokenizer for MoldScript, the JavaScript subset Moldable runs. The platform forbids string evaluation (no `eval`, no
// `unsafe-eval` in the CSP), so scripts are lexed, parsed and interpreted here instead of being handed to the engine.
/** `p` and `e` are the start and end offsets of the token in the source. */
export type Tok =
  | { t: "num"; v: number; p: number; e: number; nl: boolean }
  | { t: "str"; v: string; p: number; e: number; nl: boolean }
  | { t: "tpl"; quasis: string[]; exprs: { src: string; p: number }[]; p: number; e: number; nl: boolean }
  | { t: "re"; v: string; flags: string; p: number; e: number; nl: boolean }
  | { t: "id" | "p"; v: string; p: number; e: number; nl: boolean }
  | { t: "eof"; p: number; e: number; nl: boolean };

type Unended = Tok extends infer T ? (T extends Tok ? Omit<T, "e"> : never) : never;

export class SyntaxErr extends Error {
  constructor(message: string, readonly p: number) { super(message); this.name = "SyntaxError"; }
}

const PUNCT = [
  ">>>=", "...", "===", "!==", "**=", "<<=", ">>=", ">>>", "&&=", "||=", "??=",
  "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "**", "<<", ">>",
  "{", "}", "(", ")", "[", "]", ";", ",", "<", ">", "+", "-", "*", "/", "%", "&", "|", "^", "!", "~", "?", ":", "=", ".",
];
// After these a `/` divides; after anything else (including keywords such as `return`) it starts a regular expression.
const VALUE_END = new Set([")", "]", "}"]);
const KEYWORD_BEFORE_REGEX = new Set(["return", "typeof", "case", "do", "else", "in", "of", "void", "delete", "throw", "new", "instanceof", "await"]);

const isIdStart = (c: string) => /[A-Za-z_$]/.test(c);
const isIdPart = (c: string) => /[A-Za-z0-9_$]/.test(c);
const isDigit = (c: string) => c >= "0" && c <= "9";

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "\0" };

/** Reads one escape (the backslash is at `i`). Returns the text and the index after it. */
function readEscape(src: string, i: number): [string, number] {
  const c = src[i + 1] ?? "";
  if (c === "x") return [String.fromCharCode(parseInt(src.slice(i + 2, i + 4), 16)), i + 4];
  if (c === "u") {
    if (src[i + 2] === "{") { const e = src.indexOf("}", i); return [String.fromCodePoint(parseInt(src.slice(i + 3, e), 16)), e + 1]; }
    return [String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16)), i + 6];
  }
  if (c === "\n") return ["", i + 2];
  return [ESCAPES[c] ?? c, i + 2];
}

/** Index of the `}` closing the template expression that starts at `i`, skipping strings and nested templates. */
function closeBrace(src: string, i: number): number {
  let depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === "'" || c === '"') { for (i++; i < src.length && src[i] !== c; i += src[i] === "\\" ? 2 : 1); }
    else if (c === "`") i = skipTemplate(src, i);
    else if (c === "{") depth++;
    else if (c === "}" && depth-- === 0) return i;
  }
  throw new SyntaxErr("Unterminated template expression", i);
}

function skipTemplate(src: string, i: number): number {
  for (i++; i < src.length && src[i] !== "`"; i++) {
    if (src[i] === "\\") i++;
    else if (src[i] === "$" && src[i + 1] === "{") i = closeBrace(src, i + 2);
  }
  return i;
}

export function lex(src: string, base = 0): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let nl = false;
  // The end of a token is wherever `i` stands once its branch is done, so `push` is given the new index.
  const push = (tok: Unended, end: number) => { out.push({ ...tok, e: base + end } as Tok); nl = false; };
  while (i < src.length) {
    const c = src[i];
    if (c === "\n") { nl = true; i++; continue; }
    if (c === " " || c === "\t" || c === "\r" || c === " " || c === "﻿") { i++; continue; }
    if (c === "/" && src[i + 1] === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && src[i + 1] === "*") {
      const e = src.indexOf("*/", i + 2);
      if (e < 0) throw new SyntaxErr("Unterminated comment", base + i);
      if (src.slice(i, e).includes("\n")) nl = true;
      i = e + 2; continue;
    }
    const p = base + i;
    if (isDigit(c) || (c === "." && isDigit(src[i + 1] ?? ""))) {
      const m = /^(0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(\d[\d_]*)?\.?\d[\d_]*([eE][+-]?\d+)?|\d[\d_]*\.?)/.exec(src.slice(i))!;
      i += m[0].length;
      push({ t: "num", v: Number(m[0].replace(/_/g, "")), p, nl }, i); continue;
    }
    if (isIdStart(c)) {
      let j = i + 1;
      while (j < src.length && isIdPart(src[j])) j++;
      push({ t: "id", v: src.slice(i, j), p, nl }, j);
      i = j; continue;
    }
    if (c === '"' || c === "'") {
      let s = ""; let j = i + 1;
      for (; j < src.length && src[j] !== c; ) {
        if (src[j] === "\n") throw new SyntaxErr("Unterminated string", p);
        if (src[j] === "\\") { const [t, k] = readEscape(src, j); s += t; j = k; } else s += src[j++];
      }
      if (j >= src.length) throw new SyntaxErr("Unterminated string", p);
      push({ t: "str", v: s, p, nl }, j + 1);
      i = j + 1; continue;
    }
    if (c === "`") {
      const quasis: string[] = []; const exprs: { src: string; p: number }[] = [];
      let s = ""; let j = i + 1;
      for (;;) {
        if (j >= src.length) throw new SyntaxErr("Unterminated template", p);
        if (src[j] === "`") break;
        if (src[j] === "\\") { const [t, k] = readEscape(src, j); s += t; j = k; }
        else if (src[j] === "$" && src[j + 1] === "{") {
          const e = closeBrace(src, j + 2);
          quasis.push(s); s = "";
          exprs.push({ src: src.slice(j + 2, e), p: base + j + 2 });
          j = e + 1;
        } else s += src[j++];
      }
      quasis.push(s);
      push({ t: "tpl", quasis, exprs, p, nl }, j + 1);
      i = j + 1; continue;
    }
    if (c === "/") {
      const prev = out[out.length - 1];
      const divides = prev && (prev.t === "num" || prev.t === "str" || prev.t === "tpl" || prev.t === "re"
        || (prev.t === "id" && !KEYWORD_BEFORE_REGEX.has(prev.v)) || (prev.t === "p" && VALUE_END.has(prev.v)));
      if (!divides) {
        let j = i + 1; let inClass = false;
        for (; j < src.length; j++) {
          const d = src[j];
          if (d === "\n") throw new SyntaxErr("Unterminated regular expression", p);
          if (d === "\\") j++;
          else if (d === "[") inClass = true;
          else if (d === "]") inClass = false;
          else if (d === "/" && !inClass) break;
        }
        const body = src.slice(i + 1, j);
        let k = j + 1;
        while (k < src.length && isIdPart(src[k])) k++;
        push({ t: "re", v: body, flags: src.slice(j + 1, k), p, nl }, k);
        i = k; continue;
      }
    }
    const punct = PUNCT.find((q) => src.startsWith(q, i) && !(q === "?." && isDigit(src[i + 2] ?? "")));
    if (!punct) throw new SyntaxErr(`Unexpected character ${JSON.stringify(c)}`, p);
    i += punct.length;
    push({ t: "p", v: punct, p, nl }, i);
  }
  out.push({ t: "eof", p: base + src.length, e: base + src.length, nl });
  return out;
}
