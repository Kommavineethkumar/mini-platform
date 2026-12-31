// A style sheet as written, read just enough to change one value in it: the rules with their selectors (also nested ones, as in Sass), the
// declarations of each, and where they stand. Pure; ./change looks in the files and writes. Everything else in the file stays as it is.

export interface Decl { prop: string; value: string; /** Of the value, without its white space and `!important`. */ start: number; end: number }
export interface Rule {
  /** With what it stands in put in front, one for each of a list. */
  selectors: string[];
  /** The `@media` and the like round it, from the outside in. */
  at: string[];
  decls: Decl[];
  /** Between its braces. */
  from: number;
  to: number;
  /** 1-based, of the selector. */
  line: number;
}

/** Past a comment or a string that begins at `i`, else `i`. */
function skip(t: string, i: number, sass: boolean): number {
  const c = t[i];
  if (c === "/" && t[i + 1] === "*") { const e = t.indexOf("*/", i + 2); return e < 0 ? t.length : e + 2; }
  if (sass && c === "/" && t[i + 1] === "/" && t[i - 1] !== ":") { const e = t.indexOf("\n", i); return e < 0 ? t.length : e; }
  if (c === '"' || c === "'") { let j = i + 1; while (j < t.length && t[j] !== c && t[j] !== "\n") j += t[j] === "\\" ? 2 : 1; return j + 1; }
  if (c === "(" ) { let j = i + 1; while (j < t.length && t[j] !== ")") { const k = skip(t, j, false); j = k > j ? k : j + 1; } return j + 1; }
  return i;
}
const bare = (s: string, sass: boolean): string => { const t = s.replace(/\/\*[\s\S]*?\*\//g, " "); return (sass ? t.replace(/(^|[^:])\/\/[^\n]*/g, "$1 ") : t).replace(/\s+/g, " ").trim(); };
/** At the commas that are not in brackets. */
export function listOf(s: string): string[] {
  const out: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(" || s[i] === "[") depth++; else if (s[i] === ")" || s[i] === "]") depth--; else if (s[i] === "," && !depth) { out.push(s.slice(from, i)); from = i + 1; }
  }
  return [...out, s.slice(from)].map((x) => x.trim()).filter(Boolean);
}

export function rulesOf(text: string, sass = false): Rule[] {
  const out: Rule[] = [];
  let line = 1, seen = 0;
  const lineAt = (i: number) => { for (; seen < i; seen++) if (text[seen] === "\n") line++; return line; };
  /** Reads from `i` to the brace that closes, and answers where that is. */
  const block = (i: number, rule: Rule | null, at: string[]): number => {
    let from = i;
    while (i < text.length) {
      const past = skip(text, i, sass);
      if (past > i) { i = past; continue; }
      const c = text[i];
      if (c === "#" && text[i + 1] === "{") { const e = text.indexOf("}", i); i = e < 0 ? text.length : e + 1; continue; }
      if (c === "{") {
        const head = bare(text.slice(from, i), sass);
        let lead = from;
        while (lead < i) { const p = text[lead] === "/" ? skip(text, lead, sass) : lead; if (p > lead) lead = p; else if (/\s/.test(text[lead] ?? "")) lead++; else break; }
        if (head.startsWith("@")) i = block(i + 1, /^@(?:media|supports|layer|container|scope)\b/i.test(head) ? rule && { ...rule, decls: [] } : null, [...at, head]);
        else {
          const own: Rule = { selectors: nested(rule?.selectors, listOf(head)), at, decls: [], from: i + 1, to: i + 1, line: lineAt(lead) };
          out.push(own);
          i = block(i + 1, own, at);
          own.to = i - 1;
        }
        from = i;
        continue;
      }
      if (c === ";" || c === "}") {
        if (rule) { const d = declIn(text, from, i, sass); if (d) rule.decls.push(d); }
        i++;
        from = i;
        if (c === "}") return i;
        continue;
      }
      i++;
    }
    return i + 1;
  };
  block(0, null, []);
  return out;
}
function nested(outer: readonly string[] | undefined, own: readonly string[]): string[] {
  if (!outer?.length) return [...own];
  return outer.flatMap((o) => own.map((s) => (s.includes("&") ? s.replace(/&/g, o) : `${o} ${s}`)));
}
function declIn(text: string, from: number, to: number, sass: boolean): Decl | null {
  let i = from;
  while (i < to) { const p = text[i] === "/" ? skip(text, i, sass) : i; if (p > i) i = p; else if (/\s/.test(text[i] ?? "")) i++; else break; }
  const m = /^(--[\w-]+|[a-z-]+)\s*:/i.exec(text.slice(i, to));
  if (!m?.[1]) return null;
  let start = i + m[0].length, end = to;
  while (start < end && /\s/.test(text[start] ?? "")) start++;
  // What is remarked behind it, or left on the last line of a rule without a semicolon.
  for (;;) { const note = /\s*\/\*(?:(?!\*\/)[\s\S])*\*\/\s*$/.exec(text.slice(start, end)) ?? (sass ? /\s\/\/[^\n]*\s*$/.exec(text.slice(start, end)) : null); if (!note || note.index === 0) break; end = start + note.index; }
  const bang = /\s*!\s*important\s*$/i.exec(text.slice(start, end));
  if (bang) end -= bang[0].length;
  while (end > start && /\s/.test(text[end - 1] ?? "")) end--;
  return end > start ? { prop: m[1].toLowerCase(), value: text.slice(start, end), start, end } : null;
}

/**
 * A selector as a browser gives it and as a file has it, made the same: white space, quotes, and the names that builds add (CSS modules
 * "_card_1x9ab_12", Vue's `[data-v-…]`, Svelte's `.svelte-…`).
 */
export const plain = (selector: string): string => selector
  .replace(/:where\(\.svelte-[\w-]+\)|\.svelte-[\w-]+|\[data-v-[\da-f]+\]|:where\(\.astro-[\w-]+\)|\[data-astro-cid-[\w-]+\]/g, "")
  .replace(/\._([A-Za-z][\w-]*?)_[\w-]{4,8}_\d+/g, ".$1").replace(/\.([A-Za-z][\w-]*?)__[\w+/-]{5}(?![\w-])/g, (all, name: string) => (name.includes("_") ? `.${name.split("_").at(-1)}` : all))
  .replace(/(^|[^:]):(before|after|first-line|first-letter)\b/g, "$1::$2").replace(/['"]/g, "").replace(/\s*([>+~,()])\s*/g, "$1").replace(/\s+/g, " ").trim().toLowerCase();
const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => plain(x) === plain(b[i] ?? ""));
const query = (s: string): string => s.toLowerCase().replace(/^@media\s*/, "").replace(/\b(?:only\s+)?(?:screen|all)\s+and\s+/g, "").replace(/\s*(<=|>=|[<>:()])\s*/g, "$1").replace(/\s+/g, " ").trim();

export interface Look { selector: string; /** The conditions of the `@media` round it. */ media?: string[]; prop: string; /** Null: the declaration goes. */ value: string | null }

/** The rules of a sheet that are this one. */
export function rulesFor(rules: readonly Rule[], selector: string, media: readonly string[] = []): Rule[] {
  const want = listOf(selector), cond = media.map(query);
  return rules.filter((r) => same(r.selectors, want) && r.at.filter((a) => /^@media/i.test(a)).map(query).join("|") === cond.join("|"));
}

/** What a shorthand says when all it says is this one thing. */
const SHORT: Record<string, string> = { "background-color": "background" };
const COLOR = /^(?:#[\da-f]{3,8}|[a-z]+|(?:rgb|hsl|hwb|lab|lch|oklab|oklch|color|color-mix|var|light-dark)\([^()]*(?:\([^()]*\)[^()]*)*\))$/i;
/** The declaration that says it: the last one. */
export function declFor(rule: Rule, prop: string): Decl | null {
  const own = rule.decls.filter((d) => d.prop === prop).at(-1), short = SHORT[prop], wide = short ? rule.decls.filter((d) => d.prop === short && COLOR.test(d.value)).at(-1) : undefined;
  return own && wide ? (own.start > wide.start ? own : wide) : own ?? wide ?? null;
}

/** `text` with one value of `rule` otherwise, put in, or taken out. */
export function setDecl(text: string, rule: Rule, prop: string, value: string | null): string {
  const d = declFor(rule, prop);
  if (d && value !== null) return text.slice(0, d.start) + value + text.slice(d.end);
  if (d) {
    // The whole line when it stands on one of its own.
    // The name in front of the value, which may begin with that name too ("color: color-mix(…)").
    let from = rule.from + text.slice(rule.from, d.start).search(/[\w-]+\s*:\s*$/), to = d.end;
    const rest = /^\s*(?:!\s*important\s*)?;?/i.exec(text.slice(to)); to += rest?.[0].length ?? 0;
    const lead = /(?:^|\n)[ \t]*$/.exec(text.slice(0, from)), tail = /^[ \t]*\r?\n/.exec(text.slice(to));
    if (lead && tail) { from -= lead[0].replace(/^\n/, "").length; to += tail[0].length; } else if (/^[ \t]/.test(text.slice(to))) to += 1;
    return text.slice(0, from) + text.slice(to);
  }
  if (value === null) return text;
  const last = rule.decls.at(-1), body = text.slice(rule.from, rule.to), nl = text.includes("\r\n") ? "\r\n" : "\n";
  if (!last) {
    const own = /\n([ \t]*)[^\n]*$/.exec(text.slice(0, rule.from))?.[1] ?? "", many = body.includes("\n") || !body.trim();
    return many ? `${text.slice(0, rule.from)}${nl}${own}  ${prop}: ${value};${body.startsWith("\n") || body.startsWith("\r\n") ? body : `${nl}${own}${body.trimStart()}`}${text.slice(rule.to)}` : `${text.slice(0, rule.from)} ${prop}: ${value};${body}${text.slice(rule.to)}`;
  }
  // After the last one, in its way: on a line of its own, or beside it.
  let end = last.end;
  end += /^\s*!\s*important/i.exec(text.slice(end, rule.to))?.[0].length ?? 0;
  const semi = /^\s*;/.exec(text.slice(end, rule.to)), before = text.slice(0, last.start), indent = /\n([ \t]*)[^\n]*$/.exec(before), alone = !!indent && indent.index >= rule.from - 1;
  const at = semi ? end + semi[0].length : end;
  // A remark behind the last one stays on its line.
  const remark = alone ? /^[ \t]*(?:\/\*[^\n]*?\*\/|\/\/[^\n]*)/.exec(text.slice(at, rule.to))?.[0].length ?? 0 : 0;
  return `${text.slice(0, end)};${text.slice(at, at + remark)}${alone ? `${nl}${indent?.[1] ?? ""}` : " "}${prop}: ${value}${semi || alone ? ";" : ""}${text.slice(at + remark)}`;
}
