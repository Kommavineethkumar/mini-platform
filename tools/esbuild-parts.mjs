// Decides which files of a page are loaded together.
//
// With `splitting`, esbuild makes one file of every set of modules that the same entries reach. A page with many parts loaded
// later ends up reading hundreds of small files before it starts: each later part shares a slightly different set with the
// start. Yet whatever the page has at start is there when a later part arrives, so those sets need not be apart.
//
// `planParts` works that out from a first build's metafile, and `partsPlugin` tells it to a second one: a module counts as
// reached by every entry that finds it loaded already. No entry loads more for it. For modules without side effects (the kit
// and the SDK) `perFile` also joins small files when the bytes an entry then loads without need cost less than the file saved.
import { readFileSync } from "node:fs";
import { basename, dirname, extname, resolve } from "node:path";

const bits = (n) => { let c = 0; while (n) { n &= n - 1n; c++; } return c; };

/** What a build's metafile says of its modules: `{ entries, sizes, imports }`. */
export function graphOf({ inputs, outputs }) {
  const sizes = new Map(), entries = [];
  for (const [path, o] of Object.entries(outputs)) {
    if (!path.endsWith(".js")) continue;
    if (o.entryPoint) entries.push(o.entryPoint);
    for (const [file, { bytesInOutput }] of Object.entries(o.inputs)) sizes.set(file, (sizes.get(file) ?? 0) + bytesInOutput);
  }
  return { entries: entries.sort(), sizes, imports: Object.fromEntries(Object.entries(inputs).map(([file, { imports }]) => [file, imports])) };
}

/** Which modules each entry of a graph reaches at once, and which it finds loaded: `reach` and `there`, `module → mask of entries`. */
export function readEntries({ entries, sizes, imports }) {
  const next = (file, kind) => (imports[file] ?? []).filter((i) => i.kind === kind && !i.external).map((i) => i.path);
  const reach = new Map();
  entries.forEach((entry, i) => {
    const bit = 1n << BigInt(i), queue = [entry];
    while (queue.length) {
      const file = queue.pop(), had = reach.get(file) ?? 0n;
      if (had & bit || !sizes.has(file)) continue;
      reach.set(file, had | bit);
      queue.push(...next(file, "import-statement"));
    }
  });
  // An entry that others load later finds what every one of them has.
  const parents = entries.map(() => 0n), at = new Map(entries.map((e, i) => [e, i]));
  for (const [file, mask] of reach) for (const later of next(file, "dynamic-import")) if (at.has(later)) parents[at.get(later)] |= mask;
  const files = [...reach.keys()], has = entries.map((_, i) => new Set(parents[i] ? files : files.filter((f) => reach.get(f) & (1n << BigInt(i)))));
  for (let changed = true; changed;) {
    changed = false;
    entries.forEach((_, i) => {
      if (!parents[i]) return;
      const bit = 1n << BigInt(i), from = entries.map((_, p) => p).filter((p) => p !== i && parents[i] & (1n << BigInt(p)));
      for (const f of has[i]) if (!(reach.get(f) & bit) && !(from.length && from.every((p) => has[p].has(f)))) { has[i].delete(f); changed = true; }
    });
  }
  const there = new Map(files.map((f) => [f, 0n]));
  has.forEach((set, i) => { for (const f of set) there.set(f, there.get(f) | (1n << BigInt(i))); });
  return { reach, there, next };
}

/**
 * The parts to load together: `[{ files, entries }]`, each a set of modules and the entries to count as reaching them.
 * `perFile` is how many bytes loaded without need one file less is worth; leave it at 0 where modules have side effects.
 */
export function planParts(graph, { perFile = 0 } = {}) {
  const { entries, sizes } = graph, { reach, there, next } = readEntries(graph);
  let groups = new Map();
  const put = (mask, files) => { const g = groups.get(mask) ?? { mask, files: [], size: 0 }; for (const f of files) { g.files.push(f); g.size += sizes.get(f); } groups.set(mask, g); };
  for (const file of [...there.keys()].sort()) if (!entries.includes(file)) put(there.get(file), [file]);
  while (perFile > 0) {
    // What joining a group to a wider one adds to the entries that did not have it, with all it needs.
    let best = null;
    const list = [...groups.values()], groupOf = new Map(list.flatMap((g) => g.files.map((f) => [f, g])));
    const needs = new Map(list.map((g) => {
      const seen = new Set([g]), queue = [g];
      while (queue.length) for (const f of queue.pop().files) for (const n of next(f, "import-statement")) { const o = groupOf.get(n); if (o && !seen.has(o)) { seen.add(o); queue.push(o); } }
      return [g, [...seen]];
    }));
    const added = (g, extra) => needs.get(g).reduce((sum, n) => sum + n.size * bits(extra & ~n.mask), 0);
    for (const a of list) for (const b of list) {
      if (a.mask >= b.mask) continue;
      const both = a.mask | b.mask, gain = perFile * bits(a.mask & b.mask) - added(a, both & ~a.mask) - added(b, both & ~b.mask);
      if (gain > 0 && (!best || gain > best.gain)) best = { gain, a, b, both };
    }
    if (!best) break;
    const { a, b, both } = best, extra = new Map();
    for (const g of [a, b]) for (const n of needs.get(g)) extra.set(n, (extra.get(n) ?? n.mask) | (both & ~g.mask ? both : 0n));
    groups = new Map();
    for (const g of list) put(g === a || g === b ? both : (extra.get(g) ?? g.mask), g.files);
  }
  // A group that a single entry reaches is in that entry's own file already.
  const apart = (g) => g.files.some((f) => reach.get(f) !== g.mask) && bits(g.files.reduce((all, f) => all | reach.get(f), 0n)) > 1;
  return [...groups.values()].filter(apart).map((g) => ({ files: g.files, entries: entries.filter((_, i) => g.mask & (1n << BigInt(i))) }));
}

/** Entries that are also a plain import of other files: `path → whether it has a default export`. */
function sharedEntries(metafile) {
  const plain = new Set(Object.values(metafile.inputs).flatMap((f) => f.imports.filter((i) => i.kind === "import-statement").map((i) => i.path)));
  return new Map(Object.values(metafile.outputs).filter((o) => o.entryPoint && plain.has(o.entryPoint)).map((o) => [o.entryPoint, o.exports.includes("default")]));
}

const PART = "mini-part:";
/** The second half of a file (esbuild-split.mjs). */
const REST = "mini-rest:";
/** The module that `import()` loads for a file in two halves, in a graph. */
const ALL = /^mini-all:/;

/**
 * A second build of the entries of `metafile`, with the parts `planParts` made of it. Put it before plugins that load files.
 * `front` gives the text of what `import()` of a file loads, for a file in two halves.
 */
export function partsPlugin(metafile, parts, { workingDir = process.cwd(), front = () => null } = {}) {
  const at = (file) => resolve(workingDir, file), byEntry = new Map();
  parts.forEach((p, i) => { for (const e of p.entries.map((e) => at(e.replace(ALL, "")))) byEntry.set(e, [...(byEntry.get(e) ?? []), i]); });
  // What is tied to an entry goes to whoever imports its file, so an entry that others import plainly gets a file in front of it.
  const shared = new Map([...sharedEntries(metafile)].map(([file, named]) => [at(file), named]).filter(([file]) => byEntry.has(file) || front(file)));
  // A library that is no module (`module.exports`) runs inside a function, where an import of a part that waits as it is read cannot stand.
  // It takes nothing from a part, so it stays as it is.
  for (const [file, { format }] of Object.entries(metafile.inputs)) if (format === "cjs" && !shared.has(at(file))) byEntry.delete(at(file));
  const lines = (file) => (byEntry.get(file) ?? []).map((i) => `import "${PART}${i}";`).join("\n");
  return {
    name: "mini-parts",
    setup(build) {
      build.onResolve({ filter: /^mini-part:/ }, (args) => ({ path: args.path.slice(PART.length), namespace: "mini-part", sideEffects: true }));
      // An import that takes nothing keeps no code alive; it only says the entry reaches the file.
      build.onLoad({ filter: /.*/, namespace: "mini-part" }, (args) => ({ contents: parts[Number(args.path)].files.filter((f) => f.startsWith(REST) || !/^[a-z-]{2,}:/.test(f)).map((f) => `import ${JSON.stringify(f.startsWith(REST) ? `${REST}${at(f.slice(REST.length))}` : at(f))};`).join("\n"), resolveDir: workingDir, loader: "js" }));
      build.onResolve({ filter: /^[^?]*$/ }, async (args) => {
        if (args.kind !== "dynamic-import" || args.pluginData === PART) return null;
        const to = await build.resolve(args.path, { resolveDir: args.resolveDir, importer: args.importer, kind: args.kind, namespace: args.namespace, pluginData: PART });
        return !to.errors.length && shared.has(to.path) ? { path: to.path, namespace: "mini-later" } : null;
      });
      build.onLoad({ filter: /.*/, namespace: "mini-later" }, ({ path }) => {
        const file = JSON.stringify(path);
        return { contents: `${front(path) ?? `export * from ${file};\n${shared.get(path) ? `export { default } from ${file};\n` : ""}`}\n${lines(path)}`, resolveDir: dirname(path), loader: "ts" };
      });
      build.onLoad({ filter: /\.[jt]sx?$/ }, ({ path }) => (byEntry.has(path) && !shared.has(path) ? { contents: `${readFileSync(path, "utf8")}\n${lines(path)}`, loader: extname(path).slice(1) } : null));
    },
  };
}

/** A built page's files without the empty ones (all a part leaves behind) and the imports of them. */
export function withoutEmpty(files) {
  const isEmpty = (f) => f.path.endsWith(".js") && !f.text.trim();
  const empty = new Set(files.filter(isEmpty).map((f) => basename(f.path)));
  if (!empty.size) return files;
  return files.filter((f) => !isEmpty(f)).map((f) => {
    if (!f.path.endsWith(".js")) return f;
    const text = f.text.replace(/\bimport"(?:\.|\/assets)\/([^"]+)";/g, (line, name) => (empty.has(name) ? "" : line));
    return text === f.text ? f : { path: f.path, text, contents: Buffer.from(text) };
  });
}
