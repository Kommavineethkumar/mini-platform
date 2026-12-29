// Leaves out of a page's start what only its later parts use, one declaration at a time.
//
// esbuild cuts a page into parts by whole files: a file the start needs one function of comes with everything any later part
// takes from it. This plugin cuts such a file in two. What the start needs stays; the functions and plain values that only
// later parts ask for go to a second module, the file's rest, which is loaded with those parts. Sources stay as they are.
//
// It moves only what does nothing when it is read (functions, classes, plain values), so nothing runs earlier, later or in
// another order than before: every statement with an effect, and every import that has one, stays in the start. What the start
// keeps never needs a rest. A file it is not sure of (`import * as x` of it, odd syntax) stays whole.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, resolve } from "node:path";
import { PLAIN } from "./esbuild-barrels.mjs";

const ts = createRequire(import.meta.url)("typescript");

/** The module that holds a file's rest is `mini-rest:` and the file's path. */
export const REST = "mini-rest";
/** What `import()` of a file with a rest loads: `mini-all:` and the file's path in the graph. */
export const ALL = "mini-all";
const FACADE = "mini-split";
/** Fewer characters than this are not worth a module of their own. */
const WORTH = 200;

const K = ts.SyntaxKind;
const has = (s, kind) => Boolean(s.modifiers?.some((m) => m.kind === kind));
const isAssignment = (n) => ts.isBinaryExpression(n) && n.operatorToken.kind >= K.FirstAssignment && n.operatorToken.kind <= K.LastAssignment;
const isStep = (n) => (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === K.PlusPlusToken || n.operator === K.MinusMinusToken);

/** Whether an identifier is only a name given to something (a member, an attribute, a variable), and takes nothing from around it. */
function isMemberName(n) {
  const p = n.parent;
  if (ts.isPropertyAccessExpression(p) || ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isAccessor(p) || ts.isJsxAttribute(p)) return p.name === n;
  if (ts.isBindingElement(p) || ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionLike(p) || ts.isClassLike(p)) return p.name === n || p.propertyName === n;
  return (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) && p.label === n;
}

/** What a piece of code takes from around it: names it uses, names it sets, and files it loads later. */
function readUses(node) {
  const uses = new Set(), sets = new Set(), later = [];
  const setsIn = (n) => {
    if (ts.isIdentifier(n)) sets.add(n.text);
    else if (!ts.isPropertyAccessExpression(n) && !ts.isElementAccessExpression(n)) ts.forEachChild(n, setsIn);
  };
  const visit = (n) => {
    if (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n))) return;
    if (ts.isIdentifier(n)) { if (!isMemberName(n)) uses.add(n.text); return; }
    if (isAssignment(n)) setsIn(n.left);
    else if (isStep(n)) setsIn(n.operand);
    else if ((ts.isForOfStatement(n) || ts.isForInStatement(n)) && !ts.isVariableDeclarationList(n.initializer)) setsIn(n.initializer);
    else if (ts.isCallExpression(n) && n.expression.kind === K.ImportKeyword && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) later.push(n.arguments[0].text);
    ts.forEachChild(n, visit);
  };
  visit(node);
  return { uses, sets, later };
}

/** Whether an expression is made of numbers and texts alone. */
const isNumberOrText = (n) => ts.isNumericLiteral(n) || ts.isStringLiteralLike(n) || (ts.isParenthesizedExpression(n) && isNumberOrText(n.expression))
  || (ts.isBinaryExpression(n) && !isAssignment(n) && isNumberOrText(n.left) && isNumberOrText(n.right));

/** Whether reading an expression only makes a value, the same one whenever it is read. The names whose values it takes at once are added to `at`. */
function isPlain(n, at) {
  if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isNonNullExpression(n)) return isPlain(n.expression, at);
  if (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isRegularExpressionLiteral(n) || ts.isBigIntLiteral(n) || ts.isOmittedExpression(n) || isNumberOrText(n)) return true;
  if (n.kind === K.TrueKeyword || n.kind === K.FalseKeyword || n.kind === K.NullKeyword) return true;
  if (ts.isIdentifier(n)) { if (n.text !== "undefined") at.add(n.text); return true; }
  if (ts.isPrefixUnaryExpression(n)) return n.operator === K.MinusToken && ts.isNumericLiteral(n.operand);
  if (ts.isArrayLiteralExpression(n)) return n.elements.every((e) => !ts.isSpreadElement(e) && isPlain(e, at));
  if (ts.isObjectLiteralExpression(n)) return n.properties.every((p) => {
    if (p.name && ts.isComputedPropertyName(p.name)) return false;
    if (ts.isShorthandPropertyAssignment(p)) { at.add(p.name.text); return true; }
    return ts.isMethodDeclaration(p) || ts.isAccessor(p) || (ts.isPropertyAssignment(p) && isPlain(p.initializer, at));
  });
  return ts.isNewExpression(n) && ts.isIdentifier(n.expression) && /^(?:Weak)?(?:Map|Set)$/.test(n.expression.text) && (n.arguments ?? []).every((a) => ts.isArrayLiteralExpression(a) && isPlain(a, at));
}

/** The names a statement declares. */
function namesOf(s) {
  if (!ts.isVariableStatement(s)) return [s.name.text];
  const out = [], add = (n) => { if (ts.isIdentifier(n)) out.push(n.text); else for (const e of n.elements) if (e.name) add(e.name); };
  for (const d of s.declarationList.declarations) add(d.name);
  return out;
}

/** Whether a declaration does nothing when it is read, and the names whose values it takes at once. */
function readPlain(s) {
  const at = new Set();
  if (ts.isFunctionDeclaration(s)) return { plain: true, at };
  if (ts.isVariableStatement(s)) return { plain: s.declarationList.declarations.every((d) => ts.isIdentifier(d.name) && (!d.initializer || isPlain(d.initializer, at))), at };
  if (!ts.isClassDeclaration(s) || s.modifiers?.some(ts.isDecorator)) return { plain: false, at };
  const plainBase = (s.heritageClauses ?? []).every((h) => h.token === K.ImplementsKeyword || h.types.every((t) => ts.isIdentifier(t.expression) && isPlain(t.expression, at)));
  const plainMember = (m) => !ts.isClassStaticBlockDeclaration(m) && !(m.name && ts.isComputedPropertyName(m.name)) && !m.modifiers?.some(ts.isDecorator)
    && !(ts.isPropertyDeclaration(m) && has(m, K.StaticKeyword) && m.initializer && !isPlain(m.initializer, at));
  return { plain: plainBase && s.members.every(plainMember), at };
}

/**
 * A source file as a list of its statements: imports (`import`), names passed on from another file (`pass`), lists of exported
 * names (`list`), declarations (`decl`) and everything else (`code`). Types are left out. Null for a file with syntax that is
 * better left alone.
 */
export function readStatements(text, name = "a.tsx") {
  if (/@jsx/.test(text)) return null;
  const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS), out = [];
  for (const s of file.statements) {
    const code = text.slice(s.getStart(file), s.end);
    if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isEmptyStatement(s) || has(s, K.DeclareKeyword)) continue;
    if (ts.isImportDeclaration(s)) {
      const c = s.importClause, b = c?.namedBindings;
      if (c?.isTypeOnly) continue;
      const names = c?.name ? [["default", c.name.text]] : [];
      if (b && ts.isNamespaceImport(b)) names.push(["*", b.name.text]);
      else for (const e of b?.elements ?? []) if (!e.isTypeOnly) names.push([(e.propertyName ?? e.name).text, e.name.text]);
      if (!c || names.length) out.push({ kind: "import", from: s.moduleSpecifier.text, names, bare: !c });
    } else if (ts.isExportDeclaration(s)) {
      if (s.isTypeOnly) continue;
      if (s.exportClause && ts.isNamespaceExport(s.exportClause)) {
        // `export * as x from "./x"` is an import of all of it, and `x` in a list.
        const all = s.exportClause.name.text;
        if (all === "default") return null;
        out.push({ kind: "import", from: s.moduleSpecifier.text, names: [["*", all]], bare: false }, { kind: "list", names: [[all, all]] });
        continue;
      }
      const names = (s.exportClause?.elements ?? []).filter((e) => !e.isTypeOnly).map((e) => [(e.propertyName ?? e.name).text, e.name.text]);
      if (!s.moduleSpecifier) out.push({ kind: "list", names });
      else if (names.length || !s.exportClause) out.push({ kind: "pass", from: s.moduleSpecifier.text, names, star: !s.exportClause, code });
    } else if (ts.isExportAssignment(s) || has(s, K.DefaultKeyword)) {
      if (s.isExportEquals) return null;
      out.push({ kind: "code", isDefault: true, names: s.name ? [s.name.text] : [], code, ...readUses(s) });
    } else if (ts.isImportEqualsDeclaration(s)) return null;
    else if (ts.isVariableStatement(s) || ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) || ts.isEnumDeclaration(s)) && s.name)) {
      if (ts.isFunctionDeclaration(s) && !s.body) continue;
      const changes = ts.isVariableStatement(s) && !(s.declarationList.flags & ts.NodeFlags.Const);
      out.push({ kind: "decl", names: namesOf(s), exported: has(s, K.ExportKeyword), changes, code, ...readPlain(s), ...readUses(s) });
    } else out.push({ kind: "code", names: s.name?.text ? [s.name.text] : [], code, ...readUses(s) });
  }
  return out;
}

const sources = new Map();
/** A file read once: its statements, its own names, those it imports, and where each name it gives comes from. */
function sourceOf(path) {
  if (sources.has(path)) return sources.get(path);
  const list = /\.tsx?$/.test(path) && !path.includes("node_modules") && existsSync(path) ? readStatements(readFileSync(path, "utf8"), path) : null;
  let source = null;
  if (list) {
    const own = new Map(), imported = new Map(), given = new Map(), used = new Set();
    for (const s of list) {
      if (s.kind === "import") for (const [name, as] of s.names) imported.set(as, { from: s.from, name });
      if (s.kind !== "decl" && s.kind !== "code") continue;
      for (const n of s.names) { own.set(n, s); if (s.exported) given.set(n, { own: n }); }
      for (const n of s.uses) used.add(n);
      if (s.isDefault) given.set("default", { stays: true });
    }
    for (const s of list) {
      if (s.kind === "pass") for (const [name, as] of s.names) given.set(as, { from: s.from, name });
      if (s.kind !== "list") continue;
      for (const [name, as] of s.names) {
        const i = imported.get(name);
        if (own.has(name)) given.set(as, { own: name });
        else if (i) given.set(as, { ...i, stays: i.name === "*" || i.name === "default" });
      }
    }
    source = { list, own, imported, given, used, stars: list.filter((s) => s.star).map((s) => s.from) };
  }
  sources.set(path, source);
  return source;
}

/**
 * Decides what goes to a rest. `inputs` is a first build's metafile's, `imports` its graph (`narrowed`), `roots` the files a page
 * starts with, and `entries` every file that is loaded on its own. `asked` says what a source asks of each module it imports, `barrel`
 * finds a name of an `index.ts` that the barrel plugin narrows (`{ is(file), of(file, name) }`), and `runsAlone` says whether reading
 * a file does something by its package.
 */
export function planSplit({ inputs, imports, roots, entries, asked, barrel, runsAlone }) {
  const paths = new Map(), files = new Map(), targets = new Map();
  /** The full path of a source of ours; null for a package's file, a style, or a text. */
  const at = (file) => {
    if (!paths.has(file)) paths.set(file, !/\.[jt]sx?$/.test(file) || file.includes("node_modules") || /^[a-z-]{2,}:/.test(file) || !existsSync(resolve(file)) ? null : realpathSync(resolve(file)));
    return paths.get(file);
  };
  for (const [file, { imports: list }] of Object.entries(inputs)) {
    if (at(file)) files.set(at(file), file);
    targets.set(file, new Map(list.filter((i) => i.kind === "import-statement").map((i) => [i.original, i.external ? null : i.path])));
  }
  const target = (file, from) => targets.get(file)?.get(from) ?? null;
  const isSource = (to) => Boolean(to && at(to));

  const start = new Set(roots), queue = [...roots];
  while (queue.length) for (const i of imports[queue.pop()] ?? []) if (i.kind === "import-statement" && !i.external && !start.has(i.path)) { start.add(i.path); queue.push(i.path); }

  /** Every name a file gives; null where that is not plain to see. */
  const allOf = (file, seen = new Set()) => {
    const s = isSource(file) ? sourceOf(at(file)) : null;
    if (!s) return null;
    const names = new Set(s.given.keys());
    for (const from of seen.has(file) ? [] : s.stars) {
      const more = allOf(target(file, from), new Set([...seen, file]));
      if (!more) return null;
      for (const n of more) if (n !== "default") names.add(n);
    }
    return names;
  };
  /** The files of the start, and every `index.ts`, that others load with `import()` too: those get all its names through a module in front of it. */
  const alsoLater = new Set(entries.filter((file) => (start.has(file) || (at(file) && barrel.is(file))) && !roots.includes(file) && allOf(file)));

  // Files that stay as they are: loaded on their own, or asked for all they have.
  const whole = new Set([...roots, ...entries.filter((file) => !alsoLater.has(file))]), barrels = new Set(Object.keys(inputs).filter((file) => at(file) && !whole.has(file) && barrel.is(file)));
  const passesAll = (file, from) => start.has(file) && !whole.has(file) && sourceOf(at(file))?.stars.includes(from);
  for (let more = true; more;) {
    more = false;
    for (const file of files.values()) {
      if (barrels.has(file)) continue;
      for (const [from, names] of asked(at(file))) {
        const to = target(file, from);
        if (names || !to || whole.has(to) || passesAll(file, from)) continue;
        whole.add(to);
        barrels.delete(to);
        more = true;
      }
    }
  }
  /** A file that may be cut; null for any other. */
  const source = (file) => (start.has(file) && !whole.has(file) && !barrels.has(file) && at(file) ? sourceOf(at(file)) : null);

  /** Where a name of a file is: `{ file, own }` for a declaration, `{ file, name }` for a name to ask that file for, null for a type. */
  const lands = new Map();
  const land = (file, name, seen = new Set()) => {
    const key = `${file}\0${name}`;
    if (lands.has(key)) return lands.get(key);
    if (seen.has(key)) return null;
    seen.add(key);
    let found = null;
    const s = source(file), g = s?.given.get(name);
    if (barrels.has(file)) {
      const to = barrel.of(file, name), next = to && target(file, to[0]);
      found = next ? land(next, to[1], seen) : null;
    } else if (!s || g?.stays) found = { file, name };
    else if (g?.own) found = { file, own: g.own };
    else if (g) found = isSource(target(file, g.from)) ? land(target(file, g.from), g.name, seen) : { file, name };
    else for (const from of s.stars) {
      const next = target(file, from);
      if (next && (source(next) || barrels.has(next))) found = land(next, name, seen);
      if (found) break;
    }
    lands.set(key, found);
    return found;
  };

  // What the start needs: from each statement it runs to all that one uses.
  const kept = new Map(), read = new Set(), todo = [];
  const isKept = (to) => Boolean(to?.own && kept.get(to.file)?.has(source(to.file).own.get(to.own)));
  const need = (to) => {
    const s = to?.own && source(to.file)?.own.get(to.own);
    if (!s || kept.get(to.file)?.has(s)) return;
    kept.set(to.file, (kept.get(to.file) ?? new Set()).add(s));
    readFile(to.file);
    todo.push([to.file, s]);
  };
  /** Where a name that a file imports is; null for one from a package. */
  const importLands = (file, i) => (i && i.name !== "*" && isSource(target(file, i.from)) ? land(target(file, i.from), i.name) : null);
  function readFile(file) {
    if (read.has(file) || !at(file) || barrels.has(file)) return;
    read.add(file);
    const s = sourceOf(at(file)), cut = source(file);
    for (const x of s?.list ?? []) {
      if (x.kind === "code" || (x.kind === "decl" && !cut)) todo.push([file, x]);
      else if (x.kind === "decl" && !x.plain) for (const own of x.names) need({ file, own });
      else if (x.kind === "pass" && !cut) for (const [name] of x.names) need(importLands(file, { from: x.from, name }));
      else if (x.kind === "list" && !cut) for (const [name] of x.names) need(importLands(file, s.imported.get(name)));
    }
  }
  // A file that passes on all of another one is read too, needed or not: uncut it would ask for all of that one.
  for (const file of start) if (at(file) && (whole.has(file) || runsAlone(at(file)) || source(file)?.stars.length)) readFile(file);
  do {
    while (todo.length) {
      const [file, x] = todo.pop(), s = sourceOf(at(file));
      for (const n of x.uses) need(s.own.has(n) && source(file) ? { file, own: n } : importLands(file, s.imported.get(n)));
    }
    for (const file of start) {
      const s = source(file);
      for (const x of s?.list ?? []) {
        if (x.kind !== "decl" || kept.get(file)?.has(x)) continue;
        // What sets a variable lives where the variable does. A value taken at once must be there already, and be the same later.
        const bound = [...x.sets].some((own) => isKept({ file, own: s.own.has(own) ? own : null }));
        const early = [...x.at].some((n) => {
          const own = s.own.get(n), i = s.imported.get(n);
          if (own) return own.changes;
          return !i || (isSource(target(file, i.from)) && !isKept(importLands(file, i)));
        });
        if (bound || early) for (const own of x.names) need({ file, own });
      }
    }
  } while (todo.length);

  // The two halves of each file that has a rest, or that passes on names which may be in another file's rest.
  const halves = new Map(), alias = (n) => `$$${n}`, quote = JSON.stringify;
  /** The files that reading `to` reads for what they do, whatever is asked of it. */
  const readsOf = (to) => (barrels.has(to) ? [...targets.get(to).values()].filter((f) => f && (!at(f) || runsAlone(at(f)))) : !at(to) || runsAlone(at(to)) ? [to] : []);
  for (const file of start) {
    const s = source(file);
    if (!s || !read.has(file)) continue;
    let moved = s.list.filter((x) => x.kind === "decl" && !kept.get(file)?.has(x));
    if (!moved.length && !s.stars.length && ![...s.given.values()].some((g) => g.from)) continue;
    const asksElsewhere = moved.some((x) => [...x.uses].some((n) => isSource(target(file, s.imported.get(n)?.from))));
    if (!asksElsewhere && moved.reduce((sum, x) => sum + x.code.length, 0) < WORTH) moved = [];
    const stays = s.list.filter((x) => (x.kind === "decl" || x.kind === "code") && !moved.includes(x));
    const usesOf = (list) => new Set(list.flatMap((x) => [...x.uses]));
    const staying = new Set(stays.flatMap((x) => x.names)), leaving = new Set(moved.flatMap((x) => x.names)), uses = usesOf(stays), restUses = usesOf(moved);
    /** The names of a list that stay with the file: its own, and those of a package. */
    const listed = (x) => x.names.filter(([n, as]) => staying.has(n) || s.given.get(as)?.stays || (s.given.get(as)?.from && !isSource(target(file, s.given.get(as).from))));
    for (const x of s.list) if (x.kind === "list") for (const [n] of listed(x)) uses.add(n);
    const givenOwn = new Set([...s.given.values()].map((g) => g.own).filter(Boolean)), back = [...restUses].filter((n) => staying.has(n));

    const lines = [], asks = new Map(), restAsks = new Map(), reads = [];
    const ask = (to, from, names) => { if (to.get(from) !== null) to.set(from, new Set([...(to.get(from) ?? []), ...names])); };
    /** An import of a source for what it does alone. */
    const readOnly = (from) => {
      const to = target(file, from), files = readsOf(to);
      if (!barrels.has(to)) { if (files.length) ask(asks, from, []); return files.length ? [`import ${quote(from)};`] : []; }
      reads.push(...files);
      return files.map((f) => `import ${quote(resolve(f))};`);
    };
    /** An import with only the names in `wanted`. Without any it still reads the file, as `effects` says. */
    const importOf = (x, wanted, to, effects) => {
      const names = x.names.filter(([, as]) => wanted.has(as) && !s.own.has(as));
      if (!names.length) {
        if (!effects) return [];
        if (x.bare) { ask(to, x.from, []); return [`import ${quote(x.from)};`]; }
        return target(file, x.from) && x.names.some(([, as]) => s.used.has(as) || [...s.given.values()].some((g) => g.from === x.from)) ? readOnly(x.from) : [];
      }
      const all = names.find(([n]) => n === "*"), def = names.find(([n]) => n === "default"), some = names.filter((n) => n !== all && n !== def);
      if (all || def) to.set(x.from, null); else ask(to, x.from, some.map(([n]) => n));
      return [`import ${[def?.[1], all && `* as ${all[1]}`, some.length && `{ ${some.map(([n, as]) => `${n} as ${as}`).join(", ")} }`].filter(Boolean).join(", ")} from ${quote(x.from)};`];
    };
    for (const x of s.list) {
      if (x.kind === "import") lines.push(...importOf(x, uses, asks, true));
      else if (x.kind === "list") { const here = listed(x); if (here.length) lines.push(`export { ${here.map(([n, as]) => `${n} as ${as}`).join(", ")} };`); }
      else if (x.kind !== "pass") { if (!moved.includes(x)) lines.push(x.code); }
      else if (isSource(target(file, x.from))) lines.push(...readOnly(x.from));
      else { lines.push(x.code); if (x.star) asks.set(x.from, null); else ask(asks, x.from, x.names.map(([n]) => n)); }
    }
    const shared = [...staying].filter((n) => givenOwn.has(n) || back.includes(n));
    if (shared.length) lines.push(`export { ${shared.map((n) => `${n} as ${alias(n)}`).join(", ")} };`);
    const rest = moved.length ? [
      ...s.list.filter((x) => x.kind === "import").flatMap((x) => importOf(x, restUses, restAsks, false)),
      ...(back.length ? [`import { ${back.map((n) => `${alias(n)} as ${n}`).join(", ")} } from ${quote(at(file))};`] : []),
      ...moved.map((x) => x.code),
      `export { ${[...leaving].filter((n) => givenOwn.has(n)).map((n) => `${n} as ${alias(n)}`).join(", ")} };`,
    ].join("\n") : null;
    halves.set(at(file), { start: lines.join("\n"), asks, rest, restAsks, reads, usesStart: back.length > 0, moved: leaving, later: new Set(stays.flatMap((x) => x.later)), restLater: new Set(moved.flatMap((x) => x.later)) });
  }

  /** The half a name is in, its file, and its name there. */
  const placeOf = (to) => {
    const h = to.own && halves.get(at(to.file));
    if (h) return [h.moved.has(to.own) ? REST : "file", to.file, alias(to.own)];
    return ["file", to.file, to.own ? [...source(to.file).given].find(([, g]) => g.own === to.own)[0] : to.name];
  };
  /** What to import in place of the file at `path` for `names` of it: `[module, name there, name asked for][]`, or `[module]` to only read it. Null where the file itself will do. */
  const facade = (path, names) => {
    const file = files.get(path);
    if (!file || !(source(file) || barrels.has(file))) return null;
    const found = [...names].sort().map((name) => [name, land(file, name)]).filter(([, to]) => to);
    if (!halves.has(path) && found.every(([, to]) => to.file === file)) return null;
    const places = found.map(([name, to]) => { const [half, where, there] = placeOf(to); return [half === REST ? `${REST}:${at(where)}` : at(where), there, name]; });
    // The file itself comes first, so what reading it does is done where it always was.
    return [...(runsAlone(path) ? [[path]] : []), ...places];
  };
  const linesOf = (places) => places.map(([from, there, name]) => (name ? `export { ${there} as ${name} } from ${quote(from)};` : `import ${quote(from)};`)).join("\n");
  /** What `import()` of the file at `path` gives where that file is cut: all its names, from both halves. Null where the file itself will do. */
  const front = (path) => {
    const file = files.get(path), places = alsoLater.has(file) && !whole.has(file) ? facade(path, allOf(file)) : null;
    return places && linesOf(places);
  };
  const exact = new Map();
  /** What a file of the start that is not cut asks of each module: only the names it uses as values. */
  const usedBy = (path) => {
    const s = start.has(files.get(path)) ? sourceOf(path) : null;
    if (!s) return undefined;
    if (!exact.has(path)) {
      const out = new Map(), listed = new Set(s.list.filter((x) => x.kind === "list").flatMap((x) => x.names.map(([n]) => n)));
      for (const x of s.list) {
        if ((x.kind !== "import" && x.kind !== "pass") || x.bare) continue;
        const names = x.kind === "pass" ? x.names : x.names.filter(([, as]) => s.used.has(as) || listed.has(as));
        if (x.star || names.some(([n]) => n === "*" || n === "default")) out.set(x.from, null);
        else if (out.get(x.from) !== null) out.set(x.from, new Set([...(out.get(x.from) ?? []), ...names.map(([n]) => n)]));
      }
      exact.set(path, out);
    }
    return exact.get(path);
  };
  /** What the module at `path` in `namespace` asks of each module it imports, where that is not all its source says. */
  const asks = (namespace, path) => { const h = halves.get(path); return namespace === REST ? h?.restAsks : namespace === "file" ? h?.asks ?? usedBy(path) : undefined; };

  /** The page's graph (esbuild-parts.mjs) with the rests in it. */
  const graphWith = ({ sizes, ...graph }) => {
    const fronts = new Map([...alsoLater].filter((file) => front(at(file))).map((file) => [file, `${ALL}:${file}`]));
    const out = {}, all = new Map(sizes), node = ([half, file]) => (half === REST ? `${REST}:${file}` : file);
    const reached = (to, names) => {
      if (!names || !(barrels.has(to) || source(to))) return [to];
      return [...readsOf(to),...[...names].map((name) => land(to, name)).filter(Boolean).map((l) => node(placeOf(l)))];
    };
    const edges = (file, half) => inputs[file].imports.flatMap((i) => {
      if (i.external) return [i];
      if (i.kind !== "import-statement") return !half || half.later.has(i.original) ? [fronts.has(i.path) ? { ...i, path: fronts.get(i.path) } : i] : [];
      if (half && !half.asks.has(i.original)) return [];
      const names = half ? half.asks.get(i.original) : at(file) ? (asks("file", at(file)) ?? asked(at(file))).get(i.original) : null;
      return [...new Set(reached(i.path, names))].map((path) => ({ path, kind: i.kind }));
    });
    for (const file of Object.keys(inputs)) {
      const h = halves.get(at(file));
      out[file] = [...edges(file, h), ...(h?.reads ?? []).map((path) => ({ path, kind: "import-statement" }))];
      if (!h?.rest) continue;
      const id = node([REST, file]);
      out[id] = [...edges(file, { asks: h.restAsks, later: h.restLater }), ...(h.usesStart ? [{ path: file, kind: "import-statement" }] : [])];
      all.set(id, Math.round(h.rest.length * 0.4));
      if (!all.has(file)) all.set(file, 0);
    }
    for (const [file, id] of fronts) {
      out[id] = [...new Set([...(barrels.has(file) ? [] : [file]), ...reached(file, allOf(file))])].map((path) => ({ path, kind: "import-statement" }));
      all.set(id, 0);
    }
    return { ...graph, entries: graph.entries.map((e) => fronts.get(e) ?? e).sort(), sizes: all, imports: out };
  };
  return { halves, facade, front, linesOf, asks, graphWith };
}

/** Gives a build the halves `planSplit` made. Put it after the barrel plugin. `asked` says what an importer asks of each module: `(namespace, path) => Map`. */
export function splitPlugin(split, asked) {
  const texts = new Map();
  return {
    name: "mini-split",
    setup(build) {
      build.onResolve({ filter: /^mini-rest:/ }, (args) => ({ path: args.path.slice(REST.length + 1), namespace: REST, sideEffects: false }));
      build.onResolve({ filter: /^[^?]*$/ }, async (args) => {
        if (args.kind !== "import-statement" || args.pluginData === PLAIN) return null;
        const names = asked(args.namespace, args.importer)?.get(args.path);
        if (!names?.size) return null;
        const to = await build.resolve(args.path, { resolveDir: args.resolveDir, importer: args.importer, kind: args.kind, namespace: args.namespace, pluginData: PLAIN });
        if (to.errors.length || to.external || to.namespace !== "file") return null;
        const path = realpathSync(to.path), places = split.facade(path, names);
        if (!places) return null;
        const id = `${path}?${[...names].sort().join(",")}`;
        texts.set(id, split.linesOf(places));
        return { path: id, namespace: FACADE, sideEffects: to.sideEffects };
      });
      build.onLoad({ filter: /.*/, namespace: FACADE }, ({ path }) => ({ contents: texts.get(path), resolveDir: dirname(path.split("?")[0]), loader: "ts" }));
      build.onLoad({ filter: /.*/, namespace: REST }, ({ path }) => ({ contents: split.halves.get(path).rest, resolveDir: dirname(path), loader: extname(path).slice(1) }));
      build.onLoad({ filter: /\.tsx?$/ }, ({ path }) => (split.halves.has(path) ? { contents: split.halves.get(path).start, resolveDir: dirname(path), loader: extname(path).slice(1) } : null));
    },
  };
}
