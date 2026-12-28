// Lets a bundler load only the parts of a library that a page uses.
//
// A library's `index.ts` passes on names from its other files. esbuild leaves unused code out, but when it cuts a bundle into
// parts loaded at different times it goes file by file: a part that takes one name through `index.ts` gets every file that
// any other part takes through it. So one early import of `@mini/kit` brought all of the kit a page would ever use, at start.
//
// This plugin gives each importing file an `index.ts` of its own, with only the lines for the names that file asks for. The
// files behind it stay the same single modules. Where it is not sure (an `index.ts` with code of its own, `import * as kit`),
// it leaves the import as it is.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

const NAMESPACE = "mini-barrel";
/** Marks the questions of the plugins that narrow imports, which want the usual answer. */
export const PLAIN = "mini-barrel-plain";
const COMMENT_RE = /\/\*[\s\S]*?\*\/|(^|[\s;,{}])\/\/[^\n]*/g;
const withoutComments = (text) => text.replace(COMMENT_RE, "$1");
/** One statement of a file that only passes names on. */
const PASSES_ON_RE = /\s*(?:import\s*"([^"]+)"|export\s*\*\s*from\s*"([^"]+)"|export\s*(type\s*)?\{([^}]*)\}\s*from\s*"([^"]+)")\s*;?/y;
/** `import … from "x"` and `export … from "x"`, at the start of a line. */
const FROM_RE = /^[ \t]*(import|export)\s+(type\s+(?!from\b))?([^;"'()]*?)\s*from\s*["']([^"']+)["']/gm;

/** The names in `{ a, b as c, type D }`, as `[name asked for, name given]`; types are left out. */
function namesIn(list) {
  return list.split(",").map((item) => item.trim()).filter((item) => item && !item.startsWith("type ")).map((item) => {
    const [from, to = from] = item.split(/\s+as\s+/);
    return [from, to];
  });
}

/** What a file that only passes names on holds: `{ files: in order, named: name → [file, name there], stars: files }`. Null for a file with code of its own. */
export function readBarrel(text) {
  const code = withoutComments(text), files = new Set(), named = new Map(), stars = [];
  let at = 0;
  while (code.slice(at).trim()) {
    PASSES_ON_RE.lastIndex = at;
    const m = PASSES_ON_RE.exec(code);
    if (!m) return null;
    at = PASSES_ON_RE.lastIndex;
    if (m[2]) stars.push(m[2]);
    else if (m[5] && !m[3]) for (const [from, to] of namesIn(m[4])) named.set(to, [m[5], from]);
    if (!m[3]) files.add(m[1] ?? m[2] ?? m[5]);
  }
  return named.size || stars.length ? { files: [...files], named, stars } : null;
}

/** The names a file asks of each module it imports: `specifier → Set`, or null in place of the set where it may want them all. */
export function namesAsked(text) {
  const asked = new Map();
  for (const [, , type, clause, from] of withoutComments(text).matchAll(FROM_RE)) {
    if (type) continue;
    const list = /^\{([^}]*)\}$/.exec(clause.trim());
    if (!list) asked.set(from, null);
    else if (asked.get(from) !== null) asked.set(from, new Set([...(asked.get(from) ?? []), ...namesIn(list[1]).map(([name]) => name)]));
  }
  return asked;
}

const cached = (map, key, make) => { if (!map.has(key)) map.set(key, make()); return map.get(key); };
const barrels = new Map(), asks = new Map(), given = new Map(), folders = new Map(), packages = new Map(), runs = new Map();

const barrelAt = (path) => cached(barrels, path, () => (/^index\.tsx?$/.test(basename(path)) && !path.includes("node_modules") && existsSync(path) ? readBarrel(readFileSync(path, "utf8")) : null));
const askedBy = (path) => cached(asks, path, () => (/\.[jt]sx?$/.test(path) && existsSync(path) ? namesAsked(readFileSync(path, "utf8")) : new Map()));

/** Whether reading a file does something, by the `sideEffects` of its package.json; yes when that is not plain to see. */
export function runsAlone(path) {
  const pkg = (dir) => cached(packages, dir, () => {
    const at = join(dir, "package.json");
    if (existsSync(at)) return { dir, effects: JSON.parse(readFileSync(at, "utf8")).sideEffects ?? true };
    return dirname(dir) === dir ? { dir, effects: true } : pkg(dirname(dir));
  });
  const { dir, effects } = pkg(dirname(path));
  if (!Array.isArray(effects)) return Boolean(effects);
  const file = relative(dir, path).replaceAll("\\", "/");
  return effects.some((e) => (e.startsWith("**/*.") && !/[*{]/.test(e.slice(5)) ? file.endsWith(e.slice(4)) : /[*{]/.test(e) ? true : e.replace(/^\.\//, "") === file));
}

/** The names each `export * from` of a barrel gives. */
const starsOf = (esbuild, path) => cached(given, path, async () => {
  const { stars } = barrelAt(path), out = new Map();
  if (!stars.length) return out;
  const res = await esbuild.build({
    entryPoints: Object.fromEntries(stars.map((_, i) => [`s${i}`, `mini-star:${i}`])),
    bundle: true, format: "esm", write: false, metafile: true, outdir: "stars", jsx: "automatic", jsxImportSource: "preact", logLevel: "error",
    plugins: [{
      name: "mini-stars",
      setup(b) {
        b.onResolve({ filter: /^mini-star:/ }, (args) => ({ path: args.path.slice("mini-star:".length), namespace: "mini-star" }));
        b.onLoad({ filter: /.*/, namespace: "mini-star" }, (args) => ({ contents: `export * from ${JSON.stringify(stars[Number(args.path)])};`, resolveDir: dirname(path), loader: "ts" }));
        b.onResolve({ filter: /\?|\.(?:css|svg|png|webp|woff2)$/ }, (args) => ({ path: args.path, external: true }));
      },
    }],
  });
  for (const o of Object.values(res.metafile.outputs)) if (o.entryPoint) out.set(stars[Number(o.entryPoint.split(":").pop())], new Set(o.exports));
  return out;
});

/** Which of a barrel's files hold `names`: `file → [name there, name asked for][]`. A name of none of them is a type. */
function filesOf(barrel, stars, names) {
  const out = new Map();
  for (const name of [...names].sort()) {
    const [file, from] = barrel.named.get(name) ?? [barrel.stars.find((s) => stars.get(s)?.has(name)), name];
    if (file) out.set(file, [...(out.get(file) ?? []), [from, name]]);
  }
  return out;
}

/**
 * Narrows every library's `index.ts` in a build to what each importing file asks of it. `made` holds the text of files that
 * other plugins make up: `namespace → (path) => text`. `asks` says what a module asks for where that is not what its source says
 * (esbuild-split.mjs): `(namespace, path) => asked | undefined`. `narrow` is filled with the narrowed ones: `id → { text, dir, asked }`.
 * @param {typeof import("esbuild")} esbuild
 */
export function barrelPlugin(esbuild, { made = {}, asks = () => undefined, narrow = new Map() } = {}) {
  /** False for the many imports of one plain file, which need no closer look. */
  const mayBeBarrel = (dir, to) => (to.startsWith(".")
    ? /(?:^|\/)(?:index(?:\.tsx?)?|\.\.?)$/.test(to) || cached(folders, resolve(dir, to), () => existsSync(resolve(dir, to, "index.ts")) || existsSync(resolve(dir, to, "index.tsx")))
    : to.startsWith("@mini"));
  return {
    name: "mini-barrels",
    setup(build) {
      const askedIn = { file: (path) => asks("file", path) ?? askedBy(path), "mini-rest": (path) => asks("mini-rest", path), [NAMESPACE]: (id) => narrow.get(id)?.asked };
      for (const [namespace, text] of Object.entries(made)) askedIn[namespace] = (path) => namesAsked(text(path));
      /** The files of a barrel that every importer keeps, whatever it asks for. */
      const kept = (path) => cached(runs, path, async () => {
        const at = await Promise.all(barrelAt(path).files.map(async (file) => [file, await build.resolve(file, { resolveDir: dirname(path), importer: path, kind: "import-statement", pluginData: PLAIN })]));
        return new Set(at.filter(([, to]) => to.namespace !== "file" || runsAlone(to.path)).map(([file]) => file));
      });
      build.onResolve({ filter: /^[^?]*$/ }, async (args) => {
        if (args.pluginData === PLAIN || args.kind !== "import-statement" || !(args.namespace in askedIn) || !mayBeBarrel(args.resolveDir, args.path)) return null;
        const names = askedIn[args.namespace](args.importer)?.get(args.path);
        if (!names) return null;
        const at = await build.resolve(args.path, { resolveDir: args.resolveDir, importer: args.importer, kind: args.kind, namespace: args.namespace, pluginData: PLAIN });
        if (at.errors.length || at.external || at.namespace !== "file") return null;
        const path = realpathSync(at.path), barrel = barrelAt(path);
        if (!barrel) return null;
        const [stars, keep] = await Promise.all([starsOf(esbuild, path), kept(path)]), asked = filesOf(barrel, stars, names);
        const id = `${path}?${[...names].sort().join(",")}`;
        narrow.set(id, {
          text: barrel.files.flatMap((file) => [
            ...(keep.has(file) ? [`import ${JSON.stringify(file)};`] : []),
            ...(asked.has(file) ? [`export { ${asked.get(file).map(([from, name]) => `${from} as ${name}`).join(", ")} } from ${JSON.stringify(file)};`] : []),
          ]).join("\n"),
          dir: dirname(path),
          asked: new Map([...asked].map(([file, list]) => [file, new Set(list.map(([from]) => from))])),
        });
        return { path: id, namespace: NAMESPACE, sideEffects: at.sideEffects, watchFiles: [path] };
      });
      build.onLoad({ filter: /.*/, namespace: NAMESPACE }, (args) => ({ contents: narrow.get(args.path).text, resolveDir: narrow.get(args.path).dir, loader: "ts" }));
    },
  };
}

/**
 * The import graph of a build made without `barrelPlugin`, as it would be with it: `file → imports`, as in the metafile's
 * `inputs`. `extra` adds files that exist only on paper: `path → { specifier of one of its imports: names }`, resolved as
 * `resolved` says (`specifier → path`).
 */
export async function narrowed(esbuild, inputs, { extra = {}, resolved = {} } = {}) {
  const at = (file) => (file.includes("node_modules") || !existsSync(resolve(file)) ? null : realpathSync(resolve(file)));
  const barrelsHere = new Map();
  for (const file of Object.keys(inputs)) {
    const path = at(file), barrel = path && barrelAt(path);
    if (barrel) barrelsHere.set(file, { barrel, path, stars: await starsOf(esbuild, path), to: new Map(inputs[file].imports.map((i) => [i.original, i.path])) });
  }
  const reached = (file, names) => {
    const b = barrelsHere.get(file);
    if (!b || !names) return [file];
    const asked = filesOf(b.barrel, b.stars, names);
    return b.barrel.files.flatMap((f) => {
      const to = b.to.get(f), whole = to && at(to);
      if (!to) return [];
      return [...(!whole || runsAlone(whole) ? [to] : []), ...(asked.has(f) ? reached(to, new Set(asked.get(f).map(([from]) => from))) : [])];
    });
  };
  const out = {};
  for (const [file, { imports }] of Object.entries(inputs)) {
    const path = at(file), asked = path ? askedBy(path) : new Map();
    out[file] = imports.flatMap((i) => (i.kind === "import-statement" && !i.external && barrelsHere.has(i.path) ? reached(i.path, asked.get(i.original)).map((to) => ({ path: to, kind: i.kind })) : [i]));
  }
  for (const [file, wants] of Object.entries(extra)) out[file] = Object.entries(wants).flatMap(([from, names]) => reached(resolved[from], names).map((path) => ({ path, kind: "import-statement" })));
  return out;
}

/** Where the names of each `index.ts` among a build's `inputs` are: `is` such a file, and `of` a name of it, `[specifier, name there]`. */
export async function barrelNames(esbuild, inputs) {
  const found = new Map();
  for (const file of Object.keys(inputs)) {
    const path = file.includes("node_modules") || !existsSync(resolve(file)) ? null : realpathSync(resolve(file)), barrel = path && barrelAt(path);
    if (barrel) found.set(file, { barrel, stars: await starsOf(esbuild, path) });
  }
  return {
    is: (file) => found.has(file),
    of(file, name) { const { barrel, stars } = found.get(file), [at] = filesOf(barrel, stars, [name]); return at ? [at[0], at[1][0][0]] : null; },
  };
}

/** The names the file at `path` asks of each module it imports (`namesAsked`). */
export const namesAskedBy = (path) => askedBy(path);
