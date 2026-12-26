// "Go to a part of the file" (Labs): the parts of a file a person would name: headings, functions, classes and types,
// selectors, keys, columns. Read from the text, or from the syntax tree CodeMirror already has for the languages it colours.
// No imports, so it is unit-tested alone.

export interface Part {
  name: string;
  /** Where its name is in the text. */
  from: number;
  /** Where the part starts: what the caret must have passed to be "in" it. */
  start: number;
  /** Where it ends, where the syntax tree says so (code, CSS and JSON). */
  to?: number;
  depth: number;
  /** 1-based. */
  line: number;
}
type Found = Omit<Part, "line">;

/** What is read of a Lezer syntax tree; CodeMirror's own trees fit it. */
export interface Node { readonly name: string; readonly from: number; readonly to: number; readonly firstChild: Node | null; readonly nextSibling: Node | null }
export interface Tree { readonly topNode: Node }

export type PartKind = "heading" | "code" | "selector" | "key" | "column";
interface Rule { kind: PartKind; tree?: "code" | "css" | "json"; read?: (text: string) => Found[] }

/** The words for the parts of a file, for the field and for a file without any. */
export const KIND_WORDS: Record<PartKind, { one: string; many: string }> = {
  heading: { one: "heading", many: "headings" },
  code: { one: "function or type", many: "functions or types" },
  selector: { one: "selector", many: "selectors" },
  key: { one: "key", many: "keys" },
  column: { one: "column", many: "columns" },
};

const MAX_NAME = 120;
const tidy = (s: string): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > MAX_NAME ? `${t.slice(0, MAX_NAME)}…` : t; };

// ---------------------------------------------------------------- from the text

/** Every line with where it starts. */
function* lines(text: string): Generator<{ s: string; at: number }> {
  for (let at = 0; at <= text.length;) { const nl = text.indexOf("\n", at), end = nl < 0 ? text.length : nl; yield { s: text.slice(at, text.charCodeAt(end - 1) === 13 && end > at ? end - 1 : end), at }; if (nl < 0) return; at = nl + 1; }
}

/** A heading as it reads: without its marks, link addresses and code ticks. */
const headingText = (s: string): string => tidy(s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*]|(?<!\w)__?|__?(?!\w)|~~/g, ""));

function markdown(text: string): Found[] {
  const found: { name: string; from: number; start: number; level: number }[] = [];
  let fence = "", before: { s: string; at: number } | null = null, first = true, front = false;
  for (const { s, at } of lines(text)) {
    if (first) { first = false; if (s.trim() === "---") { front = true; continue; } }
    if (front) { if (/^(---|\.\.\.)\s*$/.test(s)) front = false; continue; }
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(s)?.[1];
    if (fence) { if (mark && mark[0] === fence[0] && mark.length >= fence.length && s.trim() === mark) fence = ""; continue; }
    if (mark) { fence = mark; before = null; continue; }
    const m = /^( {0,3})(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(s);
    if (m) { const name = headingText(m[3] ?? ""); if (name) found.push({ name, from: at + (m[1]?.length ?? 0), start: at, level: (m[2] ?? "#").length }); before = null; continue; }
    const under = /^ {0,3}(=+|-+)[ \t]*$/.exec(s)?.[1];
    if (under && before) { const name = headingText(before.s); if (name) found.push({ name, from: before.at, start: before.at, level: under[0] === "=" ? 1 : 2 }); before = null; continue; }
    // A line under which "---" makes a heading: plain text, not a list, a quote, a table or code.
    before = /\S/.test(s) && !/^(\s*([-*+>|]|\d+[.)])(\s|$)| {4}|\t)/.test(s) ? { s, at } : null;
  }
  const top = Math.min(...found.map((f) => f.level));
  return found.map(({ level, ...f }) => ({ ...f, depth: level - top }));
}

/** The text with the insides of comments and strings blanked, every position kept. */
const blank = (text: string, what: RegExp): string => text.replace(what, (s) => s.replace(/[^\n]/g, " "));

function python(text: string): Found[] {
  const clean = blank(text, /("""|''')[\s\S]*?(\1|$)|#[^\n]*/g), out: Found[] = [], open: number[] = [];
  for (const m of clean.matchAll(/^([ \t]*)(?:async[ \t]+def|def|class)[ \t]+([\p{L}_][\p{L}\p{N}_]*)/gmu)) {
    const indent = (m[1] ?? "").replace(/\t/g, "    ").length, name = m[2] ?? "";
    while (open.length && (open.at(-1) ?? 0) >= indent) open.pop();
    out.push({ name, from: m.index + m[0].length - name.length, start: m.index, depth: open.length });
    open.push(indent);
  }
  return out;
}

function go(text: string): Found[] {
  const clean = blank(text, /`[^`]*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g), out: Found[] = [];
  for (const m of clean.matchAll(/^func[ \t]*(?:\(([^)]*)\)[ \t]*)?([\p{L}_][\p{L}\p{N}_]*)|^type[ \t]+([\p{L}_][\p{L}\p{N}_]*)|^type[ \t]*\(([\s\S]*?)^\)/gmu)) {
    const name = m[2] ?? m[3];
    if (name) {
      const owner = /\*?[ \t]*([\p{L}_][\p{L}\p{N}_]*)(?:\[[^\]]*\])?[ \t]*$/u.exec(m[1] ?? "")?.[1];
      out.push({ name: owner ? `${owner}.${name}` : name, from: m.index + m[0].length - name.length, start: m.index, depth: 0 });
      continue;
    }
    const body = m[4] ?? "", at = m.index + m[0].indexOf("(") + 1;
    for (const t of body.matchAll(/^(?:\t| {1,8})([\p{L}_][\p{L}\p{N}_]*)[ \t]*(?:\[[^\]]*\][ \t]*)?=?[ \t]*[\p{L}*[]/gmu)) out.push({ name: t[1] ?? "", from: at + t.index + t[0].indexOf(t[1] ?? ""), start: at + t.index, depth: 0 });
  }
  return out;
}

const unquote = (s: string): string => { const t = s.trim(); return /^(["']).*\1$/.test(t) && t.length > 1 ? t.slice(1, -1) : t; };

function yaml(text: string): Found[] {
  const out: Found[] = [];
  // Only a line that starts at the edge can be a top key; what is folded, listed or nested under one is indented.
  for (const { s, at } of lines(text)) {
    const m = /^("[^"]*"|'[^']*'|[^\s#\-?:,[\]{}&*!|>%@`"'][^#]*?|[-?:][^\s#][^#]*?)[ \t]*:(?:\s|$)/.exec(s);
    if (m?.[1]) out.push({ name: tidy(unquote(m[1])), from: at, start: at, depth: 0 });
  }
  return out;
}

function toml(text: string): Found[] {
  const clean = blank(text, /("""|''')[\s\S]*?(\1|$)/g), out: Found[] = [], seen = new Set<string>();
  let inTable = false;
  for (const { s, at } of lines(clean)) {
    const table = /^[ \t]*(\[\[?)[ \t]*([^\]]+?)[ \t]*\]\]?[ \t]*(#.*)?$/.exec(s);
    if (table?.[2]) {
      inTable = true;
      const name = table[2], dot = name.lastIndexOf("."), parent = dot > 0 ? name.slice(0, dot) : "";
      out.push({ name, from: at + s.indexOf("["), start: at, depth: parent && seen.has(parent) ? name.split(".").length - 1 : 0 });
      seen.add(name);
      continue;
    }
    const key = inTable ? null : /^[ \t]*("[^"]*"|'[^']*'|[\w.-]+)[ \t]*=/.exec(s);
    if (key?.[1]) out.push({ name: unquote(key[1]), from: at + s.indexOf(key[1]), start: at, depth: 0 });
  }
  return out;
}

function html(text: string): Found[] {
  const clean = blank(text, /<!--[\s\S]*?-->/g), found: { name: string; from: number; level: number }[] = [];
  for (const m of clean.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi)) { const name = tidy((m[2] ?? "").replace(/<[^>]*>/g, "")); if (name) found.push({ name, from: m.index, level: Number(m[1]) }); }
  const top = Math.min(...found.map((f) => f.level));
  return found.map((f) => ({ name: f.name, from: f.from, start: f.from, depth: f.level - top }));
}

/** The names in the first row of a table, whatever separates them. */
function columns(text: string, tab: boolean): Found[] {
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0, cells: { from: number; to: number }[] = [];
  const split = (d: string): { from: number; to: number }[] => {
    const out: { from: number; to: number }[] = [];
    let from = start, quoted = false;
    for (let i = start; i <= text.length; i++) {
      const ch = text[i];
      if (ch === '"') { quoted = !quoted; continue; }
      const end = ch === undefined || (!quoted && (ch === "\n" || ch === "\r"));
      if (!end && (quoted || ch !== d)) continue;
      out.push({ from, to: i });
      from = i + 1;
      if (end) break;
    }
    return out;
  };
  for (const d of tab ? ["\t"] : [",", ";", "\t", "|"]) { const got = split(d); if (got.length > cells.length) cells.splice(0, cells.length, ...got); }
  if (cells.length === 1 && cells[0]?.from === cells[0]?.to) return [];
  return cells.map((c, i) => {
    const raw = text.slice(c.from, c.to), quoted = raw.startsWith('"');
    return { name: tidy(quoted ? raw.replace(/^"|"$/g, "").replaceAll('""', '"') : raw) || `Column ${i + 1}`, from: c.from + (quoted ? 1 : 0), start: c.from, depth: 0 };
  });
}

// ---------------------------------------------------------------- from the syntax tree

const children = (n: Node): Node[] => { const out: Node[] = []; for (let c = n.firstChild; c; c = c.nextSibling) out.push(c); return out; };
const FN = new Set(["ArrowFunction", "FunctionExpression", "ClassExpression"]);
const JS = new Set(["FunctionDeclaration", "ClassDeclaration", "InterfaceDeclaration", "TypeAliasDeclaration", "EnumDeclaration", "NamespaceDeclaration", "MethodDeclaration"]);
const RUST = new Set(["FunctionItem", "StructItem", "EnumItem", "UnionItem", "TraitItem", "TypeItem", "ModItem", "MacroDefinition"]);
const NAME = new Set(["VariableDefinition", "TypeDefinition", "PropertyDefinition", "PrivatePropertyDefinition", "BoundIdentifier", "TypeIdentifier", "Identifier", "String"]);
/** `const X = () => …`, and the calls that hand a function back (`memo(() => …)`). */
const makesFunction = (text: string, value: Node | undefined): boolean => {
  if (!value) return false;
  if (FN.has(value.name)) return true;
  const [callee, args] = value.name === "CallExpression" ? children(value) : [];
  return !!callee && !!args && /^(React\.)?(memo|forwardRef|useCallback)$/.test(text.slice(callee.from, callee.to)) && children(args).some((a) => FN.has(a.name));
};

function code(text: string, root: Node): Found[] {
  const out: Found[] = [];
  const walk = (n: Node, depth: number): void => {
    for (const c of children(n)) {
      const kids = children(c);
      let at: Node | undefined, name = "";
      if (JS.has(c.name) || RUST.has(c.name)) {
        at = kids.find((k) => NAME.has(k.name));
        // `export default function () {}` has no name of its own, and TypeScript's overloads and abstract members are parts too.
        name = at ? text.slice(at.from, at.to) : n.name === "ExportDeclaration" ? "default" : "";
      } else if (c.name === "PropertyDeclaration") {
        if (makesFunction(text, kids.at(-1)?.name === ";" ? kids.at(-2) : kids.at(-1))) at = kids.find((k) => NAME.has(k.name));
        if (at) name = text.slice(at.from, at.to);
      } else if (c.name === "ImplItem") {
        const body = kids.find((k) => k.name === "DeclarationList"), where = kids.find((k) => k.name === "WhereClause");
        name = tidy(text.slice(c.from, where?.from ?? body?.from ?? c.to));
      } else if (c.name === "VariableDeclaration") {
        // One statement can hold several: `const a = () => 1, b = () => 2`.
        kids.forEach((k, i) => {
          if (k.name !== "VariableDefinition") return;
          let j = i + 1;
          while (kids[j]?.name === "TypeAnnotation") j++;
          const value = kids[j]?.name === "Equals" ? kids[j + 1] : undefined;
          if (value && makesFunction(text, value)) { out.push({ name: text.slice(k.from, k.to), from: k.from, start: k.from === kids[1]?.from ? c.from : k.from, to: value.to, depth }); walk(value, depth + 1); }
          else if (value) walk(value, depth);
        });
        continue;
      }
      if (name) { out.push({ name: tidy(name), from: at?.from ?? c.from, start: c.from, to: c.to, depth }); walk(c, depth + 1); }
      else walk(c, depth);
    }
  };
  walk(root, 0);
  return out;
}

function css(text: string, root: Node): Found[] {
  const out: Found[] = [];
  const walk = (n: Node, depth: number): void => {
    for (const c of children(n)) {
      if (!/^(RuleSet|MediaStatement|SupportsStatement|KeyframesStatement|AtRule|ScopeStatement|ContainerStatement)$/.test(c.name)) { if (c.name === "Block") walk(c, depth); continue; }
      const body = children(c).find((k) => k.name === "Block" || k.name === "KeyframeList");
      if (!body) continue; // `@layer a, b;` and `@import` name nothing to go to
      const name = tidy(text.slice(c.from, body.from).replace(/\/\*[\s\S]*?\*\//g, " "));
      if (name) out.push({ name, from: c.from, start: c.from, to: c.to, depth });
      if (body.name === "Block") walk(body, depth + 1);
    }
  };
  walk(root, 0);
  return out;
}

function json(text: string, root: Node): Found[] {
  const top = children(root).find((c) => c.name === "Object");
  if (!top) return [];
  return children(top).filter((c) => c.name === "Property").flatMap((p) => {
    const key = children(p).find((k) => k.name === "PropertyName");
    return key ? [{ name: tidy(unquote(text.slice(key.from, key.to))) || '""', from: key.from, start: p.from, to: p.to, depth: 0 }] : [];
  });
}

// ---------------------------------------------------------------- which way for which file

/** How the parts of a file named `name` are found, or null for a kind of file that has none to list. */
export function partRule(name: string): Rule | null {
  switch (/\.([^./\\]+)$/.exec(name)?.[1]?.toLowerCase()) {
    case "md": case "markdown": case "mdx": return { kind: "heading", read: markdown };
    case "html": case "htm": return { kind: "heading", read: html };
    case "js": case "mjs": case "cjs": case "jsx": case "ts": case "mts": case "cts": case "tsx": case "rs": return { kind: "code", tree: "code" };
    case "py": case "pyi": return { kind: "code", read: python };
    case "go": return { kind: "code", read: go };
    case "css": return { kind: "selector", tree: "css" };
    case "json": case "jsonc": case "webmanifest": return { kind: "key", tree: "json" };
    case "yaml": case "yml": return { kind: "key", read: yaml };
    case "toml": return { kind: "key", read: toml };
    case "csv": return { kind: "column", read: (t) => columns(t, false) };
    case "tsv": return { kind: "column", read: (t) => columns(t, true) };
    default: return null;
  }
}

/** The parts of `text`, in the file's order. `tree`: the syntax tree, for the files whose rule asks for one. */
export function partsOf(text: string, name: string, tree?: Tree | null): Part[] {
  const rule = partRule(name);
  if (!rule) return [];
  const found = rule.read ? rule.read(text) : !tree ? [] : rule.tree === "code" ? code(text, tree.topNode) : rule.tree === "css" ? css(text, tree.topNode) : json(text, tree.topNode);
  // A part begins with its line, so a caret in the indent before `def` is already in it.
  for (const f of found) { const edge = text.lastIndexOf("\n", f.start - 1) + 1; if (f.start > 0 && !text.slice(edge, f.start).trim()) f.start = edge; }
  found.sort((a, b) => a.start - b.start || a.from - b.from);
  let line = 1, p = 0;
  return found.map((f) => {
    for (let nl = text.indexOf("\n", p); nl >= 0 && nl < f.from; nl = text.indexOf("\n", p)) { line++; p = nl + 1; }
    return { ...f, line };
  });
}

/** The part the position is in: the last one that starts at or before it, or -1. */
export function partAt(parts: readonly Part[], pos: number): number {
  let at = -1;
  for (let i = 0; i < parts.length; i++) { if ((parts[i]?.start ?? Infinity) > pos) break; at = i; }
  return at;
}

/** The part each one sits in (-1 for the outermost), for a filtered list that has lost its indents. */
export function parents(parts: readonly Part[]): number[] {
  const open: number[] = [];
  return parts.map((p, i) => {
    while (open.length && (parts[open.at(-1) ?? 0]?.depth ?? 0) >= p.depth) open.pop();
    const parent = open.at(-1) ?? -1;
    open.push(i);
    return parent;
  });
}
