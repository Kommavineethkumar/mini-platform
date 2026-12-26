// The local names of a file in a language CodeMirror has no tree for here (Python, Rust, Go, Java, C): the parameter, the
// variable or the loop's name that a use inside a function means. Read from the masked text, so only code is looked at.
import type { Family } from "./model";
import { pastBracket } from "./scan";

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Words that come before a name without making it one. */
const NOT_TYPES = /(?:^|[^\w])(?:return|new|throw|else|case|goto|in|is|as|delete|typedef|import|package|using|instanceof|yield|await|not|and|or|del|assert|raise)\s+[*&]*$/;

/** Where the bracket around `at` opens, or -1: `(` for a parameter, `{` for what is in a block. */
function opensAt(s: string, at: number): number {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const c = s.charCodeAt(i);
    if (c === 41 || c === 93 || c === 125) depth++;
    else if (c === 40 || c === 91 || c === 123) { if (!depth) return i; depth--; }
  }
  return -1;
}
/** Where what is defined at `at` stops being known: the end of its block, or for a parameter the end of its function's. */
function knownTo(s: string, at: number): number {
  const open = opensAt(s, at);
  if (open < 0) return s.length;
  const past = pastBracket(s, open);
  if (s[open] === "{") return past;
  for (let i = past; i < s.length; i++) {
    const c = s[i];
    if (c === "{") return pastBracket(s, i);
    if (c === "(" || c === "[") { i = pastBracket(s, i) - 1; continue; }
    if (c === ";" || c === "}" || c === ")") break;
  }
  // Not a function's: known where the bracket around it is.
  return knownTo(s, open);
}

function patterns(family: Family, n: string): RegExp[] {
  const b = "(?<![\\w$.])", e = "(?![\\w$])";
  switch (family) {
    case "rust": return [
      new RegExp(String.raw`\b(?:let|for)\b[^=;{}]*?${b}${n}${e}(?=[^=;{}]*?(?:=(?!=)|;|\bin\b))`, "g"), // `let (a, n) = `, `for n in`, `if let Some(n) =`
      new RegExp(String.raw`(?<=[(|,]\s*(?:mut\s+)?)${n}\s*:(?!:)`, "g"),
      new RegExp(String.raw`(?<=\|[^|;{}\n]*)${b}${n}${e}(?=[^|;{}\n]*\|)`, "g"),
      new RegExp(String.raw`(?<=[({,|]\s*(?:ref\s+|mut\s+)*)${b}${n}${e}(?=[^;{}=]*[)}]\s*(?:if\b[^=]*)?=>)`, "g"),
      new RegExp(String.raw`(?<=\bfn\s+\w+\s*<[^>(]*)${b}${n}${e}(?=\s*[:,>])`, "g"),
    ];
    case "go": return [
      new RegExp(String.raw`${b}${n}${e}(?=[ \t]*(?:,[ \t]*\w+[ \t]*)*:=)`, "g"), new RegExp(String.raw`\bvar[ \t]+(?:\w+[ \t]*,[ \t]*)*${n}${e}`, "g"),
      new RegExp(String.raw`(?<=\bfunc\b[^{}\n]*[(,][ \t\n]*)${n}${e}(?=(?:[ \t]*,[ \t]*\w+)*[ \t]+[\w*[\].(]|[ \t]+func\b)`, "g"),
    ];
    case "java": return [new RegExp(String.raw`(?<=[\w>\]][ \t\n]+)${n}${e}(?=\s*(?:[=;,):]|\[\s*\]))`, "g"), new RegExp(String.raw`(?<=[(,]\s*)${n}${e}(?=[^()]*\)\s*->)|${b}${n}\s*->`, "g")];
    case "c": return [new RegExp(String.raw`(?<=[\w>\]*&][ \t\n]*[ \t\n*&])${n}${e}(?=\s*(?:[=;,){:]|\[|\)))`, "g")];
    default: return [];
  }
}

/** Where the local name used at `pos` is made, or null when no function around it makes it. */
export function nearby(masked: string, pos: number, name: string, family: Family): number | null {
  const n = esc(name);
  if (family === "py") return python(masked, pos, n);
  let best = -1;
  for (const re of patterns(family, n)) for (const m of masked.matchAll(re)) {
    const at = m.index + m[0].lastIndexOf(name);
    if (at > pos) break;
    if (at <= best || NOT_TYPES.test(masked.slice(Math.max(0, at - 24), at))) continue;
    // At the edge of the file it is not local: the file's own list has it.
    if (opensAt(masked, at) < 0) continue;
    if (at === pos || pos < knownTo(masked, at)) best = at;
  }
  return best < 0 ? null : best;
}

function python(s: string, pos: number, n: string): number | null {
  // The functions around the place, from the inside out: their parameters first, then the first line that gives the name a value.
  const around: { open: number; past: number; end: number }[] = [];
  for (const m of s.matchAll(/^([ \t]*)(?:async[ \t]+)?def[ \t]+[\p{L}\p{N}_]+[ \t]*(?:\[[^\]\n]*\])?[ \t]*\(/gmu)) {
    if (m.index > pos) break;
    const open = m.index + m[0].length - 1, past = pastBracket(s, open), end = endOf(s, past, m[1]?.length ?? 0);
    if (pos < end) around.unshift({ open, past, end });
  }
  const param = new RegExp(String.raw`(?<=[(,]\s*\*{0,2})${n}(?=\s*[,:=)])`);
  const made = new RegExp(String.raw`(?:^|;)[ \t]*(?:[^=\n:([{]*?,[ \t]*\(?)?\(?(${n})[ \t]*(?:,[^=\n:]*)?(?::[^=\n]+)?=(?!=)|\bfor[ \t]+(?:[^:\n]*?[ \t,(])?(${n})(?=[ \t,)][^:\n]*?\bin\b|[ \t]+in\b)|\b(?:as|import)[ \t]+(${n})(?![\w.])|(?<![\w.])(${n})[ \t]*:=`, "m");
  for (const f of around) {
    const p = param.exec(s.slice(f.open, f.past));
    if (p) return f.open + p.index;
    const m = made.exec(s.slice(f.past, f.end)), word = m && (m[1] ?? m[2] ?? m[3] ?? m[4]);
    if (m && word) return f.past + m.index + m[0].search(new RegExp(`(?<![\\w.])${n}(?!\\w)`));
  }
  // A comprehension, or a lambda, names what it goes through on its own line.
  const from = s.lastIndexOf("\n", pos - 1) + 1, nl = s.indexOf("\n", pos), here = s.slice(from, nl < 0 ? s.length : nl);
  const own = new RegExp(String.raw`\S.*\bfor[ \t]+(?:[^\n]*?[ \t,(])?(${n})(?=[ \t,)][^\n]*?\bin\b|[ \t]+in\b)|\blambda\b[^:\n]*?(?<![\w.])(${n})(?=[^:\n]*:)`).exec(here), word = own && (own[1] ?? own[2]);
  return own && word ? from + own.index + own[0].length - word.length : null;
}
/** Where a function whose `def` is indented by `dent` ends: the next line with words that is not further in. */
function endOf(s: string, from: number, dent: number): number {
  for (let at = s.indexOf("\n", from) + 1; at > 0;) {
    const nl = s.indexOf("\n", at), l = s.slice(at, nl < 0 ? s.length : nl);
    if (/\S/.test(l) && (/^[ \t]*/.exec(l)?.[0].length ?? 0) <= dent && !/^[ \t]*[)\]}]/.test(l)) return at;
    if (nl < 0) break;
    at = nl + 1;
  }
  return s.length;
}
