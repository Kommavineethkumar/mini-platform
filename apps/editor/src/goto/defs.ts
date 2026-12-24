// Where a name is defined in one text: patterns, not a compiler. Each place the name stands is looked at with what is around it,
// in the text without comments and quoted words (./mask), and where the language has blocks, with how far the name counts.
import { type Family, familyOf } from "./kinds";
import { mask } from "./mask";

/** outer: seen from other files (a function, a type, a value at the top). member: of a class, an object or a type. local: inside a block or a function's own list. */
export type DefKind = "outer" | "member" | "local";
export interface Def {
  /** Where the name starts in the text. */
  at: number;
  kind: DefKind;
  /** Other files can use it. */
  shared: boolean;
  /** The part of the text the name counts in. */
  from: number;
  to: number;
  /** Said again elsewhere with its body: a C prototype, an overload. */
  slight?: boolean;
}

const esc = (s: string): string => s.replace(/[$^\\.*+?()[\]{}|]/g, "\\$&");
const LOOK = 400, FAR = 4000, MOST = 3000;

/** Texts read more than once, kept while they are the last few looked at. */
export class Code {
  readonly text: string;
  readonly family: Family;
  private masked: string | undefined;
  private pairs: { from: number; to: number }[] | undefined;
  constructor(text: string, path: string) {
    this.text = text;
    this.family = familyOf(path) ?? "js";
  }

  /** The text without comments and quoted words, every position kept. */
  get clean(): string { this.masked ??= mask(this.text, this.family); return this.masked; }

  /** The `{` blocks, in the order they open. */
  private blocks(): { from: number; to: number }[] {
    if (this.pairs) return this.pairs;
    const pairs: { from: number; to: number }[] = [], open: { from: number; to: number }[] = [], s = this.clean;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c === 123) { const p = { from: i, to: s.length }; pairs.push(p); open.push(p); }
      else if (c === 125) { const p = open.pop(); if (p) p.to = i; }
    }
    this.pairs = pairs;
    return pairs;
  }

  /** The innermost `{` block around `pos`. */
  around(pos: number): { from: number; to: number } | null {
    const list = this.blocks();
    let lo = 0, hi = list.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if ((list[mid]?.from ?? 0) < pos) lo = mid + 1; else hi = mid; }
    for (let i = lo - 1; i >= 0; i--) { const p = list[i]; if (p && p.to >= pos) return p; }
    return null;
  }

  /** What stands right before the `{` of a block: "class Foo extends Bar ". */
  headOf(block: { from: number }): string {
    const s = this.clean.slice(Math.max(0, block.from - LOOK), block.from);
    return s.slice(Math.max(s.lastIndexOf(";"), s.lastIndexOf("}"), s.lastIndexOf("{")) + 1);
  }

  /** The bracket that is open at `pos`, and the brackets around that one, innermost first (within reach). */
  openers(pos: number, most = 6): number[] {
    const out: number[] = [], s = this.clean, stop = Math.max(0, pos - FAR);
    let depth = 0;
    for (let i = pos - 1; i >= stop && out.length < most; i--) {
      const c = s[i];
      if (c === ")" || c === "]" || c === "}") depth++;
      else if (c === "(" || c === "[" || c === "{") { if (depth) depth--; else out.push(i); }
    }
    return out;
  }

  /** The bracket that closes the one at `at`, or -1. */
  closer(at: number): number {
    const s = this.clean, stop = Math.min(s.length, at + FAR * 5);
    let depth = 0;
    for (let i = at; i < stop; i++) { const c = s[i]; if (c === "(" || c === "[" || c === "{") depth++; else if (c === ")" || c === "]" || c === "}") { depth--; if (!depth) return i; } }
    return -1;
  }

  /** For a list in brackets at `at` that belongs to a function: where that function ends. -1 when it is not such a list. */
  bodyOf(at: number): number {
    const close = this.closer(at);
    if (close < 0) return -1;
    const s = this.clean, after = s.slice(close + 1, close + 1 + LOOK), before = s.slice(Math.max(0, at - LOOK), at);
    const arrow = /^\s*(?::[^;{}=]*(?:\{[^{}]*\}[^;{}=]*)?)?=>\s*/.exec(after);
    if (arrow) {
      const b = close + 1 + arrow[0].length;
      if (s[b] === "{" || s[b] === "(") { const end = this.closer(b); if (end >= 0) return end; }
      // An expression: up to the end of what the arrow stands in.
      let depth = 0;
      for (let i = b; i < s.length && i < b + FAR; i++) { const c = s[i]; if (c === "(" || c === "[" || c === "{") depth++; else if (c === ")" || c === "]" || c === "}") { if (!depth) return i; depth--; } else if ((c === ";" || c === ",") && !depth) return i; }
      return Math.min(s.length, b + FAR);
    }
    // Kotlin's `fun f(x: Int) = x + 1`: to the end of its line.
    if (this.family === "jvm" && /\bfun\b[^(){}]*$/.test(before) && /^\s*(?::[^=;{}()]*)?=(?!=)/.test(after)) { const nl = s.indexOf("\n", close + 1 + (/^[^=]*=\s*/.exec(after)?.[0].length ?? 0)); return nl < 0 ? s.length : nl; }
    // A function, or a method: a name before the list, a body after it, and not a word such as `if`.
    const named = /([\p{L}\p{N}_$]+|\]|>)\s*$/u.exec(before)?.[1];
    if (!named || /^(if|for|while|switch|with|match|return|when|guard|elif|foreach|synchronized|using|lock)$/.test(named)) return -1;
    // Only a type, or words such as `throws X`, stand between the list and the body: a bracket that closes more is a call's.
    const body = /^(?:[^;{}=()]|\([^()]*\))*(?:\{[^{}]*\}(?:[^;{}=()]|\([^()]*\))*(?=\{))?\{/.exec(after);
    if (!body || (this.family === "js" && !/^\s*[:{]/.test(after))) return -1;
    return this.closer(close + body[0].length);
  }

  /** For an attribute of a JSX tag at `pos`: the tag's name. */
  tagOf(pos: number): string | null {
    const s = this.clean, stop = Math.max(0, pos - FAR);
    let depth = 0;
    for (let i = pos - 1; i >= stop; i--) {
      const c = s[i];
      if (c === "}" || c === ")" || c === "]") depth++;
      else if (c === "{" || c === "(" || c === "[") { if (!depth) return null; depth--; }
      else if (depth) continue;
      else if (c === ";" || (c === ">" && s[i - 1] !== "=")) return null;
      else if (c === "<") return /^<([A-Za-z][\w.]*)[\s<]/.exec(s.slice(i, i + 80))?.[1] ?? null;
    }
    return null;
  }

  /** Each place the name stands by itself. */
  *places(name: string): Generator<number> {
    const dashed = this.family === "css" ? "-" : "";
    const re = new RegExp(`(?<![\\p{L}\\p{N}_$${dashed}])${esc(name)}(?![\\p{L}\\p{N}_$${dashed}])`, "gu");
    let n = 0;
    for (const m of this.clean.matchAll(re)) { if (++n > MOST) return; yield m.index; }
  }
}

const ALL = { from: 0, to: Number.POSITIVE_INFINITY };

/** Whether the names of an import, `import { a, b as c } from`, are around `at`: what is said there is asked of ./imports. */
const inImport = (c: Code, at: number): boolean => {
  const before = c.clean.slice(Math.max(0, at - LOOK * 3), at), start = Math.max(before.lastIndexOf(";"), before.lastIndexOf("\n\n"));
  return /(?:^|\n)[ \t]*(?:import\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?(?:\{[^{}]*|\*\s*(?:as\s+)?|)|export\s+(?:type\s+)?(?:\{[^{}]*|\*\s*as\s+))$/.test(before.slice(start + 1));
};

function js(c: Code, name: string, at: number): Def | null {
  const s = c.clean, before = s.slice(Math.max(0, at - LOOK), at), after = s.slice(at + name.length, at + name.length + LOOK);
  if (inImport(c, at)) return null;
  const block = c.around(at), wide = block ?? ALL;
  const outer = (shared: boolean, slight = false): Def => {
    const inNamespace = block && /\b(?:namespace|module)\s+[\w$.]+\s*$/.test(c.headOf(block));
    return { at, kind: !block || inNamespace ? "outer" : "local", shared: shared && (!block || !!inNamespace), ...(block && !inNamespace ? wide : ALL), ...(slight ? { slight } : {}) };
  };
  const decl = /(\bexport\s+(?:default\s+)?)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?\b(function\s*\*?|class|interface|enum|namespace|module|type|const|let|var|using)\s+$/.exec(before);
  if (decl) {
    const what = decl[2] ?? "";
    if (/^(type|module|using)$/.test(what) && !/^\s*(?:<|=(?!=)|\{)/.test(after)) return null;
    // An overload says the name again, with the body at the last one.
    const sig = what.startsWith("function") ? c.closer(s.indexOf("(", at)) : -1;
    return outer(!!decl[1], sig > 0 && /^[^{\n]*;/.test(s.slice(sig + 1, sig + LOOK)));
  }
  if (/\.\s*$/.test(before) && !/\.\.\.\s*$/.test(before)) {
    // this.x = …, exports.x = …, Foo.prototype.x = …
    const how = /\b(this|exports|prototype)\s*\.\s*$/.exec(before)?.[1];
    return how && /^\s*=(?!=)/.test(after) ? { at, kind: how === "exports" ? "outer" : "member", shared: how === "exports", ...ALL, ...(how === "this" ? { slight: true } : {}) } : null;
  }
  // One arrow parameter without brackets: x => …
  if (/^\s*=>/.test(after) && !/[\w$)\]]\s*$/.test(before.replace(/\basync\s*$/, ""))) {
    const b = at + name.length + (/^\s*=>\s*/.exec(after)?.[0].length ?? 0);
    const end = s[b] === "{" || s[b] === "(" ? c.closer(b) : -1;
    return { at, kind: "local", shared: false, from: at, to: end > 0 ? end : (wide.to === Number.POSITIVE_INFINITY ? s.length : wide.to) };
  }
  // A type's own parameter: function f<T>(…), class Box<T extends …>
  if (/[<,]\s*(?:const\s+|in\s+|out\s+)?$/.test(before) && /^\s*(?:extends\b|,|>|=)/.test(after) && /\b(?:function\s*\*?\s*[\w$]*|class\s+[\w$]+|interface\s+[\w$]+|type\s+[\w$]+)\s*<[^(){};]*$/.test(before)) {
    const open = s.indexOf("{", at), end = open > 0 && open - at < LOOK * 2 ? c.closer(open) : -1;
    return { at, kind: "local", shared: false, from: at, to: end > 0 ? end : at + LOOK };
  }
  const prev = /(\S)\s*$/.exec(before)?.[1] ?? "", openers = c.openers(at), first = openers[0];
  // In a long class its own bracket is out of reach: then it is the block's.
  const opener = first === undefined ? (block ? "{" : "") : s[first] ?? "";
  // Bound in a list: const { a, b: name } = …, function f({ name }), (a, name) => …
  const binds = /^\s*(?:,|\}|\]|\)|=(?![=>])|\??\s*:|\?\s*[,)])/.test(after);
  if (binds && (/[,{[(:.]/.test(prev) || /\b(?:public|private|protected|readonly)\s+$/.test(before))) {
    for (let i = 0; i < openers.length; i++) {
      const o = openers[i] ?? 0, ch = s[o], lead = s.slice(Math.max(0, o - LOOK), o);
      if (ch === "(") {
        // Straight in the list, a colon before the name makes it a type, not a name.
        if (i === 0 && prev === ":") break;
        const end = c.bodyOf(o);
        if (end > 0) return { at, kind: "local", shared: false, from: o, to: end };
        break;
      }
      // Inside { } and [ ], `name: other` binds the other.
      if (i === 0 && /^\s*\??\s*:/.test(after)) break;
      if (/\b(?:const|let|var)\s+$/.test(lead)) {
        const exported = /\bexport\s+(?:const|let|var)\s+$/.test(lead), home = c.around(o);
        return home ? { at, kind: "local", shared: false, ...home } : { at, kind: "outer", shared: exported, ...ALL };
      }
      // const a = 1, { name } = …
      if (prev === ":" && i === 0 && ch === "{" && !/[,{]\s*[\w$]+\s*:\s*$/.test(before)) break;
    }
    // const a = 1, name = 2
    if (prev === "," && /^\s*(?:=(?![=>])|:|,|;)/.test(after) && opener !== "(" && opener !== "[") {
      const stmt = before.slice(Math.max(before.lastIndexOf(";"), before.lastIndexOf("{"), before.lastIndexOf("}")) + 1);
      const d = /(?:^|\n)\s*(export\s+)?(?:const|let|var)\s+[^;]*,\s*$/.exec(stmt);
      if (d) return outer(!!d[1]);
    }
  }
  if (/\bcatch\s*\(\s*$/.test(before)) { const open = s.indexOf("{", at); return { at, kind: "local", shared: false, from: at, to: open > 0 ? c.closer(open) : s.length }; }
  // In a class, an object or a type.
  if (block && opener === "{") {
    const mods = /(?:^|[\n{;,])[ \t]*((?:(?:public|private|protected|static|readonly|async|get|set|override|abstract|declare|accessor)\s+|\*\s*)*)#?$/.exec(before);
    if (!mods) return null;
    const head = c.headOf(block);
    const member = (slight = false): Def => ({ at, kind: "member", shared: false, ...ALL, ...(slight ? { slight } : {}) });
    if (/\benum\s+[\w$]+\s*$/.test(head)) return /^\s*(?:=|,|\})/.test(after) ? member() : null;
    if (/^\s*\??\s*(?:<[^()]*>)?\s*\(/.test(after)) {
      const close = c.closer(s.indexOf("(", at));
      return close > 0 && (/^\s*\{/.test(s.slice(close + 1, close + 60)) || /^\s*:/.test(s.slice(close + 1, close + 60))) ? member() : null;
    }
    // `name: value` in an object says less than in a type or a class, where it is the only place.
    if (/^\s*[?!]?\s*:(?!:)/.test(after)) return member(!/\b(?:interface|class)\s+[\w$][^;=]*$|\btype\s+[\w$]+[^;]*=[^;]*$/.test(head) && !/^\s*(?:[?!]|:\s*(?:readonly\s+)?(?:string|number|boolean|unknown|bigint|symbol)\b)/.test(after));
    if (/^\s*=(?![=>])/.test(after) || /^\s*;/.test(after)) return mods[1] || /\bclass\b/.test(head) ? member() : null;
  }
  return null;
}

/** The end of the block a line of Python opens, by its indent. */
function pyBlock(s: string, at: number): { from: number; to: number } {
  const start = s.lastIndexOf("\n", at - 1) + 1, own = /^[ \t]*/.exec(s.slice(start))?.[0].length ?? 0;
  let end = s.length;
  for (let i = s.indexOf("\n", at); i >= 0; i = s.indexOf("\n", i + 1)) { const l = /^([ \t]*)(\S?)/.exec(s.slice(i + 1, i + 200)); if (l?.[2] && !/[)\]}]/.test(l[2]) && (l[1]?.length ?? 0) <= own) { end = i; break; } }
  return { from: start, to: end };
}
/** The `def` or `class` a place in Python is in, or null at the top. */
function pyHome(s: string, at: number): { from: number; to: number; cls: boolean } | null {
  let start = s.lastIndexOf("\n", at - 1) + 1, indent = /^[ \t]*/.exec(s.slice(start))?.[0].length ?? 0;
  while (start > 0 && indent > 0) {
    const prev = s.lastIndexOf("\n", start - 2) + 1, line = s.slice(prev, start - 1), own = /^[ \t]*/.exec(line)?.[0].length ?? 0;
    if (line.trim() && own < indent) { const m = /^[ \t]*(?:async\s+)?(def|class)\b/.exec(line); if (m) return { ...pyBlock(s, prev), cls: m[1] === "class" }; indent = own; }
    start = prev;
  }
  return null;
}
function py(c: Code, name: string, at: number): Def | null {
  const s = c.clean, start = s.lastIndexOf("\n", at - 1) + 1, before = s.slice(start, at), after = s.slice(at + name.length, at + name.length + LOOK);
  if (/^\s*(?:from|import)\b/.test(before)) return null;
  const home = pyHome(s, at);
  const outer = (slight = false): Def => (!home ? { at, kind: "outer", shared: !name.startsWith("_"), ...ALL } : home.cls ? { at, kind: "member", shared: false, ...ALL } : { at, kind: "local", shared: false, from: home.from, to: home.to, ...(slight ? { slight } : {}) });
  if (/^\s*(?:async\s+)?(?:def|class)\s+$/.test(before)) return outer();
  if (/\b(?:self|cls)\.$/.test(before) && /^\s*(?::[^=\n]+)?=(?!=)/.test(after)) return { at, kind: "member", shared: false, ...ALL, slight: true };
  if (/\.\s*$/.test(before)) return null;
  if (/^\s*(?:[\w, ()*]*,\s*\(?\*?)?$/.test(before) && /^\s*(?:,[\w, ()*]*)?(?::[^=\n]+)?=(?!=)/.test(after)) return outer(true);
  if (/^\s*$/.test(before) && /^\s*:\s*\S/.test(after)) return outer();
  if (/\b(?:for|as)\s+\(?(?:[\w, ]*,\s*)?$/.test(before)) return { at, kind: "local", shared: false, ...(home ?? ALL) };
  const o = c.openers(at, 1)[0];
  if (o !== undefined && s[o] === "(" && /\bdef\s+\w+\s*(?:\[[^\]]*\])?$/.test(s.slice(Math.max(0, o - 200), o)) && /[(,*]\s*$/.test(s.slice(Math.max(0, at - 200), at)) && /^\s*(?:[:=,)])/.test(after)) return { at, kind: "local", shared: false, ...pyBlock(s, o) };
  if (/\blambda\s+(?:[\w, =]*,\s*)?$/.test(before)) return { at, kind: "local", shared: false, from: start, to: s.indexOf("\n", at) };
  return null;
}

function rust(c: Code, name: string, at: number): Def | null {
  const s = c.clean, before = s.slice(Math.max(0, at - LOOK), at), after = s.slice(at + name.length, at + name.length + LOOK), block = c.around(at);
  const stmt = before.slice(Math.max(before.lastIndexOf(";"), before.lastIndexOf("{"), before.lastIndexOf("}")) + 1);
  const m = /(\bpub(?:\s*\([^)]*\))?\s+)?(?:default\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?\b(fn|struct|enum|union|trait|type|mod|const|static|static\s+mut|macro_rules!)\s*$/.exec(before);
  if (m) {
    const head = block ? c.headOf(block) : "";
    if (block && /\b(?:impl|trait)\b/.test(head)) return { at, kind: "member", shared: !!m[1] || /\btrait\b/.test(head), ...ALL, ...(/^\s*(?:<[^>]*>)?\s*\([^{]*;/.test(after) ? { slight: true } : {}) };
    if (!block || /\bmod\s+\w+\s*$/.test(head)) return { at, kind: "outer", shared: !!m[1], ...ALL, ...(m[2] === "mod" && /^\s*;/.test(after) ? { slight: true } : {}) };
    return { at, kind: "local", shared: false, ...block };
  }
  if (!block && c.openers(at, 1)[0] === undefined) return null;
  const head = block ? c.headOf(block) : "";
  if (block && /\b(?:struct|union)\s+\w+[^;]*$/.test(head) && /^\s*:(?!:)/.test(after)) return { at, kind: "member", shared: /\bpub\b[^,]*$/.test(stmt), ...ALL };
  if (block && /\benum\s+\w+[^;]*$/.test(head) && c.openers(at, 1)[0] === block.from && /(?:[{,]|\])\s*$/.test(before) && /^\s*(?:[,({}=]|$)/.test(after)) return { at, kind: "member", shared: true, ...ALL };
  if (/\blet\s+[^=;]*$/.test(stmt) && !/:\s*[^,()=]*$/.test(stmt.replace(/::/g, "")) && !/^\s*(?:::|\(|\{)/.test(after) && block) return { at, kind: "local", shared: false, from: at, to: block.to };
  if (/\bfor\s+[^{};]*$/.test(stmt) && !/\bin\b/.test(stmt.slice(stmt.lastIndexOf("for"))) && block) return { at, kind: "local", shared: false, from: at, to: block.to };
  const small = /^[a-z_]/.test(name);
  if (small && block && /(?:^|[(,|])\s*(?:&\s*)?(?:mut\s+|ref\s+)?$/.test(before) && /\|[^|;{}]*$/.test(stmt) && /^[^|;{}]*\|/.test(after)) return { at, kind: "local", shared: false, from: at, to: block.to };
  if (small && block && /[({,]\s*(?:ref\s+|mut\s+)*$/.test(before) && /^[\s\w,(){}:&]*?(?:if\b[^{};]*)?=>/.test(after)) return { at, kind: "local", shared: false, from: at, to: block.to };
  const o = c.openers(at, 1)[0];
  if (o !== undefined && s[o] === "(" && /\bfn\s+\w+\s*(?:<[^{}]*>)?\s*$/.test(s.slice(Math.max(0, o - LOOK), o)) && /[(,]\s*(?:mut\s+)?$/.test(before) && /^\s*:(?!:)/.test(after)) { const end = c.bodyOf(o); return end > 0 ? { at, kind: "local", shared: false, from: o, to: end } : null; }
  return null;
}

function go(c: Code, name: string, at: number): Def | null {
  const s = c.clean, before = s.slice(Math.max(0, at - LOOK), at), after = s.slice(at + name.length, at + name.length + LOOK), block = c.around(at), shared = /^\p{Lu}/u.test(name);
  const line = before.slice(before.lastIndexOf("\n") + 1);
  if (/^func\s+$/.test(line)) return { at, kind: "outer", shared, ...ALL };
  if (/^func\s*\([^)]*\)\s*$/.test(line)) return { at, kind: "member", shared, ...ALL };
  const home = block ?? ALL;
  if (/\b(?:type|var|const)\s+(?:[\w, ]*,\s*)?$/.test(line)) return { at, kind: block ? "local" : "outer", shared, ...home };
  const o = c.openers(at, 1)[0], group = o !== undefined && s[o] === "(" ? /\b(?:type|var|const)\s*$/.test(s.slice(Math.max(0, o - 40), o)) : false;
  if (group && /^\s*$/.test(line) && /^\s*(?:[=\w*[,\n]|$)/.test(after)) return { at, kind: block ? "local" : "outer", shared, ...home };
  if (/(?:^|[\s;{(])(?:[\w, ]*,\s*)?$/.test(line) && /^\s*(?:,[\w, ]*)?:=/.test(after)) return { at, kind: "local", shared: false, from: at, to: block?.to ?? s.length };
  if (block && /\bstruct\s*$/.test(c.headOf(block)) && /^\s*(?:[\w, ]*,\s*)?$/.test(line) && /^\s*(?:,[\w, ]*)?[ \t]+[\w*[(]/.test(after)) return { at, kind: "member", shared, ...ALL };
  if (block && /\binterface\s*$/.test(c.headOf(block)) && /^\s*$/.test(line) && /^\s*\(/.test(after)) return { at, kind: "member", shared, ...ALL };
  if (o !== undefined && s[o] === "(" && /[(,]\s*$/.test(before) && /^\s*(?:,|[ \t]+[\w*[.(])/.test(after)) { const lead = s.slice(Math.max(0, o - LOOK), o); if (/\bfunc\s*(?:\([^)]*\)\s*)?\w*(?:\[[^\]]*\])?\s*$/.test(lead) || /\bfunc\s*$/.test(lead)) { const b = s.indexOf("{", c.closer(o)); return { at, kind: "local", shared: false, from: o, to: b > 0 ? c.closer(b) : s.length }; } }
  return null;
}

/** Java, Kotlin, C#, C, C++, Swift and PHP: the words that define, then `Type name`. */
const TYPES: Partial<Record<Family, RegExp>> = {
  jvm: /\b(?:class|interface|enum(?:\s+class)?|record|object|struct|trait|typealias|namespace|@interface)\s+$/, c: /\b(?:class|struct|enum(?:\s+class)?|union|namespace)\s+(?:\w+_API\s+)?$/,
  swift: /\b(?:class|struct|enum|protocol|actor|typealias|extension|associatedtype)\s+$/, php: /\b(?:class|interface|enum|trait|const)\s+$/,
};
const FUNCS: Partial<Record<Family, RegExp>> = { jvm: /\b(?:fun\s+(?:<[^>]*>\s*)?(?:[\w<>?]+\.)?|def\s+)$/, swift: /\b(?:func|case)\s+(?:[\w, ()]*,\s*)?$/, php: /\bfunction\s+&?\s*$/ };
const NOT_TYPE = /\b(?:return|new|throw|else|await|case|goto|delete|yield|typeof|sizeof|in|is|as|using|import|package|instanceof|not|and|or|echo|print)\s+$/;
function braces(c: Code, name: string, at: number): Def | null {
  const s = c.clean, f = c.family, before = s.slice(Math.max(0, at - LOOK), at), after = s.slice(at + name.length, at + name.length + LOOK), block = c.around(at);
  const head = block ? c.headOf(block) : "", stmt = before.slice(Math.max(before.lastIndexOf(";"), before.lastIndexOf("{"), before.lastIndexOf("}")) + 1);
  const inType = !!block && /\b(?:class|interface|enum|record|object|struct|trait|union|protocol|actor|extension)\b/.test(head), top = !block || /\b(?:namespace|package|extern)\b[^;]*$/.test(head);
  const hidden = /\b(?:private|fileprivate|static\s+(?=[\w<>*&\s]*$))/.test(stmt) && f !== "jvm" ? true : /\bprivate\b/.test(stmt);
  const def = (slight = false): Def => ({ at, kind: top ? "outer" : inType ? "member" : "local", shared: !hidden, ...(top || inType || !block ? ALL : block), ...(slight ? { slight } : {}) });
  if (f === "c" && /#[ \t]*define[ \t]+$/.test(before)) return { at, kind: "outer", shared: true, ...ALL };
  if (TYPES[f]?.test(before)) return f === "c" && /^\s*[;*&,)]|^\s+\w+\s*[;=,()]/.test(after) ? null : { ...def(/\bextension\s+$/.test(before)), kind: top || inType ? "outer" : "local" };
  if (f === "c" && /\btypedef\b[^;]*[\s}*]$/.test(before) && /^\s*;/.test(after)) return def();
  if (FUNCS[f]?.test(before)) return def();
  if (f === "swift" || f === "jvm") {
    if (/\b(?:val|var|let)\s+(?:\([\w, ]*)?$/.test(before)) return def();
    // A parameter: `name: Type` in the list of a function.
    const o = c.openers(at, 1)[0];
    if (o !== undefined && s[o] === "(" && /[(,]\s*(?:\w+\s+)?$/.test(before) && /^\s*:/.test(after)) { const end = c.bodyOf(o); if (end > 0) return { at, kind: "local", shared: false, from: o, to: end }; }
    if (f === "swift") return null;
  }
  if (f === "php") {
    if (!name.startsWith("$")) {
      return /\bpublic|\bprotected|\bprivate|\bvar/.test(stmt) && before.endsWith("$") && /^\s*[;=]/.test(after) ? { at, kind: "member", shared: true, ...ALL } : null;
    }
    const o = c.openers(at, 1)[0];
    if (o !== undefined && s[o] === "(" && /\b(?:function|fn)\s*&?\s*\w*\s*$/.test(s.slice(Math.max(0, o - LOOK), o))) { const b = s.indexOf("{", c.closer(o)); return { at, kind: "local", shared: false, from: o, to: b > 0 ? c.closer(b) : s.length }; }
    if (/\bas\s+(?:\$\w+\s*=>\s*)?$/.test(before) || /^\s*=(?![=>])/.test(after)) return { at, kind: "local", shared: false, ...(block ?? ALL) };
    return null;
  }
  if (/\benum\b/.test(head) && /[{,]\s*$/.test(before) && /^\s*(?:[,(=;}]|$)/.test(after)) return { at, kind: f === "c" ? "outer" : "member", shared: true, ...ALL };
  // `Type name(` with a body, `Type name = `, `Type name;`, `Owner::name(`.
  if (NOT_TYPE.test(before) || !/(?:[\w>\]?*&]\s+|[*&>\]]\s*|\w::\s*~?)$/.test(before) || /(?:^|[^\w])(?:if|while|for|switch)\s*\([^)]*\)\s*$/.test(before)) return null;
  if (/^\s*(?:<[^()]*>)?\s*\(/.test(after)) {
    const close = c.closer(s.indexOf("(", at)), then = s.slice(close + 1, close + 200);
    if (close < 0) return null;
    if (/^[\s\w,.<>&*:()-]*?\{|^\s*=>/.test(then)) return /::\s*~?$/.test(before) ? { at, kind: "outer", shared: true, ...ALL } : def();
    return /^\s*(?:const|noexcept|override|throws[^;{]*)?\s*(?:=\s*\w+\s*)?;/.test(then) && (top || inType) && !/::\s*$/.test(before) ? def(true) : null;
  }
  if (/::\s*$/.test(before)) return null;
  const o = c.openers(at, 1)[0];
  if (o !== undefined && s[o] === "(" && /^\s*(?:[,)=]|\[)/.test(after)) { const end = c.bodyOf(o); return end > 0 ? { at, kind: "local", shared: false, from: o, to: end } : null; }
  if (/^\s*(?:=(?!=)|;|,|:(?!:)|\[|\{\s*(?:get|set|init)\b)/.test(after) && /(?:^|[\s(;{])[\w.<>[\]?,*&: ]+[\s*&>\]]$/.test(stmt)) return def(f === "c" && /\bextern\b/.test(stmt));
  return null;
}

function ruby(c: Code, name: string, at: number): Def | null {
  const s = c.clean, line = s.slice(s.lastIndexOf("\n", at - 1) + 1, at), after = s.slice(at + name.length, at + name.length + 80), indent = /^\s*/.exec(line)?.[0].length ?? 0;
  if (/\bdef\s+(?:self\.|\w+\.)?$/.test(line)) return { at, kind: indent ? "member" : "outer", shared: true, ...ALL };
  if (/\b(?:class|module)\s+(?:\w+::)*$/.test(line)) return { at, kind: "outer", shared: true, ...ALL };
  if (/\b(?:attr_(?:accessor|reader|writer)|scope|has_many|has_one|belongs_to|define_method)\b.*:$/.test(line)) return { at, kind: "member", shared: true, ...ALL };
  if (/^\s*@{0,2}$/.test(line) && /^\s*(?:\|\||&&)?=(?![=~>])/.test(after)) return { at, kind: /^\p{Lu}/u.test(name) ? "outer" : line.includes("@") ? "member" : "local", shared: /^\p{Lu}/u.test(name), ...ALL, slight: true };
  if (/(?:\||\bdef\s+[\w.?!]+\s*\()[^|()]*$/.test(line) && /^[^|()\n]*[|)]/.test(after)) return { at, kind: "local", shared: false, ...ALL, slight: true };
  return null;
}

function css(c: Code, name: string, at: number): Def | null {
  const s = c.clean, before = s.slice(Math.max(0, at - 80), at), end = at + name.length, block = c.around(at);
  const def = (slight = false): Def => ({ at, kind: "outer", shared: true, ...ALL, ...(slight || (block && /@(?:media|supports|container)/.test(c.headOf(block))) ? { slight: true } : {}) });
  if (name.startsWith("--")) {
    if (!/^\s*:/.test(s.slice(end, end + 20)) || /var\(\s*$/.test(before)) return null;
    // The value everything starts from comes before one for a theme or a part.
    return def(!!block && !/:root|\bhtml\b|:host/.test(c.headOf(block)));
  }
  if (/@(?:keyframes|mixin|function|layer|container|property|counter-style)\s+$/.test(before)) return def();
  if (/[$@]$/.test(before)) return /^\s*:/.test(s.slice(end, end + 20)) ? def() : null;
  if (!/[.#%]$/.test(before)) return null;
  // In a selector: what follows reaches a "{" before it reaches the end of a declaration.
  const next = /[{};]/.exec(s.slice(end, end + 1200));
  if (next?.[0] !== "{") return null;
  const selector = s.slice(end, end + next.index), lead = before.slice(Math.max(before.lastIndexOf("}"), before.lastIndexOf("{"), before.lastIndexOf(";"), before.lastIndexOf(",")) + 1);
  // `.name {` says what it is; `.name .other {` and `.a .name:hover {` add to it.
  return def(!(/^\s*(?:,|$)/.test(selector) && /^\s*[.#%]$/.test(lead)));
}

const READ: Partial<Record<Family, (c: Code, name: string, at: number) => Def | null>> = { js, py, rust, go, jvm: braces, c: braces, swift: braces, php: braces, rb: ruby, css };

/** Every place `name` is defined in `code`, in the file's order. */
export function defsOf(code: Code, name: string): Def[] {
  const read = READ[code.family], out: Def[] = [];
  if (!read || !name || !code.text.includes(name)) return out;
  for (const at of code.places(name)) { const d = read(code, name, at); if (d) out.push(d); }
  return out;
}

/** The definition that counts at `pos`: of those that reach it, the innermost, and of several there the nearest before it. */
export function defAt(defs: readonly Def[], pos: number, name: string): Def | null {
  const own = defs.find((d) => pos >= d.at && pos <= d.at + name.length);
  if (own) return own;
  let best: Def | null = null;
  for (const d of defs) {
    if (d.kind === "member" || pos < d.from || pos > d.to) continue;
    if (!best || d.from > best.from) { best = d; continue; }
    if (d.from < best.from) continue;
    // The same block: the body before what only announces it, then the last one before the place, else the first after it.
    if (!!best.slight !== !!d.slight) { if (best.slight) best = d; }
    else if (d.at <= pos && d.kind === "local") best = d;
  }
  return best;
}

/** A heading of a page as its "#part" is written. */
export const slugOf = (heading: string): string => heading.toLowerCase().replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/<[^>]*>/g, "").replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");

/** Where a page has the part `slug` (a heading, or a place named by hand). */
export function headingAt(text: string, slug: string): number | null {
  const want = decodeURIComponent(slug.replace(/^#/, "").replace(/%(?![\da-f]{2})/gi, "%25")).toLowerCase(), seen = new Map<string, number>();
  let at = 0, fence = "";
  for (const line of text.split("\n")) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark) fence = !fence ? mark[0] ?? "" : fence === mark[0] ? "" : fence;
    const named = fence ? null : /<a\s[^>]*\b(?:id|name)="([^"]+)"|\{#([\w-]+)\}\s*$/.exec(line), h = fence ? null : /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?\s*$/.exec(line);
    if (named && (named[1] ?? named[2])?.toLowerCase() === want) return at;
    if (h) {
      const base = slugOf(h[1] ?? ""), n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      if ((n ? `${base}-${n}` : base) === want) return at;
    }
    at += line.length + 1;
  }
  return null;
}
