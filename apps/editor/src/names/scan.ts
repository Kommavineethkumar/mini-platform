// The definitions in one file, read from its text alone: what other files can use, the members of classes and types, and the
// named functions inside others. Not a compiler: each rule only claims what the shape of the text makes certain, and a use, a
// string, a comment or an object's key is never one.
import { partsOf } from "../parts/parts";
import { mask } from "./mask";
import { type Def, type Kind, familyOf } from "./model";

type Body = "class" | "type" | "enum" | "module";
interface Holder { name: string; body: Body | null; /** `type X = { … } | { … }`: each side has members of X. */ union?: true }

/** The end of the bracket that opens at `i`, just past its partner, or the end of the text. */
export function pastBracket(s: string, i: number, end = s.length): number {
  let depth = 0;
  for (; i < end; i++) {
    const c = s.charCodeAt(i);
    if (c === 40 || c === 91 || c === 123) depth++;
    else if (c === 41 || c === 93 || c === 125) { if (--depth <= 0) return i + 1; }
  }
  return end;
}
const skipSpace = (s: string, i: number): number => { while (i < s.length && s.charCodeAt(i) <= 32) i++; return i; };
/** The end of the `<…>` that opens at `i`, or `i` when what is there does not close as one. */
function pastAngles(s: string, i: number): number {
  let depth = 0;
  for (let j = i; j < s.length && j - i < 2_000; j++) {
    const c = s[j];
    if (c === "<") depth++;
    else if (c === ">") { if (s[j - 1] !== "=" && s[j - 1] !== "-" && --depth === 0) return j + 1; }
    else if (c === "(" || c === "[" || c === "{") j = pastBracket(s, j) - 1;
    else if (c === ";" || c === ")" || c === "}") return i;
  }
  return i;
}

// ---------------------------------------------------------------- JavaScript and TypeScript

const JS_DECL = /[{}]|(?<![\w$.#@])(?:(function)\b[ \t]*(\*?)[ \t]*([\w$]+)|(class|interface|enum|namespace|module|declare[ \t]+global(?=[ \t\n]*\{))(?:[ \t]+([\w$.]+|(?=["']))|(?=[ \t\n]*\{))|(type)[ \t]+([\w$]+)(?=[ \t\n]*[=<])|(?<!\bas[ \t])(const|let|var)[ \t\n]+(?!enum\b)([\w$]+|[{[])|(?:module\.)?exports\.([\w$]+)[ \t]*=(?!=)|([A-Z][\w$]*)\.prototype\.([\w$]+)[ \t]*=(?!=))/g;
const JS_MEMBER = /(?:(?:public|private|protected|static|override|readonly|async|abstract|get|set|declare|accessor)[ \t\n]+(?=[\w$#[*"']))*\*?[ \t]*(#?[\w$]+)[ \t]*[?!]?[ \t]*(?=[(:=<;,\n}]|$)/y;
const VALUE_FN = /(?:async[ \t\n]+)?(?:function\b|[\w$]+[ \t]*=>|(?:React\.)?(?:memo|forwardRef|useCallback|observer|lazy|styled)\b)/y;

/** Whether the value that starts at `i` is a function. */
function isFunction(s: string, i: number): boolean {
  i = skipSpace(s, i);
  VALUE_FN.lastIndex = i;
  if (VALUE_FN.test(s)) return true;
  if (s.startsWith("async", i) && !/[\w$]/.test(s[i + 5] ?? "")) i = skipSpace(s, i + 5);
  if (s[i] === "<") i = skipSpace(s, pastAngles(s, i));
  if (s[i] !== "(") return false;
  i = skipSpace(s, pastBracket(s, i));
  if (s.startsWith("=>", i)) return true;
  if (s[i] !== ":") return false;
  // What it gives back is written between the brackets and the arrow.
  for (i++; i < s.length; i++) {
    const c = s[i];
    if (c === "=" && s[i + 1] === ">") return true;
    if (c === ";" || c === "," || c === ")" || c === "}" || (c === "=" && s[i + 1] !== ">")) return false;
    if (c === "(" || c === "[" || c === "{") { i = pastBracket(s, i) - 1; }
  }
  return false;
}

/** Past the value or type that starts at `i`: to its `,` or `;`, or the end of the line it is complete on. */
function pastValue(s: string, i: number, end: number): number {
  for (let last = ""; i < end; i++) {
    const c = s[i] ?? "";
    if (c === ";" || c === ",") return i;
    if (c === "}" || c === ")" || c === "]") return i;
    if (c === "{" || c === "(" || c === "[") { i = pastBracket(s, i, end) - 1; last = "}"; continue; }
    if (c === "<" && /[\w$]/.test(last)) { const to = pastAngles(s, i); if (to > i) { i = to - 1; last = "a"; continue; } }
    if (c === "\n") {
      const next = s[skipSpace(s, i)] ?? "";
      if (last && !"=|&,(<:?+-*/.".includes(last) && !(last === ">" && s.slice(0, i).trimEnd().endsWith("=>")) && !"|&?:.=>+*,(".includes(next)) return i;
      continue;
    }
    if (c > " ") last = c;
  }
  return end;
}

function jsMembers(s: string, from: number, end: number, owner: string, body: Body, out: Def[]): void {
  for (let i = from; i < end;) {
    i = skipSpace(s, i);
    if (i >= end) return;
    const c = s[i];
    if (c === ";" || c === ",") { i++; continue; }
    if (c === "@") { i++; while (/[\w$.]/.test(s[i] ?? "")) i++; if (s[i] === "(") i = pastBracket(s, i, end); continue; }
    JS_MEMBER.lastIndex = i;
    const m = JS_MEMBER.exec(s), name = m?.[1];
    if (m && name && JS_MEMBER.lastIndex <= end) {
      const at = m.index + m[0].indexOf(name, m[0].lastIndexOf(" ", m[0].trimEnd().length - name.length - 1) + 1), next = s[JS_MEMBER.lastIndex];
      const call = next === "(" || next === "<" || (next === "=" && body === "class" && isFunction(s, JS_MEMBER.lastIndex + 1));
      if (name !== "constructor") out.push({ name, kind: body === "enum" ? "value" : call ? "method" : "property", from: at, owner });
      i = JS_MEMBER.lastIndex;
      if (next === "<") i = pastAngles(s, i);
      if (s[i] === "(") {
        i = pastBracket(s, i, end);
        // Its body, after what it gives back; one without a body is promised, not written.
        while (i < end && s[i] !== "{" && s[i] !== ";" && s[i] !== "\n" && s[i] !== ",") i = "([".includes(s[i] ?? " ") ? pastBracket(s, i, end) : i + 1;
        const after = s[i] === "\n" ? skipSpace(s, i) : i;
        if (s[after] === "{" && body === "class") i = pastBracket(s, after, end);
        else { if (body === "class") { const d = out.at(-1); if (d && d.name === name) d.weak = true; } i = pastValue(s, i, end); }
        if (s[i] === "{") i = pastBracket(s, i, end);
        continue;
      }
    }
    const to = pastValue(s, i, end);
    i = to > i ? to : i + 1;
  }
}

/** The names a destructuring pattern at `i` makes. */
function patternNames(s: string, i: number): { name: string; from: number }[] {
  const out: { name: string; from: number }[] = [], end = pastBracket(s, i);
  if (end - i > 4_000) return out;
  for (const m of s.slice(i, end).matchAll(/(?<=[{[,:]\s*|\.\.\.)([\w$]+)[ \t\n]*(?=[,=}\]])/g)) if (m[1] && !/^\d/.test(m[1])) out.push({ name: m[1], from: i + m.index });
  return out;
}

/** The next side of a union or a mix of shapes, when one follows the shape that ended at `end`. */
function moreOf(s: string, end: number, h: Holder): Holder | null {
  const i = skipSpace(s, end);
  if (s[i] !== "|" && s[i] !== "&") return null;
  const v = skipSpace(s, i + 1);
  if (s[v] !== "{") return null;
  JS_DECL.lastIndex = v;
  return h;
}

function js(s: string, name: string): Def[] {
  const out: Def[] = [], open: Holder[] = [], jsx = /x$/i.test(name) || /\.(js|mjs)$/i.test(name);
  const block: Holder = { name: "", body: null };
  let next: Holder | null = null, main: string | null = null;
  const fn = (n: string): Kind => (jsx && /^[A-Z]/.test(n) && /[a-z]/.test(n) ? "component" : "function");
  JS_DECL.lastIndex = 0;
  for (let m = JS_DECL.exec(s); m; m = JS_DECL.exec(s)) {
    if (m[0] === "{") {
      const h = next ?? block;
      next = null;
      if (h.body && h.body !== "module") { const end = pastBracket(s, m.index); jsMembers(s, m.index + 1, end - 1, h.name, h.body, out); if (h.body !== "class") { JS_DECL.lastIndex = end; if (h.union) next = moreOf(s, end, h); continue; } }
      open.push(h);
      continue;
    }
    if (m[0] === "}") { open.pop(); continue; }
    // What starts a line at its edge is at the top, whatever a bracket the text left open says.
    const lineAt = s.lastIndexOf("\n", m.index) + 1, whole = s.slice(lineAt, m.index), before = whole.slice(Math.max(whole.lastIndexOf(";"), whole.lastIndexOf("{"), whole.lastIndexOf("}")) + 1);
    if (m.index === lineAt || /^(export|declare|async|abstract|default|\s)+$/.test(before) && /^\S/.test(before)) open.length = 0;
    // `memo(function Card() {})`: a name given inside a value is for the value alone.
    const said = !!m[3] && /[=(,:?&|[]\s*(?:async\s+)?$/.test(before);
    const top = !said && open.every((h) => h.body === "module"), shared = !said && /\bexport\b/.test(before), isMain = /\bexport\s+default\b/.test(before);
    const owner = open.at(-1)?.body === "module" && open.at(-1)?.name ? { owner: open.at(-1)?.name } : {};
    const tags = { ...owner, ...(shared ? { shared } : {}), ...(isMain ? { main: true } : {}), ...(top ? {} : { local: true }) };
    const nameAt = (n: string) => m.index + m[0].lastIndexOf(n);
    if (m[3]) {
      const open = skipSpace(s, JS_DECL.lastIndex), args = s[open] === "<" ? skipSpace(s, pastAngles(s, open)) : open;
      if (s[args] !== "(") continue;
      const after = pastBracket(s, args), ends = s[after] === ":" ? pastValue(s, after + 1, s.length) : after;
      // An overload has no body; a function of an ambient `declare` has none either and is all there is.
      const bodyless = s[after] === ":" ? !s.slice(after, ends).includes("{") && s[skipSpace(s, ends)] !== "{" : s[skipSpace(s, after)] !== "{";
      out.push({ name: m[3], kind: fn(m[3]), from: nameAt(m[3]), ...tags, ...(bodyless && !/\bdeclare\b/.test(before) ? { weak: true } : {}) });
    } else if (m[4]) {
      const n = m[5] ?? "";
      if (!n) { if (!/^(class|interface|enum)$/.test(m[4])) next = { name: "", body: "module" }; else if (m[4] === "class") next = { name: "", body: "class" }; continue; } // declare module "x", a class without a name
      if (n === "extends" || n === "implements") { next = { name: "", body: "class" }; continue; }
      const after = s[skipSpace(s, JS_DECL.lastIndex)] ?? "";
      if (!(after === "{" || after === "<" || /[a-z]/.test(after)) || (after !== "{" && after !== "<" && !/^\s*(extends|implements)\b/.test(s.slice(JS_DECL.lastIndex, JS_DECL.lastIndex + 80)))) continue;
      const body: Body = m[4] === "class" ? "class" : m[4] === "enum" ? "enum" : m[4] === "interface" ? "type" : "module";
      out.push({ name: n, kind: m[4] === "class" ? "class" : body === "module" ? "module" : "type", from: nameAt(n), ...tags });
      next = { name: n, body };
      if (after === "<") JS_DECL.lastIndex = Math.max(JS_DECL.lastIndex, pastAngles(s, skipSpace(s, JS_DECL.lastIndex)));
    } else if (m[7]) {
      out.push({ name: m[7], kind: "type", from: nameAt(m[7]), ...tags });
      let i = skipSpace(s, JS_DECL.lastIndex);
      if (s[i] === "<") i = skipSpace(s, pastAngles(s, i));
      if (s[i] === "=") { let v = skipSpace(s, i + 1); if (s[v] === "|" || s[v] === "&") v = skipSpace(s, v + 1); if (s[v] === "{") { next = { name: m[7], body: "type", union: true }; JS_DECL.lastIndex = v; } }
    } else if (m[8]) {
      let i = JS_DECL.lastIndex;
      const kind: Kind = m[8] === "const" ? "constant" : "variable";
      const first = m[9] ?? "";
      if (first === "{" || first === "[") {
        if (top) for (const p of patternNames(s, i - 1)) out.push({ ...p, kind, ...tags });
        JS_DECL.lastIndex = pastBracket(s, i - 1);
        continue;
      }
      if (!/[=:;,\n]|$/.test(s[skipSpace(s, i)] ?? "")) continue;
      for (let n = first, from = nameAt(first), more = 0; n && more < 40; more++) {
        i = skipSpace(s, i);
        if (s[i] === "!" ) i++;
        const typed = s[i] === ":";
        if (typed) { let j = i + 1; for (; j < s.length; j++) { const c = s[j] ?? ""; if (c === "=" && s[j + 1] === ">") { j++; continue; } if (c === "=" || c === ";" || c === ",") break; if (c === "\n" && !/^[\s|&.]*[|&=]/.test(s.slice(j, j + 60))) break; if ("([{".includes(c)) j = pastBracket(s, j) - 1; else if (c === "<") { const to = pastAngles(s, j); if (to > j) j = to - 1; } } i = j; }
        const value = s[i] === "=" && s[i + 1] !== "=" ? i + 1 : -1, does = value > 0 && isFunction(s, value);
        if (top || does) out.push({ name: n, kind: does ? fn(n) : value > 0 && /^\s*class\b/.test(s.slice(value, value + 20)) ? "class" : kind, from, ...tags });
        const end = value > 0 ? pastValue(s, value, s.length) : i, sibling = s[end] === "," ? /^,\s*([\w$]+)/.exec(s.slice(end, end + 200)) : null;
        if (!sibling?.[1]) break;
        n = sibling[1]; from = end + sibling[0].length - n.length; i = from + n.length;
      }
    } else if (m[10]) out.push({ name: m[10], kind: isFunction(s, JS_DECL.lastIndex) ? "function" : "constant", from: m.index + m[0].indexOf(m[10], m[0].indexOf("exports.") + 8), shared: true });
    else if (m[11] && m[12]) out.push({ name: m[12], kind: isFunction(s, JS_DECL.lastIndex) ? "method" : "property", from: m.index + m[0].indexOf(".prototype.") + 11, owner: m[11] });
  }
  main = /^export\s+default\s+(?:async\s+)?([\w$]+)\s*;?[ \t]*$/m.exec(s)?.[1] ?? null;
  const listed = new Set<string>();
  for (const e of s.matchAll(/^[ \t]*(?:export\s+(?:type\s+)?|module\.exports\s*=\s*)\{([^{}]*)\}(?!\s*from\b)/gm)) for (const p of (e[1] ?? "").split(",")) { const n = /^\s*(?:type\s+)?([\w$]+)/.exec(p)?.[1]; if (n) listed.add(n); }
  if (main || listed.size) for (const d of out) if (!d.owner && !d.local) { if (d.name === main) { d.main = true; d.shared = true; } if (listed.has(d.name)) d.shared = true; }
  return out;
}

// ---------------------------------------------------------------- Python

function py(s: string): Def[] {
  const out: Def[] = [], open: { indent: number; name: string; cls: boolean }[] = [], seen = new Set<string>();
  const add = (d: Def) => { if (d.kind === "function" || d.kind === "method" || d.kind === "class") { out.push(d); return; } const key = `${d.owner ?? ""}.${d.name}`; if (!seen.has(key)) { seen.add(key); out.push(d); } };
  for (const m of s.matchAll(/^([ \t]*)(?:(?:async[ \t]+)?(def|class)[ \t]+([\p{L}_][\p{L}\p{N}_]*)|(self|cls)\.([\p{L}_][\p{L}\p{N}_]*)[ \t]*(?::[^=\n]+)?=(?!=)|([\p{L}_][\p{L}\p{N}_]*)[ \t]*(?::[^=\n(]+(?:=(?!=)|$)|=(?!=))|(?:type[ \t]+)([\p{L}_]\w*)[ \t]*(?:\[[^\]\n]*\])?[ \t]*=)/gmu)) {
    const indent = (m[1] ?? "").replace(/\t/g, "    ").length, word = m[2];
    while (open.length && (open.at(-1)?.indent ?? 0) >= indent) open.pop();
    const holder = open.at(-1);
    if (word && m[3]) {
      const name = m[3], cls = word === "class";
      out.push({ name, kind: cls ? "class" : holder?.cls ? "method" : "function", from: m.index + m[0].length - name.length, ...(holder?.cls ? { owner: holder.name } : holder ? { local: true } : { shared: true }) });
      open.push({ indent, name, cls });
    } else if (m[4] && m[5]) {
      const cls = [...open].reverse().find((o) => o.cls);
      if (cls) add({ name: m[5], kind: "property", from: m.index + (m[1]?.length ?? 0) + m[4].length + 1, owner: cls.name });
    } else {
      const name = m[7] ?? m[6];
      if (!name || (indent && !holder?.cls) || PY_WORDS.has(name)) continue; // in an `if` at the top it is indented too: said by its first line there, or not at all
      add({ name, kind: m[7] ? "type" : holder?.cls ? "property" : /^[A-Z][A-Z\d_]*$/.test(name) ? "constant" : "variable", from: m.index + m[0].indexOf(name, m[1]?.length ?? 0), ...(holder?.cls ? { owner: holder.name } : { shared: true }) });
    }
  }
  return out;
}
const PY_WORDS = new Set(["if", "else", "elif", "while", "for", "with", "try", "except", "finally", "return", "lambda", "print", "assert", "raise", "yield", "match", "case"]);

// ---------------------------------------------------------------- Rust

const RUST_DECL = /[{};]|(?<![\w$.:'])(?:(fn|struct|enum|union|trait|type|mod|const|static)[ \t\n]+(?:mut[ \t]+)?(?:r#)?([A-Za-z_]\w*)|(impl)\b|(macro_rules)![ \t]*([A-Za-z_]\w*))/g;
function rust(s: string): Def[] {
  const out: Def[] = [], open: Holder[] = [], block: Holder = { name: "", body: null };
  let next: Holder | null = null;
  RUST_DECL.lastIndex = 0;
  for (let m = RUST_DECL.exec(s); m; m = RUST_DECL.exec(s)) {
    if (m[0] === ";") { next = null; continue; }
    if (m[0] === "}") { open.pop(); continue; }
    if (m[0] === "{") {
      const h = next ?? block;
      next = null;
      if (h.body === "type" || h.body === "enum") { const end = pastBracket(s, m.index); rustMembers(s, m.index + 1, end - 1, h.name, h.body, out); RUST_DECL.lastIndex = end; continue; }
      open.push(h);
      continue;
    }
    const lineAt = s.lastIndexOf("\n", m.index) + 1, before = s.slice(lineAt, m.index);
    if (/^(?:pub(?:\([^)]*\))?|unsafe|async|const|extern|default|\s)*$/.test(before) && !/^\s/.test(s.slice(lineAt, lineAt + 1))) open.length = 0;
    const holder = open.at(-1), top = open.every((h) => h.body === "module"), member = holder?.body === "class";
    if (m[3]) {
      // `impl<T> Trait for Type<T> where …`: its functions are the type's.
      const brace = s.indexOf("{", m.index), semi = s.indexOf(";", m.index);
      if (brace < 0 || (semi >= 0 && semi < brace) || !(top || !holder)) { if (!/^\s*$/.test(before.replace(/\bunsafe\b/, ""))) continue; }
      let i = skipSpace(s, m.index + 4);
      if (s[i] === "<") i = pastAngles(s, i);
      const head = s.slice(i, brace < 0 ? i : brace).split(/\bwhere\b/)[0] ?? "", target = / for\s+([\s\S]*)/.exec(head)?.[1] ?? head;
      next = { name: /^[\s&]*(?:'\w+\s+)?(?:mut\s+)?(?:dyn\s+)?(?:\w+::)*(\w+)/.exec(target)?.[1] ?? "", body: "class" };
      if (brace > 0) RUST_DECL.lastIndex = brace;
      continue;
    }
    if (m[4] && m[5]) { out.push({ name: m[5], kind: "macro", from: m.index + m[0].length - m[5].length, shared: true }); continue; }
    const word = m[1], name = m[2] ?? "", at = m.index + m[0].length - name.length;
    if (word === "fn" || !name) { if (!name) continue; }
    if (word === "const" && name === "fn") { RUST_DECL.lastIndex = m.index + 6; continue; }
    if (/^(unsafe|async|extern)$/.test(name)) { RUST_DECL.lastIndex = at; continue; }
    if (word === "union" && !/^\s*[<{]/.test(s.slice(at + name.length, at + name.length + 40))) continue;
    if (name === "_") continue;
    const after = s[skipSpace(s, at + name.length)];
    if ((word === "const" || word === "static") && after !== ":") continue; // `*const T`, `const N` of a generic is followed by ":" too, but sits in `<…>`
    if (word === "const" && /[<,]\s*$/.test(s.slice(Math.max(0, m.index - 20), m.index))) continue;
    if (word === "static" && /'$/.test(s.slice(m.index - 1, m.index))) continue;
    if (word === "mod" && after === ";") { out.push({ name, kind: "module", from: at, weak: true, shared: true }); continue; }
    const kind: Kind = word === "fn" ? (member ? "method" : "function") : word === "mod" ? "module" : word === "const" || word === "static" ? "constant" : "type";
    const nested = !top && !member;
    out.push({ name, kind, from: at, ...(holder?.name && !nested ? { owner: holder.name } : {}), ...(nested ? { local: true } : { shared: true }) });
    if (word === "mod") next = { name, body: "module" };
    else if (word === "trait") next = { name, body: "class" };
    else if (word === "struct" || word === "union") next = after === "(" ? null : { name, body: "type" };
    else if (word === "enum") next = { name, body: "enum" };
    else if (word === "fn") {
      // Up to its body, or the `;` of a function a trait only asks for.
      let i = at + name.length;
      for (; i < s.length && s[i] !== "{" && s[i] !== ";"; i++) if (s[i] === "(" || s[i] === "[") i = pastBracket(s, i) - 1;
      if (s[i] === ";") { const d = out.at(-1); if (d) d.weak = true; }
      RUST_DECL.lastIndex = Math.max(RUST_DECL.lastIndex, i);
    } else if (word === "type" || word === "const" || word === "static") {
      let i = at + name.length;
      for (; i < s.length && s[i] !== ";" && s[i] !== "}"; i++) if ("([{".includes(s[i] ?? " ")) i = pastBracket(s, i) - 1;
      RUST_DECL.lastIndex = i;
    }
  }
  return out;
}
function rustMembers(s: string, from: number, end: number, owner: string, body: Body, out: Def[]): void {
  for (let i = from; i < end;) {
    i = skipSpace(s, i);
    if (s[i] === "#") { i = pastBracket(s, i + 1, end); continue; }
    if (s[i] === ",") { i++; continue; }
    const m = /^(?:pub(?:\([^)]*\))?\s+)?(?:r#)?([A-Za-z_]\w*)/.exec(s.slice(i, Math.min(end, i + 200)));
    if (m?.[1]) out.push({ name: m[1], kind: body === "enum" ? "value" : "property", from: i + m[0].length - m[1].length, owner });
    for (; i < end && s[i] !== ","; i++) if ("([{".includes(s[i] ?? " ")) i = pastBracket(s, i, end) - 1; else if (s[i] === "<") i = Math.max(i, pastAngles(s, i) - 1);
    i++;
  }
}

// ---------------------------------------------------------------- Go

const GO_NAME = String.raw`[\p{L}_][\p{L}\p{N}_]*`;
const GO_DECL = new RegExp(String.raw`^(?:func[ \t]*(?:\(([^)]*)\)[ \t]*)?(${GO_NAME})[ \t]*[([]|type[ \t]+(${GO_NAME})|(?:const|var)[ \t]+(${GO_NAME}(?:[ \t]*,[ \t]*${GO_NAME})*)|(type|const|var)[ \t]*\()`, "gmu");
function go(s: string): Def[] {
  const out: Def[] = [];
  const own = (name: string): { shared?: boolean } => (/^\p{Lu}/u.test(name) ? { shared: true } : {});
  const typeBody = (name: string, at: number): void => {
    const m = /^(?:\[[^\]\n]*\])?[ \t]*=?[ \t]*(struct|interface)[ \t]*\{/.exec(s.slice(at, at + 300));
    if (!m) return;
    const open = at + m[0].length - 1, end = pastBracket(s, open);
    for (let i = open + 1; i < end - 1;) {
      const nl = s.indexOf("\n", i), to = nl < 0 || nl > end - 1 ? end - 1 : nl, line = s.slice(i, to);
      const f = m[1] === "struct" ? new RegExp(String.raw`^\s*(${GO_NAME}(?:[ \t]*,[ \t]*${GO_NAME})*)[ \t]+[^\s=]`, "u").exec(line) : new RegExp(String.raw`^\s*(${GO_NAME})[ \t]*\(`, "u").exec(line);
      if (f?.[1]) for (const n of f[1].matchAll(new RegExp(GO_NAME, "gu"))) out.push({ name: n[0], kind: m[1] === "struct" ? "property" : "method", from: i + line.indexOf(f[1]) + n.index, owner: name, ...own(n[0]), ...(m[1] === "interface" ? { weak: true } : {}) });
      const brace = line.search(/[{(]/);
      i = brace >= 0 ? Math.max(to, pastBracket(s, i + brace, end)) : to;
      i++;
    }
  };
  for (const m of s.matchAll(GO_DECL)) {
    const func = m[2], type = m[3], names = m[4];
    if (func) {
      const owner = new RegExp(String.raw`\*?[ \t]*(${GO_NAME})(?:\[[^\]]*\])?[ \t]*$`, "u").exec(m[1] ?? "")?.[1];
      out.push({ name: func, kind: owner ? "method" : "function", from: m.index + m[0].length - 1 - (m[0].slice(0, -1).length - m[0].slice(0, -1).trimEnd().length) - func.length, ...(owner ? { owner } : {}), ...own(func) });
    } else if (type) { const from = m.index + m[0].length - type.length; out.push({ name: type, kind: "type", from, ...own(type) }); typeBody(type, from + type.length); }
    else if (names) { const at = m.index + m[0].length - names.length; for (const n of names.matchAll(new RegExp(GO_NAME, "gu"))) if (n[0] !== "_") out.push({ name: n[0], kind: m[0].startsWith("const") ? "constant" : "variable", from: at + n.index, ...own(n[0]) }); }
    else {
      const open = m.index + m[0].length - 1, end = pastBracket(s, open);
      // Only what stands at the bracket's own depth is a name being given.
      for (let i = open + 1; i < end - 1;) {
        const nl = s.indexOf("\n", i), to = nl < 0 || nl > end - 1 ? end - 1 : nl, line = s.slice(i, to), f = new RegExp(String.raw`^\s*(${GO_NAME}(?:[ \t]*,[ \t]*${GO_NAME})*)`, "u").exec(line);
        if (f?.[1]) for (const n of f[1].matchAll(new RegExp(GO_NAME, "gu"))) {
          if (n[0] === "_") continue;
          const from = i + line.indexOf(f[1]) + n.index;
          out.push({ name: n[0], kind: m[5] === "type" ? "type" : m[5] === "const" ? "constant" : "variable", from, ...own(n[0]) });
          if (m[5] === "type") typeBody(n[0], from + n[0].length);
        }
        const brace = line.search(/[{(]/);
        i = (brace >= 0 ? Math.max(to, pastBracket(s, i + brace, end)) : to) + 1;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- Java, C and C++

/** One statement of a body: its words up to the sign that ends them, and the block that follows, if one does. */
interface Statement { from: number; to: number; sign: string; body?: [number, number] }
function* statements(s: string, from: number, end: number): Generator<Statement> {
  let start = skipSpace(s, from);
  for (let i = start; i < end; i++) {
    const c = s[i];
    if (c === "(" || c === "[") { i = pastBracket(s, i, end) - 1; continue; }
    if (c === ";") { yield { from: start, to: i, sign: ";" }; start = skipSpace(s, i + 1); i = start - 1; continue; }
    if (c === "=" && s[i + 1] !== "=" && !/operator\s*$/.test(s.slice(Math.max(start, i - 12), i))) {
      yield { from: start, to: i, sign: "=" };
      for (; i < end && s[i] !== ";"; i++) if ("([{".includes(s[i] ?? " ")) i = pastBracket(s, i, end) - 1;
      start = skipSpace(s, i + 1); i = start - 1;
      continue;
    }
    if (c === "{") {
      const past = pastBracket(s, i, end);
      yield { from: start, to: i, sign: "{", body: [i + 1, past - 1] };
      start = skipSpace(s, past); i = start - 1;
      continue;
    }
    if (c === "}") { start = skipSpace(s, i + 1); i = start - 1; }
  }
}
const lastName = (head: string): { name: string; at: number } | null => { const m = /([A-Za-z_$][\w$]*)\s*(?:\[[^\]]*\]\s*)*$/.exec(head); return m?.[1] ? { name: m[1], at: m.index } : null; };
/** The names of `Type a, *b[2], c`: the last word of each piece between its own commas; the first must have a type before it. */
function named(head: string): { name: string; at: number }[] {
  const out: { name: string; at: number }[] = [];
  let from = 0;
  for (let i = 0; i <= head.length; i++) {
    const c = head[i];
    if (c === "(" || c === "[") { i = pastBracket(head, i) - 1; continue; }
    if (c === "<") { i = Math.max(i, pastAngles(head, i) - 1); continue; }
    if (c !== "," && c !== undefined) continue;
    const part = head.slice(from, i), n = lastName(part);
    if (!n || (from === 0 && !/[\w>*&\]]\s*[*&\s]$/.test(part.slice(0, n.at)))) return out;
    out.push({ name: n.name, at: from + n.at });
    from = i + 1;
  }
  return out;
}
/** The first `(` that is not inside `<…>` or an annotation's own. */
function callAt(head: string): number {
  for (let i = 0; i < head.length; i++) {
    if (head[i] === "@") { const m = /^@[\w.]+\s*/.exec(head.slice(i)); i += (m?.[0].length ?? 1) - 1; if (head[i + 1] === "(") i = pastBracket(head, i + 1) - 1; }
    else if (head[i] === "<") i = Math.max(i, pastAngles(head, i) - 1);
    else if (head[i] === "(") return i;
  }
  return -1;
}

function java(s: string, from: number, end: number, owner: string | undefined, out: Def[]): void {
  for (const st of statements(s, from, end)) {
    const head = s.slice(st.from, st.to), type = /(?:^|[\s)])(class|interface|enum|record|@interface)\s+([A-Za-z_$][\w$]*)/.exec(head);
    const hidden = /\bprivate\b/.test(head) ? {} : { shared: true };
    if (type?.[2] && st.body) {
      const name = type[2], at = st.from + type.index + type[0].length - name.length;
      out.push({ name, kind: type[1] === "class" || type[1] === "record" ? "class" : "type", from: at, ...(owner ? { owner } : {}), ...hidden });
      let [a] = st.body;
      if (type[1] === "enum") {
        // Its values come first, up to a ";".
        for (; a < st.body[1];) {
          a = skipSpace(s, a);
          if (s[a] === "@") { a++; while (/[\w.]/.test(s[a] ?? "")) a++; if (s[a] === "(") a = pastBracket(s, a); continue; }
          const m = /^[A-Za-z_$][\w$]*/.exec(s.slice(a, a + 120));
          if (!m) break;
          out.push({ name: m[0], kind: "value", from: a, owner: name, shared: true });
          for (a += m[0].length; a < st.body[1] && s[a] !== "," && s[a] !== ";"; a++) if ("([{".includes(s[a] ?? " ")) a = pastBracket(s, a) - 1;
          if (s[a++] === ";") break;
        }
      }
      java(s, a, st.body[1], name, out);
      continue;
    }
    if (!owner || /^\s*(package|import|return|throw|static\s*$)/.test(head)) continue;
    const call = callAt(head);
    if (call < 0) { for (const n of named(head)) out.push({ name: n.name, kind: "property", from: st.from + n.at, owner, ...hidden }); continue; }
    const n = lastName(head.slice(0, call));
    if (!n || n.name === owner || st.sign === "=" || !/[\w>\]]\s+$/.test(head.slice(0, n.at))) continue; // a constructor, or no type before it
    out.push({ name: n.name, kind: "method", from: st.from + n.at, owner, ...hidden, ...(st.body ? {} : { weak: true }) });
  }
}

const C_NOT_NAMES = new Set(["if", "for", "while", "switch", "return", "sizeof", "else", "do", "case", "const", "override", "final", "noexcept", "defined", "alignas", "decltype", "__attribute__", "__declspec", "operator", "delete", "new", "throw", "static_assert", "_Static_assert"]);
function cLike(s: string, from: number, end: number, owner: string | undefined, out: Def[]): void {
  const inOwner = owner ? { owner } : {};
  for (const st of statements(s, from, end)) {
    // A macro on a line of its own has no ";": what follows it is the statement.
    let { from: at } = st;
    for (let m = /^\s*(?:#[^\n]*(?:\n|$)|(?:public|private|protected|signals|slots)\s*:(?!:)|[A-Z][A-Z\d_]{3,}(?:\([^()\n]*\))?[ \t]*\n)/.exec(s.slice(at, st.to)); m; m = /^\s*(?:#[^\n]*(?:\n|$)|(?:public|private|protected|signals|slots)\s*:(?!:)|[A-Z][A-Z\d_]{3,}(?:\([^()\n]*\))?[ \t]*\n)/.exec(s.slice(at, st.to))) at += m[0].length;
    let head = s.slice(at, st.to);
    const template = /^\s*template\s*</.exec(head);
    if (template) { const past = pastAngles(s, at + template[0].length - 1); at = past; head = s.slice(at, st.to); }
    if (/^\s*(using|friend|return|goto|break|static_assert)\b/.test(head)) {
      const alias = st.sign === "=" ? /^\s*using\s+([A-Za-z_]\w*)\s*$/.exec(head) : null;
      if (alias?.[1]) out.push({ name: alias[1], kind: "type", from: at + head.indexOf(alias[1], head.indexOf("using") + 5), ...inOwner, shared: true });
      continue;
    }
    const space = /^\s*(?:inline\s+)?namespace\s+([\w:]+)\s*$/.exec(head);
    if (st.body && (space || /^\s*(?:inline\s+)?namespace\s*$|^\s*extern\s*"[^"]*"\s*$/.test(head))) { if (space?.[1]) out.push({ name: space[1], kind: "module", from: at + head.indexOf(space[1], head.indexOf("namespace") + 9), shared: true, weak: true }); cLike(s, st.body[0], st.body[1], owner, out); continue; }
    const type = /^\s*(typedef\s+)?(?:static\s+|const\s+)*(struct|class|union|enum(?:\s+(?:class|struct))?)\b(?:\s+[A-Z_]+(?=\s+\w)|\s*\[\[[^\]]*\]\])*\s*([A-Za-z_]\w*)?\s*(?:final\s*)?(?::(?!:)[\s\S]*)?$/.exec(head);
    if (type && st.body) {
      let name = type[3];
      if (name) out.push({ name, kind: type[2] === "class" ? "class" : "type", from: at + head.indexOf(name, head.indexOf(type[2] ?? "") + (type[2]?.length ?? 0)), ...inOwner, shared: true });
      const tail = /^\s*\**\s*([A-Za-z_]\w*)/.exec(s.slice(st.body[1] + 1, st.body[1] + 200));
      if (type[1] && tail?.[1]) { if (tail[1] !== name) out.push({ name: tail[1], kind: "type", from: st.body[1] + 1 + tail[0].length - tail[1].length, shared: true }); name ??= tail[1]; }
      if (type[2]?.startsWith("enum")) {
        for (let i = st.body[0]; i < st.body[1];) { i = skipSpace(s, i); const m = /^[A-Za-z_]\w*/.exec(s.slice(i, i + 160)); if (m) out.push({ name: m[0], kind: "value", from: i, ...(name ? { owner: name } : {}), shared: true }); for (; i < st.body[1] && s[i] !== ","; i++) if ("([{".includes(s[i] ?? " ")) i = pastBracket(s, i) - 1; i++; }
      } else cLike(s, st.body[0], st.body[1], name ?? owner, out);
      continue;
    }
    if (/^\s*typedef\b/.test(head)) { const n = /\(\s*\*\s*([A-Za-z_]\w*)\s*\)/.exec(head), last = n?.[1] ? { name: n[1], at: head.indexOf(n[1], n.index) } : lastName(head); if (last && st.sign === ";") out.push({ name: last.name, kind: "type", from: at + last.at, shared: true }); continue; }
    if (/^\s*(struct|class|union|enum)\s+[\w\s]*$/.test(head) && !/^\s*(struct|class|union|enum)\s+\w+\s+\w+/.test(head)) continue; // said to exist, written elsewhere
    const call = callAt(head);
    if (call >= 0) {
      const m = /((?:[A-Za-z_]\w*(?:<[^<>]*>)?\s*::\s*)*)(~?[A-Za-z_]\w*)\s*$/.exec(head.slice(0, call));
      if (!m?.[2] || C_NOT_NAMES.has(m[2]) || m[2][0] === "~") continue;
      const held = /([A-Za-z_]\w*)(?:<[^<>]*>)?\s*::\s*$/.exec(m[1] ?? "")?.[1] ?? owner, typed = /[\w>*&\]]\s*[*&\s]$/.test(head.slice(0, m.index));
      if (!typed) continue; // a constructor, or a macro's call
      if (st.sign !== "{" && /^\s*\(\s*(?:["'\d&*]|\w+\s*[.()])/.test(head.slice(call))) continue; // `Type name(value);`
      out.push({ name: m[2], kind: held ? "method" : "function", from: at + m.index + m[0].indexOf(m[2], m[1]?.length ?? 0), ...(held ? { owner: held } : {}), ...(/\bstatic\b/.test(head) && !held ? {} : { shared: true }), ...(st.body ? {} : { weak: true }) });
      continue;
    }
    if (st.sign === "{") continue;
    for (const n of named(head)) if (!C_NOT_NAMES.has(n.name)) out.push({ name: n.name, kind: owner ? "property" : /\b(const|constexpr)\b/.test(head) ? "constant" : "variable", from: at + n.at, ...inOwner, shared: true, ...(/\bextern\b/.test(head) ? { weak: true } : {}) });
  }
}
function c(s: string): Def[] {
  const out: Def[] = [];
  for (const m of s.matchAll(/^[ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w*)/gm)) if (m[1] && !/_H_*$|_HPP_*$|_INCLUDED_*$/.test(m[1])) out.push({ name: m[1], kind: "macro", from: m.index + m[0].length - m[1].length, shared: true });
  // What the preprocessor reads is not the language's: blanked, with the lines a macro runs on over.
  cLike(s.replace(/^[ \t]*#(?:[^\\\n]|\\[\s\S])*/gm, (x) => x.replace(/[^\n]/g, " ")), 0, s.length, undefined, out);
  return out;
}

// ---------------------------------------------------------------- CSS

function css(s: string): Def[] {
  const out: Def[] = [], CSS = /([^{};]*)([{};])/g;
  for (let m = CSS.exec(s); m; m = CSS.exec(s)) {
    const words = m[1] ?? "", own = /^\s*(--[\w-]+|[$@][\w-]+)\s*:/.exec(words);
    if (own?.[1] && !/^@(media|supports|include|page|layer|container)$/.test(own[1])) { out.push({ name: own[1], kind: own[1].startsWith("--") ? "property" : "variable", from: m.index + own[0].indexOf(own[1]), shared: true }); if (m[2] !== "{") continue; }
    if (m[2] !== "{") continue;
    const at = /^\s*@(?:-\w+-)?(keyframes|mixin|property|function|counter-style|layer|container)\s+(--[\w-]+|[\w-]+)/.exec(words);
    if (at?.[2]) { if (at[1] !== "layer" && at[1] !== "container") out.push({ name: at[2], kind: at[1] === "property" ? "property" : "selector", from: m.index + at[0].length - at[2].length, shared: true }); continue; }
    if (/^\s*@(?!at-root|nest)/.test(words)) continue;
    const seen = new Set<string>();
    let from = m.index;
    for (const part of words.split(",")) {
      const names = [...part.matchAll(/([.#])(-?[_a-zA-Z\u00a0-\uffff][\w\u00a0-\uffff-]*)/g)], last = Math.max(...[...part.trimEnd().matchAll(/[\s>+~](?![^([]*[)\]])/g)].map((x) => x.index), -1);
      for (const n of names) {
        const name = n[0], alone = part.trim() === name;
        if (seen.has(name)) continue;
        seen.add(name);
        // The rule that is for the name itself comes before one that styles it somewhere, and that before one that only passes by it.
        out.push({ name, kind: "selector", from: from + n.index, shared: true, ...(alone ? { main: true } : n.index > last ? {} : { weak: true }) });
      }
      from += part.length + 1;
    }
  }
  return out;
}

// ---------------------------------------------------------------- all of them

/** The definitions in `text`, in the file's order. `masked`: `mask(text, family)` when the caller has it already. */
export function defsIn(path: string, text: string, masked?: string): Def[] {
  const family = familyOf(path), name = path.slice(path.lastIndexOf("/") + 1);
  if (!family) return [];
  if (family === "md") return partsOf(text, name.replace(/\.mdx$/i, ".md")).map((p) => ({ name: p.name, kind: "heading" as const, from: p.from, shared: true }));
  const s = masked ?? mask(text, family, name);
  switch (family) {
    case "js": return js(s, name);
    case "py": return py(s);
    case "rust": return rust(s);
    case "go": return go(s);
    case "java": { const out: Def[] = []; java(s, 0, s.length, undefined, out); return out; }
    case "c": return c(s);
    case "css": return css(s);
  }
}

/** Written by a program, or packed for one: nobody reads or edits its names. */
export function isMade(path: string, text: string): boolean {
  if (/\.min\.[cm]?(js|css)$|[.-]bundle\.js$/i.test(path)) return true;
  if (/^[^\n]*(?:@generated\b|DO NOT EDIT\b)|^(?:.*\n){0,5}(?:\/\/|#|\/\*|\s\*).*(?:@generated\b|\bgenerated by\b.*\bdo not (?:edit|modify)\b|DO NOT EDIT\b)/i.test(text.slice(0, 600))) return true;
  if (text.length < 5_000) return false;
  let lines = 1;
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) lines++;
  return text.length / lines > 400;
}
