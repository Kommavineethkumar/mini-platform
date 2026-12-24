// Where the line that shows a value goes ("See a value when it runs", Labs `labsSeeValue`), or why it can't go there, in words. Read
// from the syntax tree CodeMirror has for the file; Ruby and shell scripts have none, plain.ts reads those by their lines. Pure.
//
// The rules: the line stands where the value is known, as a statement of its own. After the statement; before one that leaves
// (return, throw) or that decides with the value (if); first in the body for what a loop or a function's brackets name. Never where
// the program would do something twice, or would stop because the value is only there some of the time.
import { CODE, COMMENT, partsOf } from "../commit/codeParts";
import type { Lang } from "../langs/names";
import { type Family, familyOf, lineFor, type Words } from "./lines";
import { placePlain } from "./plain";

export interface Node { readonly name: string; readonly from: number; readonly to: number; readonly firstChild: Node | null; readonly nextSibling: Node | null; readonly prevSibling: Node | null; readonly parent: Node | null }
export interface Tree { resolveInner(pos: number, side?: -1 | 0 | 1): Node }
export type Spot = { ok: true; expr: string; /** Where it goes in: the start of a line, or the end of a text without a last line break. */ at: number; indent: string; words: Words } | { ok: false; why: string };

const no = (why: string): Spot => ({ ok: false, why });
export const SAY = {
  lang: "Mini can add this line in JavaScript, TypeScript, Python, Go, Rust, Ruby, PHP and shell scripts",
  pick: "Put the cursor on a variable, or select a whole value, to show it",
  words: "This is text, not code that runs. Put the cursor on a variable to show it",
  twice: "This calls or changes something, and showing it would do that twice. Keep it in a variable first, then show the variable",
  func: "This names code, not a value. Put the cursor on a variable, or on what the function gives back",
  arrow: "This is inside a short function that has no room for a line. Give it braces and a return first",
  braces: "The code here has no block of its own, so a line would change what it does. Put it in a block first",
  sometimes: "This value is only looked at some of the time, so showing it could stop the program. Show the variable before it instead",
  same: "There is more code on the same line. Put it on a line of its own first",
  inner: "This only has a value inside its own brackets. Show the result instead",
  outside: "Nothing can run here. Show the value inside a function",
  klass: "A line can't go between the parts of a class. Show the value inside one of its functions",
  types: "This file only describes types, so nothing in it runs",
  fmt: "This file has nothing to print with yet. Add import \"fmt\" at its top first",
  end: "This file is still being read, or has code that is not finished here. Try again once it is",
} as const;

interface Rules {
  names: RegExp;
  /** A value read out of another one, and the part of it that names what is read. */
  member: string; part: string;
  containers: RegExp;
  /** Where a container is not one: code there does not run. */
  closed?: RegExp;
  leaves: RegExp;
  heads: RegExp;
  loops: RegExp;
  funcs: RegExp;
  block: RegExp;
}
const JS: Rules = {
  names: /^(?:VariableName|VariableDefinition|this)$/, member: "MemberExpression", part: "PropertyName", containers: /^(?:Script|Block|SwitchBody)$/,
  leaves: /^(?:Return|Throw|Break|Continue)Statement$/, heads: /^(?:If|For|While|Do|Switch|With|Try)Statement$|^CatchClause$/, loops: /^(?:For|While)Statement$/,
  funcs: /^(?:Function(?:Declaration|Expression)|ArrowFunction|MethodDeclaration|Property)$/, block: /^Block$/,
};
const RULES: Partial<Record<Family, Rules>> = {
  js: JS,
  py: { names: /^VariableName$/, member: "MemberExpression", part: "PropertyName", containers: /^(?:Script|Body)$/, leaves: /^(?:Return|Raise|Break|Continue|Pass)Statement$/, heads: /^(?:If|For|While|With|Try|Match)Statement$|^MatchClause$/, loops: /^(?:For|While)Statement$/, funcs: /^(?:FunctionDefinition|LambdaExpression)$/, block: /^Body$/ },
  go: { names: /^(?:VariableName|DefName)$/, member: "SelectorExpr", part: "FieldName", containers: /^(?:SourceFile|Block|SwitchBlock|SelectBlock)$/, closed: /^SourceFile$/, leaves: /^(?:Return|Break|Continue|Goto|Fallthrough)Statement$/, heads: /^(?:If|For|Switch|TypeSwitch|Select)Statement$/, loops: /^ForStatement$/, funcs: /^(?:FunctionDecl|MethodDecl|FunctionLiteral)$/, block: /^Block$/ },
  rust: { names: /^(?:Identifier|BoundIdentifier|self)$/, member: "FieldExpression", part: "FieldIdentifier", containers: /^(?:SourceFile|Block)$/, closed: /^SourceFile$/, leaves: /^(?:Return|Break|Continue)Expression$/, heads: /^(?:If|For|While|Loop|Match)Expression$|^MatchArm$/, loops: /^(?:For|While)Expression$/, funcs: /^(?:FunctionItem|ClosureExpression)$/, block: /^Block$/ },
  php: { names: /^VariableName$/, member: "MemberExpression", part: "Name", containers: /^(?:Template|Program|Block|ColonBlock|SwitchBody)$/, leaves: /^(?:Return|Throw|Break|Continue)Statement$/, heads: /^(?:If|For|Foreach|While|Do|Switch|Try)Statement$|^CatchDeclarator$/, loops: /^(?:For|While|Foreach)Statement$/, funcs: /^(?:FunctionDefinition|FunctionExpression|ArrowFunction|MethodDeclaration)$/, block: /^(?:Block|ColonBlock)$/ },
};
const CLASS = /^(?:ClassBody|DeclarationList|EnumBody|InterfaceBody|StructType|InterfaceType)$/;
const INNER = /Comprehension|^Generator|^(?:Type|Interface)|^(?:Import|Use|Package)|^(?:Pattern|TuplePattern|Closure Pattern)$/;
const WORDS = /^(?:String|RawString|TemplateString|LineComment|BlockComment|Comment|RegExp|FormatString|JSXText|Rune|Char|Heredoc|ShellExpression|Escape|Text)$/;

/** What only reads, by the last part of its name. Everything else that is called may do something. */
const READS = new Set(("abs all any at capitalize ceil charAt charCodeAt chars clone cmp codePointAt concat count dict endsWith ends_with entries enumerate every filter find findIndex findLast flat flatMap float floor format from get getTime has includes indexOf int isArray isFinite isInteger isNaN is_empty is_none is_some isinstance items iter join keys lastIndexOf len length list localeCompare lower map match max min padEnd padStart parse parseFloat parseInt range reduce repeat replace replaceAll repr reversed round set slice some sorted split sqrt starts_with startsWith str strip stringify substring sum test toFixed toISOString toLocaleString toLowerCase toString toUpperCase toSorted to_owned to_string to_vec trim trimEnd trimStart trunc tuple type upper values zip"
  + " Sprintf Itoa Join Split ToLower ToUpper TrimSpace Contains HasPrefix HasSuffix len cap").split(" "));

/** The same for a function that is not called on something: only those of the language, since the file may have its own `find`. */
const OWN = new Set(("Number String Boolean parseInt parseFloat isNaN isFinite len str int float bool sorted sum min max abs round type repr isinstance list dict set tuple range reversed enumerate zip any all cap string"
  + " count strlen strtolower strtoupper implode explode array_map array_filter array_keys array_values array_sum array_slice in_array is_null trim").split(" "));

const kids = (n: Node): Node[] => { const out: Node[] = []; for (let c = n.firstChild; c; c = c.nextSibling) out.push(c); return out; };

/** Whether looking at this once more would do something. */
function acts(n: Node, text: string): boolean {
  if (/^(?:NewExpression|AwaitExpression|YieldExpression|AssignmentExpression|UpdateExpression|NamedExpression|IncludeExpression|TryExpression|TaggedTemplateExpression|await|yield|delete|new)$/.test(n.name)) return true;
  if (n.name === "MacroInvocation" && !/^(?:format|vec)!/.test(text.slice(n.from, n.to))) return true;
  if ((n.name === "ArithOp" || n.name === "IncDecOp") && /^(?:\+\+|--)$/.test(text.slice(n.from, n.to))) return true;
  if (n.name === "UnaryExp" && text.startsWith("<-", n.from)) return true;
  if (/^Call(?:Expression|Expr)$/.test(n.name)) {
    const c = n.firstChild, last = c && /([\p{L}\p{N}_]+)(?:::<[^>]*>)?$/u.exec(text.slice(c.from, c.to))?.[1];
    if (!last || !(c?.firstChild ? READS : OWN).has(last)) return true;
  }
  for (let c = n.firstChild; c; c = c.nextSibling) if (acts(c, text)) return true;
  return false;
}

/** The names in it that a statement gives a new value to. */
function assigned(n: Node, text: string, out = new Set<string>()): Set<string> {
  if (/^(?:Assign(?:ment(?:Expression)?|Statement)|Update(?:Expression|Statement)|PostfixExpression|IncDecStatement)$/.test(n.name)) {
    for (let c = n.firstChild; c && !/^(?:Equals|AssignOp|=)$/.test(c.name); c = c.nextSibling) for (const w of text.slice(c.from, c.to).match(/[$\p{L}_][\p{L}\p{N}_]*/gu) ?? []) out.add(w);
  }
  for (let c = n.firstChild; c; c = c.nextSibling) assigned(c, text, out);
  return out;
}

/** What to show: the selection when it is one whole value, else the variable the cursor is on, with what it is read out of. */
function pick(text: string, tree: Tree, r: Rules, family: Family, a: number, b: number): Node | string {
  let from = a, to = b;
  while (from < to && /\s/.test(text[from] ?? "")) from++;
  while (to > from && /[\s;,]/.test(text[to - 1] ?? "")) to--;
  const isPart = (n: Node) => n.name === r.part && n.parent?.name === r.member && !!n.prevSibling;
  let node: Node | null = null;
  if (from === to) {
    for (const side of [1, -1] as const) {
      const n = tree.resolveInner(from, side);
      if (r.names.test(n.name) || isPart(n) || (n.name === "PropertyDefinition" && n.parent?.name === "Property" && !n.nextSibling)) { node = n; break; }
      if (side === -1 && WORDS.test(n.name)) return SAY.words;
    }
    if (!node) return WORDS.test(tree.resolveInner(from, 1).name) ? SAY.words : SAY.pick;
  } else {
    let n: Node | null = tree.resolveInner(from, 1);
    while (n && n.to < to) n = n.parent;
    // The widest one that is just this: `a` in `(a)` is a name, and `a.b` more than its `a`.
    while (n?.parent && n.parent.from === from && n.parent.to === to) n = n.parent;
    if (!n || n.from !== from || n.to !== to) {
      const at = tree.resolveInner(from, 1);
      return WORDS.test(at.name) && at.from < from ? SAY.words : SAY.pick;
    }
    while (n.firstChild && !n.firstChild.nextSibling && n.firstChild.from === from && n.firstChild.to === to && /Statement$|Stmt$/.test(n.name)) n = n.firstChild;
    if (/Statement$|Stmt$|Declaration$|Decl$|^(?:VarDecl|Script|Block|Body|Assignment|ParamList|ArgList|Arguments|Parameters|Property|PropertyName|FieldName|FieldIdentifier|Name|TypeName|TypeIdentifier|SourceFile|Template)$/.test(n.name) || /^[^\p{L}\p{N}_$"'`([{<-]*$/u.test(text.slice(from, to)) || (n.firstChild === null && /^(?:const|let|var|return|if|for|function|def|fn|func|class|import|export|new|in|of|not|and|or|is)$/.test(text.slice(from, to)))) {
      if (!isPart(n)) return SAY.pick;
    }
    node = n;
  }
  if (isPart(node)) node = node.parent as Node;
  // `items` of `items.push`: the function itself says nothing.
  const call = node.parent;
  if (call && /^Call(?:Expression|Expr)$/.test(call.name) && call.firstChild?.from === node.from && call.firstChild.to === node.to) {
    if (node.name !== r.member || !node.firstChild || (family === "rust" && /\(/.test(text.slice(node.firstChild.from, node.firstChild.to)))) return SAY.func;
    node = node.firstChild;
  }
  if (node.prevSibling?.name === "new" || given(text.slice(node.from, node.to), text, family) || /^Scope/.test(node.parent?.name ?? "")) return SAY.func;
  if (family === "rust" && /Tokens$/.test(node.parent?.name ?? "")) return inMacro(node, text);
  if (family === "rust" && call?.name === "MacroInvocation" && call.firstChild?.from === node.from) return SAY.func;
  if (/^(?:Function|Method|Class)/.test(node.parent?.name ?? "") && (node.name === "VariableDefinition" || node.name === "DefName" || node.name === "BoundIdentifier" || (family === "py" && node.name === "VariableName"))) return SAY.func;
  return node;
}

/** Names that come with the language or a file: there is nothing to see in them. */
const GIVEN = /^(?:console|Math|JSON|Object|Array|Number|String|Promise|Reflect|document|window|globalThis|process|_)$/;
function given(name: string, text: string, family: Family): boolean {
  if (family === "go") return name === "_" || [...text.matchAll(/^(?:import)?\s*(\w+\s+)?"([^"\n]+)"\s*$/gm)].some((m) => (m[1]?.trim() ?? m[2]?.split("/").at(-1)) === name);
  return family === "rust" ? /^[A-Z][a-z]\w*$/.test(name) : family === "js" && GIVEN.test(name);
}
/** Inside the brackets of a Rust macro there are only words: read what is there as the variable it is. */
function inMacro(n: Node, text: string): Node | string {
  if (/^\s*(?:[({!]|::?(?!=))/.test(text.slice(n.to, n.to + 4))) return SAY.func;
  const lead = /(?:[A-Za-z_]\w*\.)+$/.exec(text.slice(Math.max(0, n.from - 80), n.from))?.[0] ?? "";
  if (!lead && /[.:]\s*$/.test(text.slice(Math.max(0, n.from - 3), n.from))) return SAY.func;
  return { name: "Identifier", from: n.from - lead.length, to: n.to, firstChild: null, nextSibling: null, prevSibling: null, parent: n.parent };
}

/** `x` of `x = <this>`, when that is a plain name. */
function keptIn(n: Node, text: string): Node | null {
  let eq = n.prevSibling;
  if (!eq || n.nextSibling && !/^;?$/.test(text.slice(n.nextSibling.from, n.nextSibling.to))) return null;
  if (!/^(?:=|:=)$/.test(text.slice(eq.from, eq.to))) return null;
  eq = eq.prevSibling;
  if (eq && /^Type|Type$/.test(eq.name)) eq = eq.prevSibling;
  if (eq && text[eq.from] === ":") eq = eq.prevSibling;
  return eq && /^(?:VariableDefinition|VariableName|DefName|BoundIdentifier|Identifier)$/.test(eq.name) ? eq : null;
}

export function whereTo(text: string, lang: Lang, tree: Tree | null, from: number, to: number, path = ""): Spot {
  const family = familyOf(lang);
  if (!family) return no(SAY.lang);
  if (/\.d\.[cm]?ts$/.test(path) || /\.pyi$/.test(path)) return no(SAY.types);
  if (family === "ruby" || family === "shell") return placePlain(text, lang, family, from, to);
  const r = RULES[family];
  if (!tree || !r) return no(SAY.end);
  const words: Words = {};
  if (family === "go") { const own = /^import\s+"(fmt|log)"|^\s+"(fmt|log)"\s*$/gm, has = new Set([...text.matchAll(own)].map((m) => m[1] ?? m[2])); if (!has.size) return no(SAY.fmt); words.go = has.has("fmt") ? "fmt" : "log"; }

  const picked = pick(text, tree, r, family, from, to);
  if (typeof picked === "string") return no(picked);
  let node = picked;
  if (acts(node, text)) {
    // `n--`, `sum += x`: what it is about.
    const left = /^(?:Assign|Update|Postfix)/.test(node.name) && node.firstChild && r.names.test(node.firstChild.name) ? node.firstChild : null, kept = left ?? keptIn(node, text); 
    if (!kept) return no(SAY.twice);
    node = kept;
  }
  if (node.name === "ClosureExpression") return no(SAY.func);
  const expr = text.slice(node.from, node.to), plain = r.names.test(node.name);
  if (/\[\s*\]$/.test(expr) && family === "php") return no(SAY.pick);
  if (/[\r\n]/.test(expr)) { const kept = keptIn(node, text); if (!kept) return no("This value runs over several lines. Keep it in a variable first, then show the variable"); node = kept; }
  const shown = text.slice(node.from, node.to), used = new Set(shown.match(/[$\p{L}_][\p{L}\p{N}_]*/gu) ?? []);

  // ---- up to the statement that stands in a block
  let n = node, sometimes = false, head: Node | null = null, inside: Node | null = null, at: Node | null = null, leaves = false, params: Node | null = null;
  for (let p = n.parent; p; n = p, p = p.parent) {
    if (p.name === "⚠") return no(SAY.end);
    if (r.containers.test(p.name)) { if (r.closed?.test(p.name)) return no(SAY.outside); at = n; break; }
    if (CLASS.test(p.name)) return no(SAY.klass);
    if (r.leaves.test(p.name)) leaves = true;
    if (p.name === "StatementGroup") continue;
    if (r.funcs.test(p.name) && (p.name !== "Property" || kids(p).some((k) => k.name === "ParamList"))) {
      const list = /^Param(?:List|eters)$/.test(n.name) || (p.name === "ArrowFunction" && n === kids(p).find((k) => k.name === "VariableDefinition"));
      const block = kids(p).find((k) => r.block.test(k.name));
      if (!list || !block) return no(p.name === "FunctionDeclaration" || p.name === "FunctionDecl" ? SAY.pick : SAY.arrow);
      params = block; at = p; break;
    }
    if (INNER.test(p.name) || (p.name === "Property" && n.name === "ObjectPattern")) {
      if (/^(?:Import|Use|Package)/.test(p.name)) return no(SAY.pick);
      if (/Comprehension|^Generator/.test(p.name)) return no(SAY.inner);
    }
    const all = kids(p), i = all.findIndex((k) => k.from === n.from && k.to === n.to);
    const op = all.find((k) => /^(?:LogicOp|and|or|&&|\|\||\?\?)$/.test(k.name) || /^(?:&&|\|\||\?\?)$/.test(text.slice(k.from, k.to)));
    if (/^Binary/.test(p.name) && op && i > 0) sometimes = true;
    if (/^(?:Conditional|Ternary)/.test(p.name) && i !== (family === "py" ? 2 : 0)) sometimes = true;
    if (r.heads.test(p.name)) {
      if (family === "js" || family === "php") {
        // `if (a) b()`: the second is not in a block. `else if (a)`: that one is asked only when the first said no.
        const body = /(?:Statement|Declaration)$/.test(n.name) && !/^(?:For|Catch)/.test(p.name.replace("ForStatement", "")) && all[0] !== n;
        if (body && n.name !== p.name) return no(SAY.braces);
        if (body) sometimes = true;
      }
      if (p.name === "DoStatement") return no(SAY.braces);
      if (p.name === "MatchArm" || p.name === "MatchClause") {
        const block = all.find((k) => r.block.test(k.name) && k.from >= n.to);
        if (!block || all.some((k) => k.name === "=>" && k.to <= n.from)) return no(SAY.braces);
        params = block; at = p; break;
      }
      if (all.slice(0, Math.max(0, i)).some((k) => k.name === "elif")) sometimes = true;
      head = p;
      // What its own brackets name is known in its block; so is what a loop asks again each time.
      const block = all.find((k) => r.block.test(k.name) && k.from >= node.to), here = all.filter((k) => !r.block.test(k.name) && (!block || k.from < block.from));
      const own = names(here, text, family, p), over = r.loops.test(p.name) && eachTime(p, node, text, family);
      if ([...used].some((w) => own.has(w)) || over) { const room = block ?? inside; if (!room) return no(SAY.braces); params = room; at = p; break; }
      // `else if`: asked only when the first said no, and what the first names is known in the second's block too.
      if (all.slice(0, Math.max(0, i)).some((k) => r.block.test(k.name))) sometimes = true;
      inside ??= block ?? null;
    }
  }
  if (!at) return no(SAY.pick);
  if (sometimes && !plain) return no(SAY.sometimes);
  words.semi = family !== "js" || semicolons(text);

  const parts = partsOf(text, lang);
  const lineFrom = (i: number) => text.lastIndexOf("\n", i - 1) + 1, lineTo = (i: number) => { const e = text.indexOf("\n", i); return e < 0 ? text.length : e; };
  const indentOf = (i: number) => /^[ \t]*/.exec(text.slice(lineFrom(i), lineTo(i)))?.[0] ?? "";
  /** Nothing but a comment and the statement's own end after it. */
  const quiet = (i: number): boolean => { const e = lineTo(i); for (let k = i; k < e; k++) if (parts[k] !== COMMENT && !/[\s;]/.test(text[k] ?? "")) return false; return parts[e] !== COMMENT || e === text.length; };
  /** What starts so would go on with a line above it that has no semicolon. */
  const joins = (i: number): boolean => family === "js" && /^\s*[([`/+-]/.test(text.slice(i, i + 400));
  const below = (i: number, indent: string): Spot => {
    if (!quiet(i)) return no(SAY.same);
    const e = lineTo(i), next = Math.min(text.length, e + 1);
    if (joins(next)) words.semi = true;
    return { ok: true, expr: shown, at: next, indent, words };
  };

  if (params) {
    const open = params.from + 1, first = kids(params).find((k) => !/^(?:\{|\}|:)$/.test(k.name) && k.name !== "⚠" && !/Comment$/.test(k.name));
    if (!quiet(open)) return no(SAY.same);
    if (first && lineFrom(first.from) <= open) return no(SAY.same);
    // The words that say what a function does stay its first line.
    if (family === "py" && first?.name === "ExpressionStatement" && first.firstChild?.name === "String" && !first.firstChild.nextSibling) return below(first.to, indentOf(first.from));
    const base = indentOf(params.from);
    return below(open, first ? indentOf(first.from) : base + (/^\t/m.test(text) ? "\t" : family === "js" ? (/^ {4}\S/m.test(text) && !/^ {2}\S/m.test(text) ? "    " : "  ") : "    "));
  }
  // Rust gives a value away when it is used, and what a block ends with is its answer: before is the place, but for what the statement itself makes.
  const target = assigned(at, text), makes = /Definition$|^DefName$|^BoundIdentifier$/.test(node.name) || isTarget(node, at, text);
  const before = leaves || !!head || (!makes && [...used].some((w) => target.has(w))) || (family === "rust" && !makes);
  if (family === "py" && at.parent?.name === "Body" && lineFrom(at.from) <= at.parent.from) return no(SAY.same);
  if (!before) return below(at.to, indentOf(at.from));
  if (text.slice(lineFrom(at.from), at.from).trim()) return no(SAY.same);
  if (joins(at.from)) words.semi = true;
  return { ok: true, expr: shown, at: lineFrom(at.from), indent: indentOf(at.from), words };
}

/** On the left of a `=`, or what `++` counts. */
function isTarget(node: Node, top: Node, text: string): boolean {
  for (let n = node, p = n.parent; p && n.from >= top.from && n.to <= top.to && n !== top; n = p, p = p.parent) {
    if (/^(?:Assign(?:ment(?:Expression)?|Statement)|Update(?:Expression|Statement)|PostfixExpression|IncDecStatement|VariableDeclaration)$/.test(p.name)) {
      const eq = kids(p).find((k) => /^(?:Equals|AssignOp|UpdateOp|=)$/.test(k.name) || /^(?:=|:=|\+\+|--)$/.test(text.slice(k.from, k.to)));
      return !!eq && node.to <= eq.from;
    }
  }
  return false;
}
/** What the part of a statement before its block gives a name to. */
function names(here: readonly Node[], text: string, family: Family, head: Node): Set<string> {
  const out = new Set<string>(), word = (n: Node) => text.slice(n.from, n.to);
  const dig = (n: Node) => { if (/^(?:VariableDefinition|DefName|BoundIdentifier)$/.test(n.name)) out.add(word(n)); for (let c = n.firstChild; c; c = c.nextSibling) dig(c); };
  if (family !== "py") for (const n of here) assigned(n, text, out);
  if (family === "py" || family === "php") {
    const flat: Node[] = [];
    const spread = (n: Node) => { if (n.firstChild && !/Expression$/.test(n.name)) for (const k of kids(n)) spread(k); else flat.push(n); };
    for (const n of here) spread(n);
    const add = (n: Node) => { for (const w of word(n).match(/\$?[\p{L}_][\p{L}\p{N}_]*/gu) ?? []) out.add(w); };
    let on = head.name === "ForStatement" && family === "py";
    for (const n of flat) { const w = word(n); if (w === "in" || w === ":" || w === ",") { if (w === "in") on = false; if (w === "," && head.name === "WithStatement") on = false; continue; } if (w === "as") { on = true; continue; } if (on) add(n); }
  } else for (const n of here) dig(n);
  return out;
}
/** Asked again with every turn: what `while` asks, and the last two of `for (;;)`. */
function eachTime(p: Node, node: Node, text: string, family: Family): boolean {
  if (/^While/.test(p.name)) return true;
  const spec = kids(p).find((k) => /^(?:ForSpec|ForClause)$/.test(k.name));
  if (!spec) return family === "go" && !kids(p).some((k) => k.name === "RangeClause");
  const first = text.indexOf(";", spec.from);
  return first >= 0 && first < spec.to && node.from > first;
}
/** Whether the file ends its statements with one: yes, unless it plainly does without. */
const semicolons = (text: string): boolean => /;[ \t]*(?:\/\/.*)?$/m.test(text) || !/^[ \t]*(?:const|let|var|import|return)\b.*[\w)\]}"'`][ \t]*$/m.test(text);

/** The edit that puts the line in. */
export function lineAt(text: string, family: Family, id: string, s: Extract<Spot, { ok: true }>): { from: number; insert: string } {
  const line = `${s.indent}${lineFor(family, id, s.expr, s.words)}`;
  return s.at === text.length && text !== "" && !text.endsWith("\n") ? { from: s.at, insert: `\n${line}` } : { from: s.at, insert: `${line}\n` };
}
