// The text with the insides of its comments and strings blanked and every position kept, so a pattern over it only ever
// finds code. Quotes stay; what a template string computes (`${…}`, an f-string's `{…}`) is code and stays too.
import type { Family } from "./model";

const blank = (s: string): string => (s.includes("\n") ? s.replace(/[^\n]/g, " ") : " ".repeat(s.length));
/** A string literal with only its quotes left. */
const hollow = (s: string): string => {
  const open = /^[a-zA-Z]*#*("""|'''|["'`])/.exec(s)?.[0].length ?? 1, close = /("""|'''|["'`])#*$/.exec(s.slice(open))?.[0].length ?? 0;
  return s.slice(0, open) + blank(s.slice(open, s.length - close)) + (close ? s.slice(-close) : "");
};

// A "/" starts a pattern, not a division, after a sign that expects a value. An apostrophe right after a letter is one in the text of a page ("Don't").
const JS_TOKENS = String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:[^"\\\n]|\\[\s\S])*"?|(?<!\w)'(?:[^'\\\n]|\\[\s\S])*'?|` + "`"
  + String.raw`|(?<=(?:^|[(,=:[!&|?{;+*%~\n]|=>|\breturn|\bcase|\btypeof)[ \t]*)\/(?![*/ ])(?:[^\\/\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[a-z]*`;
const JS = new RegExp(JS_TOKENS, "g"), JS_IN_TEMPLATE = new RegExp(`${JS_TOKENS}|[{}]`, "g"), TEMPLATE = /\\[\s\S]|`|\$\{/g;

function maskJs(text: string): string {
  const out: string[] = [], open: number[] = []; // one entry per template we are inside of: how many braces its `${` holds open
  let done = 0, at = 0;
  const cut = (from: number, to: number, put: string) => { out.push(text.slice(done, from), put); done = to; };
  /** From inside a template's words to its end or its next `${`. */
  const words = (from: number): number => {
    TEMPLATE.lastIndex = from;
    for (let m = TEMPLATE.exec(text); m; m = TEMPLATE.exec(text)) {
      if (m[0][0] === "\\") continue;
      cut(from, m.index, blank(text.slice(from, m.index)));
      if (m[0] === "`") open.pop(); else open[open.length - 1] = 0;
      return m.index + m[0].length;
    }
    cut(from, text.length, blank(text.slice(from)));
    return text.length;
  };
  while (at < text.length) {
    const re = open.length ? JS_IN_TEMPLATE : JS;
    re.lastIndex = at;
    const m = re.exec(text);
    if (!m) break;
    const s = m[0], end = m.index + s.length;
    if (s === "`") { open.push(0); at = words(end); }
    else if (s === "{") { open[open.length - 1] = (open.at(-1) ?? 0) + 1; at = end; }
    else if (s === "}") { const n = open.at(-1) ?? 0; if (n) { open[open.length - 1] = n - 1; at = end; } else at = words(end); }
    else { cut(m.index, end, s[0] === '"' || s[0] === "'" ? hollow(s) : blank(s)); at = end || at + 1; }
  }
  out.push(text.slice(done));
  return out.join("");
}

const QUOTED = String.raw`"(?:[^"\\\n]|\\[\s\S])*"?`, LINE = String.raw`\/\/[^\n]*`, BLOCK = String.raw`\/\*[\s\S]*?(?:\*\/|$)`;
const RULES: Partial<Record<Family, RegExp>> = {
  py: /#[^\n]*|(?<!\w)[rRbBuUfF]{0,2}(?:"""(?:[^\\]|\\[\s\S])*?(?:"""|$)|'''(?:[^\\]|\\[\s\S])*?(?:'''|$)|"(?:[^"\\\n]|\\[\s\S])*"?|'(?:[^'\\\n]|\\[\s\S])*'?)/g,
  // 'a is a lifetime and 'a' a letter.
  rust: new RegExp(`${LINE}|${BLOCK}|(?<!\\w)b?r(#*)"[\\s\\S]*?(?:"\\1|$)|(?<!\\w)b?"(?:[^"\\\\]|\\\\[\\s\\S])*"?|'(?:\\\\[^\\n][^'\\n]{0,8}|[^\\\\'\\n])'`, "g"),
  go: new RegExp(`${LINE}|${BLOCK}|\`[^\`]*\`?|${QUOTED}|'(?:[^'\\\\\\n]|\\\\.)+'`, "g"),
  java: new RegExp(`${LINE}|${BLOCK}|"""[\\s\\S]*?(?:"""|$)|${QUOTED}|'(?:[^'\\\\\\n]|\\\\.)+'`, "g"),
  c: new RegExp(`${LINE}|${BLOCK}|(?<!\\w)(?:u8|[uUL])?R"([^(\\s]*)\\([\\s\\S]*?(?:\\)\\1"|$)|${QUOTED}|(?<!\\w)'(?:[^'\\\\\\n]|\\\\.)+'`, "g"),
  css: new RegExp(`${BLOCK}|${QUOTED}|'(?:[^'\\\\\\n]|\\\\[\\s\\S])*'?`, "g"),
};
/** Sass and Less also have `//`; in plain CSS that is only ever part of an address. */
const SCSS = new RegExp(`(?<![:\\w])${LINE}|${BLOCK}|${QUOTED}|'(?:[^'\\\\\\n]|\\\\[\\s\\S])*'?`, "g");

export function mask(text: string, family: Family, name = ""): string {
  if (family === "js") return maskJs(text);
  const rule = family === "css" && /\.(scss|less)$/i.test(name) ? SCSS : RULES[family];
  if (!rule) return text;
  return text.replace(rule, (s) => {
    if (s[0] === "/" || s[0] === "#") return blank(s);
    if (family === "py" && /^[rRbB]?[fF]/.test(s)) {
      // What an f-string computes is code.
      let h = hollow(s);
      for (const m of s.matchAll(/(?<!\{)\{([^{}]*)\}/g)) h = h.slice(0, m.index) + m[0] + h.slice(m.index + m[0].length);
      return h;
    }
    return hollow(s);
  });
}
