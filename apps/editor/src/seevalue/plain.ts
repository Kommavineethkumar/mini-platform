// Where the line that shows a value goes in Ruby and in shell scripts (place.ts), read by their lines: CodeMirror has no tree of them.
// It stays on the careful side, and says so where it can't tell. Pure.
import { CODE, COMMENT, onlyPart, partsOf, STRING } from "../commit/codeParts";
import type { Lang } from "../langs/names";
import { SAY, type Spot } from "./place";

const no = (why: string): Spot => ({ ok: false, why });
const RUBY_WORDS = /^(?:if|unless|while|until|def|end|do|class|module|return|puts|print|p|require|require_relative|true|false|nil|self|and|or|not|then|else|elsif|case|when|in|begin|rescue|ensure|yield|attr_accessor|attr_reader|raise|next|break|warn|include|extend|for|loop|lambda|proc)$/;
/** Without brackets or words after it, a call mostly reads. These do something. */
const ACTS = /!$|^(?:pop|shift|unshift|push|next|read\w*|gets|save|delete\w*|destroy\w*|clear|close|open|run|call|create\w*|update\w*|start|stop|new|exec\w*|perform\w*|send|rewind|each\w*|map|select|reject|collect|tap|then|sample|shuffle|rand|fetch|get|post|put|write\w*|print|flush|sleep|value)$/;
const READS = /^(?:size|length|count|first|last|to_s|to_i|to_f|to_a|to_h|to_sym|inspect|keys|values|empty|nil|any|all|include|join|strip|upcase|downcase|sum|min|max|abs|round|class|sort|reverse|uniq|compact|dig|fetch|key)\??$/;

export function placePlain(text: string, lang: Lang, family: "ruby" | "shell", a: number, b: number): Spot {
  const parts = partsOf(text, lang), lines = text.split("\n"), starts: number[] = [];
  let k = 0;
  for (const l of lines) { starts.push(k); k += l.length + 1; }
  const rowOf = (i: number) => { let r = 0; while (r + 1 < starts.length && (starts[r + 1] ?? 0) <= i) r++; return r; };
  const code = (r: number) => onlyPart(text, parts, starts[r] ?? 0, (starts[r] ?? 0) + (lines[r]?.length ?? 0), CODE).trimEnd();
  /** Without its comment. */
  const said = (r: number) => { const s = starts[r] ?? 0; return [...(lines[r] ?? "")].length === (lines[r] ?? "").length ? (lines[r] ?? "").split("").map((c, i) => (parts[s + i] === COMMENT ? " " : c)).join("").trimEnd() : (lines[r] ?? "").trimEnd(); };
  const row = rowOf(a);
  if (inText(lines, row, family)) return no(SAY.words);

  // ---- what to show
  let from = a, to = b;
  while (from < to && /\s/.test(text[from] ?? "")) from++;
  while (to > from && /[\s;]/.test(text[to - 1] ?? "")) to--;
  if (text.slice(from, to).includes("\n")) return no("This value runs over several lines. Keep it in a variable first, then show the variable");
  const line = lines[row] ?? "", x = from - (starts[row] ?? 0), y = to - (starts[row] ?? 0);
  if (parts[from] === COMMENT || (parts[from] === undefined && parts[from - 1] === COMMENT)) return no(SAY.words);
  let expr: string, name: string, makes = false;
  if (family === "shell") {
    const hit = [...line.matchAll(/\$\{[A-Za-z_]\w*(?:\[[^\]$`]*\])?(?:[:#%/^,][^}$`]*)?\}|\$(?:[A-Za-z_]\w*|[1-9@*#?!])|\$\{#?[A-Za-z_]\w*(?:\[[@*]\])?\}/g)].find((m) => m.index <= x && m.index + m[0].length >= y && (y > x ? m.index === x && m.index + m[0].length === y || (m.index <= x && y <= m.index + m[0].length) : true));
    // Between plain quotes a dollar is a dollar.
    if (hit && singles(line, hit.index)) return no(SAY.words);
    const word = /^[A-Za-z_]\w*$/.exec(line.slice(...wordAt(line, x)))?.[0], [w0, w1] = wordAt(line, x);
    const madeBy = word && (/^(?:\+?=|\[)/.test(line.slice(w1)) && /^(?:\s*(?:(?:local|export|readonly|declare|typeset)(?:\s+-\w+)*\s+)?(?:\w+=\S*\s+)*)$/.test(line.slice(0, w0)) || /(?:^|[;\s])(?:for|select|getopts\s+\S+)\s+$|(?:^|[;\s])(?:read(?:\s+-\w+)*|local)\s+(?:\w+\s+)*$/.test(line.slice(0, w0)));
    if (hit) { expr = hit[0] === "$@" ? "$*" : hit[0].replace(/\[@\]/, "[*]"); name = /[A-Za-z_]\w*/.exec(expr)?.[0] ?? expr; }
    else if (word && madeBy) { expr = /^\+?=\(/.test(line.slice(w1)) ? `\${${word}[*]}` : `$${word}`; name = word; makes = true; }
    else return no(/^\$\(|^`/.test(text.slice(from, to)) ? SAY.twice : parts[from] === STRING ? SAY.words : SAY.pick);
    if (expr === "$?" || expr === "$!") return no("This changes with every command, so a line that shows it would change it. Keep it in a variable first");
  } else {
    if (from === to) {
      const [w0, w1] = wordAt(line, x, /[\w@$?]/);
      let s = w0;
      expr = line.slice(w0, w1);
      if (!expr || (parts[(starts[row] ?? 0) + w0] === STRING && !/#\{[^}]*$/.test(line.slice(0, w0)))) return no(parts[from] === STRING ? SAY.words : SAY.pick);
      if (line[w0 - 1] === ":" && line[w0 - 2] !== ":" || line[w1] === ":" && line[w1 + 1] !== ":" && !/\?/.test(line)) return no(SAY.pick);
      // `cart.total`: with what it is read out of, when it only reads.
      const lead = /(?:[@\w]+\.)+$/.exec(line.slice(0, w0));
      if (lead) { if (`${lead[0]}${expr}`.split(".").slice(1).some((c) => ACTS.test(c)) || /^(?:\(|\s*(?:\{|do\b)|\s+["':\[\w](?!nd\b|r\b|f\b|nless\b))/.test(line.slice(w1))) return no(SAY.twice); s = w0 - lead[0].length; expr = line.slice(s, w1); }
      else if (/[.&]$/.test(line.slice(0, w0)) || /<<[~-]?["']?$/.test(line.slice(0, w0))) return no(SAY.pick);
      if (RUBY_WORDS.test(expr) || /^\d/.test(expr) || /^\s*(?:def|class|module)\s+(?:self\.)?$/.test(line.slice(0, s))) return no(RUBY_WORDS.test(expr) || /^\d/.test(expr) ? SAY.pick : SAY.func);
      if (line[w1] === "(" ) return no(SAY.func);
      makes = /^\s*(?:[+\-*/|&]{0,2}=(?![=~>])|,[^=()]*=(?!=))/.test(line.slice(w1)) || inPipes(line, w0) || /^\s*def\b[^(]*\(/.test(line) || /\bfor\s+(?:\w+,\s*)*$/.test(line.slice(0, w0));
    } else {
      expr = text.slice(from, to);
      if (parts[from] === STRING && parts[from - 1] === STRING) return no(SAY.words);
      if (/(?<![=!<>])=(?![=~>])|<<|!(?!=)|\bdo\b|[{}]|\b(?:gets|sleep|system|new|raise|puts|print|shift|pop|push|delete|next)\b/.test(onlyPart(text, parts, from, to, CODE))) return no(SAY.twice);
      const calls = [...expr.matchAll(/\.(\w+[?!]?)|\b(\w+[?!]?)\s*\(/g)].map((m) => m[1] ?? m[2] ?? "");
      if (calls.some((c) => !READS.test(c))) return no(SAY.twice);
      if (balance(expr) || /^[^\w@$"'([:]|[^\w"')\]?]$/.test(expr) || RUBY_WORDS.test(expr) || /[\w@$.]/.test(text[from - 1] ?? "") || /\w/.test(text[to] ?? "")) return no(SAY.pick);
      if (/&&|\|\||\?/.test(code(row)) && /\./.test(expr)) return no(SAY.sometimes);
    }
    name = expr;
  }

  // ---- the statement's own lines
  const open = (r: number) => {
    const c = code(r);
    return /(?:\\|\|\||&&|\||,)$/.test(c) && !(family === "ruby" && /\|[^|]*\|$/.test(c)) || (family === "ruby" && /(?:[+\-*/=.<]|\band|\bor|\bnot)$/.test(c)) || (/\\$/.test(lines[r] ?? "") && parts[(starts[r] ?? 0) + (lines[r]?.length ?? 1) - 1] !== COMMENT);
  };
  const deepBefore = (r: number, upto: number) => { let d = 0; for (let i = r; i <= upto; i++) d += balance(code(i)); return d; };
  let top = row, end = row;
  while (top > 0 && row - top < 60 && (open(top - 1) || (family === "ruby" && /^\s*&?\.\w/.test(code(top))))) top--;
  for (let up = row - 1; up >= 0 && row - up < 60; up--) if (!/^\s*$/.test(code(up)) && deepBefore(up, row - 1) > 0) top = Math.min(top, up);
  while (end + 1 < lines.length && end - top < 60 && (open(end) || balanceOf(top, end) > 0 || (family === "ruby" && /^\s*&?\.\w/.test(code(end + 1))))) end++;
  // A text that begins here runs to its own last line.
  const doc = heredoc(said(end), family);
  if (doc) { let r = end + 1; while (r < lines.length && (doc.loose ? (lines[r] ?? "").trim() : lines[r]) !== doc.word) r++; if (r >= lines.length) return no(SAY.end); end = r; }
  function balanceOf(x0: number, x1: number) { return deepBefore(x0, x1); }
  const first = code(top).trim(), indent = /^[ \t]*/.exec(lines[top] ?? "")?.[0] ?? "", own = said(top).trim();
  const strip = (s: string) => s.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""');
  if (/;\s*\S/.test(strip(own).replace(/;\s*(?:then|do)\s*$/, "")) || (family === "ruby" && /\{(?!\s*\|[^|]*\|\s*$)[^}]*\bend\b/.test(first))) return no(SAY.same);
  const next = (() => { for (let r = end + 1; r < lines.length; r++) if (code(r).trim() || said(r).trim()) return said(r).trim(); return null; })();
  const above = (): Spot => (family === "shell" && /\$\?/.test(own) ? no("This line asks how the last command went, and a line before it would change that") : { ok: true, expr, at: starts[top] ?? 0, indent, words: {} });
  const below = (inner?: boolean): Spot => {
    if (family === "shell" && /\$\?/.test(next ?? "")) return no("The next line asks how this command went, and a line between them would change that");
    if (starts[end + 1] !== undefined && parts[(starts[end + 1] ?? 0) - 1] === STRING) return no(SAY.pick);
    const step = /^\t/m.test(text) ? "\t" : "  ";
    let deeper = indent + step;
    if (inner) for (let r = end + 1; r < lines.length; r++) if ((lines[r] ?? "").trim()) { const i = /^[ \t]*/.exec(lines[r] ?? "")?.[0] ?? ""; if (i.length > indent.length) deeper = i; break; }
    return { ok: true, expr, at: starts[end + 1] ?? text.length, indent: inner ? deeper : indent, words: {} };
  };

  if (family === "shell") {
    if (/^(?:elif|else)\b/.test(first)) return no(SAY.sometimes);
    if (/^[^()\s]*\)\s*|\)\s*[^()]*;;$/.test(strip(own)) && !/^\S+\(\)/.test(own) && !/\$\(/.test(own)) return no(SAY.same);
    if (/^(?:for|select)\b|^while\s+.*\bread\b/.test(first)) { if (!makes && /^for\b/.test(first)) return above(); let r = top; while (r < lines.length && !/\bdo$/.test(code(r))) r++; if (r - top > 1 || r >= lines.length) return no(SAY.same); end = r; return makes ? below(true) : above(); }
    if (/^(?:while|until)\b/.test(first)) { if (!/\bdo$/.test(code(end))) end++; return /\bdo$/.test(code(end)) ? below(true) : no(SAY.same); }
    return makes ? below() : above();
  }
  if (/^(?:elsif|when|in|rescue|else)\b/.test(first)) return no(SAY.sometimes);
  if (/^def\b/.test(first)) return below(true);
  if (makes && inPipes(line, x)) return /(?:\bdo|\{)\s*\|[^|]*\|$/.test(code(end)) ? below(true) : no(SAY.arrow);
  if (/\{\s*\|[^|]*\|/.test(line) && new RegExp(`\\|[^|]*\\b${name.replace(/[^\w].*$/, "")}\\b[^|]*\\|`).test(line)) return no(SAY.arrow);
  if (/^(?:while|until)\b/.test(first)) return below(true);
  if (/^for\b/.test(first)) return makes ? below(true) : above();
  // A condition behind the statement: it may not run, and then the value may not be there.
  if (/\s(?:if|unless|while|until)\s/.test(` ${first}`.replace(/^ (?:if|unless)\b/, "")) && !/^[\w@]+$/.test(expr)) return no(SAY.sometimes);
  if (/^(?:if|unless|case|return|raise|next|break|yield|throw)\b/.test(first) || !makes) return above();
  // What a method ends with is what it gives back.
  return next !== null && /^(?:end\b|\}|else\b|elsif\b|when\b|rescue\b|ensure\b)/.test(next) && answers(top) ? no("This is the last line here, so its value is what the method gives back. Add a line with the variable's name after it first") : below();

  function answers(r: number): boolean {
    let deep = indent.length;
    for (let i = r - 1; i >= 0; i--) {
      const l = code(i), d = /^\s*/.exec(lines[i] ?? "")?.[0].length ?? 0;
      if (!l.trim() || d >= deep) continue;
      deep = d;
      if (/^\s*(?:while|until|for|class|module)\b|\.(?:each\w*|times|upto|downto|step)\b.*(?:\bdo|\{)(?:\s*\|[^|]*\|)?$/.test(l)) return false;
      if (/^\s*def\b|(?:\bdo|\{)(?:\s*\|[^|]*\|)?$/.test(l)) return true;
    }
    return false;
  }
}

const wordAt = (line: string, x: number, of = /\w/): [number, number] => { let s = x, e = x; while (s > 0 && of.test(line[s - 1] ?? "")) s--; while (e < line.length && of.test(line[e] ?? "")) e++; return [s, e]; };
const balance = (s: string): number => { let d = 0; for (const c of s) if ("([{".includes(c)) d++; else if (")]}".includes(c)) d--; return s.trimEnd().endsWith("{") ? d - 1 : d; };
/** In single quotes of the shell, where nothing is filled in. */
function singles(line: string, at: number): boolean { let q = ""; for (let i = 0; i < at; i++) { const c = line[i] as string; if (c === "\\" && q !== "'") i++; else if (q ? c === q : c === "'" || c === '"') q = q ? "" : c; } return q === "'"; }
/** Among what a block of Ruby is given: `|a, b|`. */
const inPipes = (line: string, at: number): boolean => { const m = /(?:\bdo|\{)\s*\|([^|]*)\|/.exec(line); return !!m && at >= m.index && at <= m.index + m[0].length; };
function heredoc(l: string, family: "ruby" | "shell"): { word: string; loose: boolean } | null {
  const m = /^\s*#/.test(l) ? null : (family === "shell" ? /(?<!<)<<(-?)\s*(["']?)([A-Za-z_]\w*)\2/ : /<<([~-]?)(["'`]?)([A-Z_]\w*)\2/).exec(l);
  return m && { word: m[3] as string, loose: !!m[1] };
}
/** In a text that runs from `<<END` to its last line. */
function inText(lines: readonly string[], row: number, family: "ruby" | "shell"): boolean {
  let end: { word: string; loose: boolean } | null = null;
  for (let i = 0; i <= row; i++) {
    const l = lines[i] ?? "";
    if (end) { if ((end.loose ? l.trim() : l) === end.word) { if (i === row) return true; end = null; } else if (i === row) return true; continue; }
    end = heredoc(l, family);
  }
  return false;
}
