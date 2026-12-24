// Which definition a name in a JavaScript or TypeScript file means, by the rules of the language: read from the syntax tree
// CodeMirror already has for the file. No imports: any tree with these few parts will do.

export interface Node { readonly name: string; readonly from: number; readonly to: number; readonly firstChild: Node | null; readonly nextSibling: Node | null; readonly parent: Node | null }
export interface Tree { readonly topNode: Node }

export type BindingKind = "import" | "variable" | "constant" | "function" | "class" | "type" | "parameter" | "module";
export interface Binding {
  name: string;
  from: number;
  kind: BindingKind;
  scope: Scope;
  /** `const { a } = x`: the name is also the key it is read from, so a new name keeps the key (`a: b`). */
  short?: boolean;
  /** `import { a as b } from "./x"`: what it is called there (`default`, or `*` for all of it) and where. */
  source?: { module: string; name: string; at: number };
  exported?: boolean;
  /** What is written after its name: its type, and what it is made with. */
  type?: Node;
  init?: Node;
}
export interface Ref { name: string; from: number; /** `{ a }`: a key and a value in one. */ short?: boolean; /** In a list of exports. */ listed?: boolean; space: "value" | "type" | "both" }
export interface Scope { from: number; to: number; up: Scope | null; own: Map<string, Binding[]>; fn: boolean }
export interface Scopes { bindings: Binding[]; refs: Ref[]; top: Scope; byName: Map<string, Binding[]> }

const kids = (n: Node): Node[] => { const out: Node[] = []; for (let c = n.firstChild; c; c = c.nextSibling) out.push(c); return out; };
/** Anything with parameters is a scope of its own: a function, a method, a function's type. */
const takes = (n: Node): boolean => { for (let c = n.firstChild; c; c = c.nextSibling) if (c.name === "ParamList") return true; return false; };
const BLOCKS = new Set(["Block", "ForStatement", "CatchClause", "SwitchBody", "ClassBody"]);
const TYPED = new Set(["TypeAliasDeclaration", "InterfaceDeclaration", "ClassDeclaration", "ClassExpression", "MappedType", "ConditionalType"]);

export function scopesOf(text: string, tree: Tree): Scopes {
  const bindings: Binding[] = [], refs: Ref[] = [], byName = new Map<string, Binding[]>();
  const top: Scope = { from: tree.topNode.from, to: Math.max(tree.topNode.to, text.length), up: null, own: new Map(), fn: true };
  const word = (n: Node): string => text.slice(n.from, n.to);
  const bind = (n: Node, kind: BindingKind, scope: Scope, more: Partial<Binding> = {}) => {
    const b: Binding = { name: word(n), from: n.from, kind, scope, ...more };
    const at = scope.own.get(b.name);
    if (at) at.push(b); else scope.own.set(b.name, [b]);
    const all = byName.get(b.name);
    if (all) all.push(b); else byName.set(b.name, [b]);
    bindings.push(b);
  };
  const inner = (n: Node, up: Scope, fn = false): Scope => ({ from: n.from, to: n.to, up, own: new Map(), fn });
  const fnOf = (s: Scope): Scope => { let at = s; while (!at.fn && at.up) at = at.up; return at; };
  const afterName = (list: Node[], i: number): Pick<Binding, "type" | "init"> => {
    let j = i + 1;
    const type = list[j]?.name === "TypeAnnotation" ? list[j++] : undefined, init = list[j]?.name === "Equals" ? list[j + 1] : undefined;
    return { ...(type ? { type } : {}), ...(init ? { init } : {}) };
  };

  const walk = (n: Node, scope: Scope, exported: boolean, decl: { kind: BindingKind; to: Scope } | null): void => {
    const list = kids(n);
    for (let i = 0; i < list.length; i++) {
      const c = list[i] as Node, name = c.name;
      switch (name) {
        case "VariableDefinition": {
          const d = decl ?? { kind: "variable" as const, to: scope };
          const short = n.name === "PatternProperty" && list[i - 1]?.name !== ":" && list[i - 1]?.name !== "Spread";
          bind(c, d.kind, d.to, { ...(short ? { short } : {}), ...(exported ? { exported } : {}), ...afterName(list, i) });
          continue;
        }
        case "TypeDefinition": bind(c, "type", scope); continue;
        case "VariableName": refs.push({ name: word(c), from: c.from, space: "value", ...(n.name === "ExportGroup" ? { listed: true, space: "both" as const } : {}) }); if (n.name === "ExportGroup" && list[i + 1]?.name === "as") i += 2; continue;
        case "TypeName": refs.push({ name: word(c), from: c.from, space: "type" }); continue;
        case "JSXIdentifier": {
          // `<Comp>` and `<ns.Comp>` name something of the file; an attribute, `<div>` and what follows a dot do not.
          if (n.name === "JSXAttribute" || n.name === "JSXBuiltin" || n.name === "JSXNamespacedName" || (n.name === "JSXMemberExpression" && i > 0)) continue;
          refs.push({ name: word(c), from: c.from, space: "value" });
          continue;
        }
        case "PropertyDefinition":
          if (n.name === "Property" && list.length === 1) refs.push({ name: word(c), from: c.from, short: true, space: "value" });
          continue;
        case "ImportDeclaration": importOf(c, scope); continue;
        case "ExportDeclaration": {
          // What is passed on from another file is not a name of this one.
          if (kids(c).some((k) => k.name === "from")) continue;
          walk(c, scope, true, null);
          continue;
        }
        case "VariableDeclaration": {
          const w = list[i]?.firstChild, varies = w && word(w) === "var", isConst = kids(c).some((k) => k.name === "const");
          walk(c, scope, exported, { kind: isConst ? "constant" : "variable", to: varies ? fnOf(scope) : scope });
          continue;
        }
        case "ParamList": walk(c, scope, false, { kind: "parameter", to: scope }); continue;
        case "NamespaceDeclaration": {
          for (const k of kids(c)) if (k.name === "VariableDefinition") { bind(k, "module", scope, exported ? { exported } : {}); break; }
          const body = kids(c).find((k) => k.name === "Block");
          if (body) walk(body, inner(body, scope, true), false, null);
          continue;
        }
        case "EnumDeclaration": { const d = kids(c).find((k) => k.name === "TypeDefinition" || k.name === "VariableDefinition"); if (d) bind(d, "class", scope, exported ? { exported } : {}); const body = kids(c).find((k) => k.name === "EnumBody"); if (body) walk(body, scope, false, null); continue; }
      }
      const isFn = takes(c);
      if (isFn || TYPED.has(name)) {
        const isClass = name.startsWith("Class"), own = inner(c, scope, isFn), parts = kids(c), at = parts.findIndex((k) => k.name === "VariableDefinition" || k.name === "TypeDefinition");
        const named = at >= 0 && (name === "FunctionDeclaration" || name === "TypeAliasDeclaration" || name === "InterfaceDeclaration" || name === "ClassDeclaration") ? parts[at] : undefined;
        // `x => x`: its one parameter stands in a list without brackets, and a function's or class's own name inside itself.
        if (named) bind(named, isClass ? "class" : name === "FunctionDeclaration" ? "function" : "type", scope, exported ? { exported } : {});
        walkBut(c, named, own, isClass ? "class" : "function");
        continue;
      }
      if (BLOCKS.has(name)) { walk(c, inner(c, scope), false, null); continue; }
      walk(c, scope, exported && !!decl, decl);
    }
  };
  /** Everything of a function or type except the name it gives outside. */
  const walkBut = (n: Node, named: Node | undefined, own: Scope, kind: BindingKind): void => {
    const rest: Node = { name: n.name, from: n.from, to: n.to, parent: n.parent, nextSibling: null, firstChild: chain(kids(n).filter((k) => k.from !== named?.from || k.to !== named?.to)) };
    walk(rest, own, false, { kind, to: own });
  };
  const chain = (list: Node[]): Node | null => { let next: Node | null = null; for (let i = list.length - 1; i >= 0; i--) { const k = list[i] as Node, after: Node | null = next; next = { name: k.name, from: k.from, to: k.to, parent: k.parent, get firstChild() { return k.firstChild; }, nextSibling: after }; } return next; };

  const importOf = (n: Node, scope: Scope): void => {
    const parts = kids(n), from = parts.find((k) => k.name === "String");
    if (!from) return;
    const module = text.slice(from.from + 1, from.to - 1), at = from.from + 1;
    const all = parts.findIndex((k) => k.name === "Star");
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i] as Node;
      if (p.name === "VariableDefinition") bind(p, "import", scope, { source: { module, name: all >= 0 && i > all ? "*" : "default", at } });
      if (p.name !== "ImportGroup") continue;
      const g = kids(p);
      for (let j = 0; j < g.length; j++) {
        const k = g[j] as Node;
        if (k.name === "VariableName" && g[j + 1]?.name === "as" && g[j + 2]?.name === "VariableDefinition") { bind(g[j + 2] as Node, "import", scope, { source: { module, name: word(k), at } }); j += 2; }
        else if (k.name === "VariableDefinition") bind(k, "import", scope, { source: { module, name: word(k), at } });
      }
    }
  };
  walk(tree.topNode, top, false, null);
  return { bindings, refs, top, byName };
}

/** Whether a binding can be what a name used as a type, or as a value, means. */
const fits = (b: Binding, space: Ref["space"]): boolean => space === "both" || (space === "type" ? b.kind === "type" || b.kind === "class" || b.kind === "import" || b.kind === "module" : b.kind !== "type");
const holds = (s: Scope, pos: number): boolean => pos >= s.from && pos <= s.to;

const within = (a: Scope, b: Scope): boolean => { for (let at = a.up; at; at = at.up) if (at === b) return true; return false; };
/** The bindings a name at `from` means: one, or several that are one thing (overloads, a type and a value of one name, `var` twice). */
export function meaning(s: Scopes, name: string, from: number, space: Ref["space"]): Binding[] {
  let best: Scope | null = null;
  for (const b of s.byName.get(name) ?? []) if (fits(b, space) && holds(b.scope, from) && (!best || within(b.scope, best))) best = b.scope;
  return (best?.own.get(name) ?? []).filter((x) => fits(x, space));
}

export interface Use { from: number; short?: "key" | "both"; def?: boolean; listed?: boolean }
/** Every place in the file that means the same thing as the name at `pos`: its definitions and its uses. Null when the name there is not one of the file's own. */
export function usesOf(s: Scopes, name: string, pos: number): { uses: Use[]; bindings: Binding[] } | null {
  const isAt = (x: { from: number }) => x.from === pos;
  const def = s.bindings.find((b) => b.name === name && isAt(b)), ref = s.refs.find((r) => r.name === name && isAt(r));
  const own = def ? (def.scope.own.get(name) ?? []) : ref ? meaning(s, name, pos, ref.space) : [];
  const scope = own[0]?.scope;
  if (!scope) return null;
  // A type and a value that share a name are told apart where they are used, and renamed one at a time.
  const type = def ? def.kind === "type" : own.every((b) => b.kind === "type"), same = own.filter((b) => (b.kind === "type") === type);
  const uses: Use[] = same.map((b) => ({ from: b.from, def: true, ...(b.short ? { short: "key" as const } : {}) }));
  for (const r of s.refs) {
    if (r.name !== name || !holds(scope, r.from)) continue;
    const m = meaning(s, name, r.from, r.space);
    if (m[0]?.scope !== scope || !m.some((b) => same.includes(b))) continue;
    uses.push({ from: r.from, ...(r.short ? { short: "both" as const } : {}), ...(r.listed ? { listed: true } : {}) });
  }
  return { uses: uses.sort((a, b) => a.from - b.from), bindings: same };
}
