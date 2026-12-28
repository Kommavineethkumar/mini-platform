import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { barrelNames, barrelPlugin, narrowed, namesAskedBy, runsAlone } from "./esbuild-barrels.mjs";
import { graphOf, partsPlugin, planParts } from "./esbuild-parts.mjs";
import { planSplit, readStatements, splitPlugin } from "./esbuild-split.mjs";

const req = createRequire(import.meta.url), esbuild = createRequire(req.resolve("vite/package.json"))("esbuild");
const long = (name) => `"${name} ${"x".repeat(240)}"`;

/** Builds `files` as a page that starts with `main.ts`: its texts, its halves, and a way to run it. */
async function page(t, files) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "mini-split-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text); }
  const options = { entryPoints: { index: join(dir, "main.ts") }, bundle: true, format: "esm", splitting: true, metafile: true, write: false, outdir: join(dir, "out"), outExtension: { ".js": ".mjs" }, logLevel: "error" };
  const { metafile: { inputs }, metafile } = await esbuild.build({ ...options, outExtension: {} });
  const entries = graphOf(metafile).entries, imports = await narrowed(esbuild, inputs);
  const roots = Object.keys(inputs).filter((f) => resolve(f) === join(dir, "main.ts"));
  const split = planSplit({ inputs, imports, roots, entries, asked: namesAskedBy, barrel: await barrelNames(esbuild, inputs), runsAlone });
  const narrow = new Map(), asked = (namespace, path) => narrow.get(path)?.asked ?? split.asks(namespace, path) ?? (namespace === "file" ? namesAskedBy(path) : undefined);
  const res = await esbuild.build({ ...options, plugins: [partsPlugin(metafile, planParts(split.graphWith({ ...graphOf(metafile), imports })), { front: split.front }), barrelPlugin(esbuild, { narrow, asks: split.asks }), splitPlugin(split, asked)] });
  const texts = new Map(res.outputFiles.map((f) => [basename(f.path), f.text])), start = new Set(["index.mjs"]);
  for (const name of start) for (const [, to] of texts.get(name).matchAll(/^(?:import|export)\b[^"]*"\.\/([^"]+)"/gm)) start.add(to);
  return {
    split, graph: split.graphWith({ ...graphOf(metafile), imports }), half: (name) => split.halves.get(join(dir, name)),
    start: [...start].map((name) => texts.get(name)).join("\n"), all: [...texts.values()].join("\n"),
    async run() { mkdirSync(join(dir, "out"), { recursive: true }); for (const [name, text] of texts) writeFileSync(join(dir, "out", name), text); return import(pathToFileURL(join(dir, "out/index.mjs")).href); },
  };
}

test("what only a later part uses of a file is loaded with that part, and works there", async (t) => {
  const p = await page(t, {
    "main.ts": `import { small } from "./both";\nexport const now = small();\nexport const open = () => import("./later").then((m) => m.run());`,
    "later.ts": `import { big, small, step } from "./both";\nexport const run = () => [big(), small(), step(), step()];`,
    "both.ts": `const PREFIX = "a";\nconst WORDS = ${long("later words")};\nlet n = 0;\nexport const small = () => PREFIX;\nexport function big() { return PREFIX + WORDS.slice(0, 5); }\nexport function step() { return ++n; }`,
  });
  assert.doesNotMatch(p.start, /later words/);
  assert.match(p.all, /later words/);
  const m = await p.run();
  assert.equal(m.now, "a");
  assert.deepEqual(await m.open(), ["alater", "a", 1, 2]);
});

test("what sets a variable the start reads stays with it", async (t) => {
  const p = await page(t, {
    "main.ts": `import { count } from "./both";\nexport const now = () => count();\nexport const open = () => import("./later").then((m) => m.run());`,
    "later.ts": `import { add, words } from "./both";\nexport const run = () => { add(); [add].forEach((f) => f()); return words; };`,
    "both.ts": `let n = 0;\nexport const count = () => n;\nexport const add = () => { n += 1; };\nexport const words = ${long("later words")};`,
  });
  assert.doesNotMatch(p.start, /later words/);
  const m = await p.run();
  await m.open();
  assert.equal(m.now(), 2);
});

test("everything with an effect is done at the start, in the order of the sources", async (t) => {
  const p = await page(t, {
    "main.ts": `import "./log";\nimport { a } from "./a";\nexport const now = [...globalThis.miniSplitLog, a];\nexport const open = () => import("./later").then((m) => m.run());`,
    "log.ts": `globalThis.miniSplitLog = [];`,
    "later.ts": `import { big } from "./a";\nexport const run = () => big();`,
    "a.ts": `import { deep } from "./deep";\nimport { made } from "./made";\nglobalThis.miniSplitLog.push("a");\nexport const a = 1;\nexport const big = () => [deep(), made, ${long("later words")}.length];`,
    "deep.ts": `globalThis.miniSplitLog.push("deep");\nexport const deep = () => ${long("deep words")}.length;`,
    "made.ts": `const make = () => { globalThis.miniSplitLog.push("made"); return 7; };\nexport const made = make();`,
  });
  assert.doesNotMatch(p.start, /later words|deep words/);
  const m = await p.run();
  assert.deepEqual(m.now, ["deep", "made", "a", 1]);
  assert.deepEqual(await m.open(), [251, 7, 252]);
  assert.deepEqual(globalThis.miniSplitLog, ["deep", "made", "a"]);
});

test("names are found through files that pass them on, under other names, and through an index", async (t) => {
  const p = await page(t, {
    "main.ts": `import { one } from "./lib";\nimport { viaA } from "./pass";\nexport const now = one + viaA;\nexport const open = () => import("./later").then((m) => m.run());`,
    "later.ts": `import { two } from "./lib";\nimport { viaB, viaC as c, viaD } from "./pass";\nexport const run = () => [two().length, viaB().length, c().length, viaD().length];`,
    "lib/index.ts": `export * from "./parts";`,
    "lib/parts.ts": `export const one = 1;\nexport const two = () => ${long("two")};`,
    "pass.ts": `import { c } from "./from";\nexport { a as viaA, b as viaB } from "./from";\nexport { c as viaC };\nexport * from "./more";`,
    "from.ts": `export const a = 2;\nexport const b = () => ${long("bee")};\nexport const c = () => ${long("cee")};`,
    "more.ts": `export function viaD() { return ${long("dee")}; }`,
  });
  assert.doesNotMatch(p.start, /two x|bee x|cee x|dee x/);
  const m = await p.run();
  assert.equal(m.now, 3);
  assert.deepEqual(await m.open(), [244, 244, 244, 244]);
});

test("a file asked for as a whole is left alone", async (t) => {
  const p = await page(t, {
    "main.ts": `import { small } from "./all";\nexport const now = small;\nexport const open = () => import("./later");`,
    "later.ts": `import * as all from "./all";\nexport const run = (name: "big") => all[name]().length;`,
    "all.ts": `export const small = 1;\nexport const big = () => ${long("later words")};`,
  });
  assert.equal(p.split.halves.size, 0);
  assert.equal((await (await p.run()).open()).run("big"), 252);
});

test("a file of the start that import() loads too gives all its names, and only what the start uses comes early", async (t) => {
  const p = await page(t, {
    "main.ts": `import { count, small } from "./own";\nexport const now = [small, count()];\nexport const alone = () => import("./own");`,
    "own.ts": `let n = 0;\nexport const count = () => ++n;\nexport const small = 1;\nexport const big = () => ${long("later words")};\nexport * from "./more";\nexport default "own";`,
    "more.ts": `export const more = () => ${long("more words")};`,
  });
  assert.doesNotMatch(p.start, /later words|more words/);
  const m = await p.run(), own = await m.alone();
  assert.deepEqual(m.now, [1, 1]);
  assert.deepEqual(Object.keys(own).sort(), ["big", "count", "default", "more", "small"]);
  assert.deepEqual([own.big().length, own.more().length, own.default, own.count()], [252, 251, "own", 2]);
});

test("a value made from something that may change, or by a call, is made where it was", async (t) => {
  const p = await page(t, {
    "main.ts": `import { list } from "./both";\nlist.push(4);\nexport const now = list.length;\nexport const open = () => import("./later").then((m) => m.run());`,
    "later.ts": `import { copy, first, plain, words } from "./both";\nexport const run = () => [copy, first, plain.list.length, words.length];`,
    "both.ts": `export const list = [1, 2, 3];\nexport const copy = [...list];\nexport const first = list.map((x) => x * 2)[0];\nexport const plain = { list };\nexport const words = ${long("later words")};`,
  });
  assert.doesNotMatch(p.start, /later words/);
  const m = await p.run();
  assert.deepEqual(await m.open(), [[1, 2, 3], 2, 4, 252]);
});

test("the graph has each rest behind the parts that need it, and none behind the start", async (t) => {
  const p = await page(t, {
    "main.ts": `import { small } from "./both";\nexport const now = small;\nexport const open = () => import("./later");`,
    "later.ts": `import { big } from "./both";\nexport const run = () => big();`,
    "both.ts": `export const small = 1;\nconst load = () => import("./deeper");\nexport const big = () => [load, small, ${long("later words")}];`,
    "deeper.ts": `export const deeper = 1;`,
  });
  const at = (name) => Object.keys(p.graph.imports).find((f) => f.endsWith(name) && !f.startsWith("mini-rest:")), rest = `mini-rest:${at("both.ts")}`;
  assert.deepEqual(p.graph.imports[at("later.ts")].map((i) => i.path).sort(), [at("both.ts"), rest].sort());
  assert.deepEqual(p.graph.imports[at("main.ts")].filter((i) => i.kind === "import-statement").map((i) => i.path), [at("both.ts")]);
  assert.deepEqual(p.graph.imports[at("both.ts")], []);
  assert.deepEqual(p.graph.imports[rest].map((i) => i.kind).sort(), ["dynamic-import", "import-statement"]);
});

test("a statement's uses leave out types and names of members, and say what is set", () => {
  const [a, b] = readStatements(`export const f = (x: Shape): Kind => ({ key: use(x.member), short });\nfunction g() { total += 1; [left] = [1]; other.field = 2; void import("./part"); }`);
  assert.deepEqual([...a.uses].sort(), ["short", "use", "x"]);
  assert.deepEqual([...b.sets].sort(), ["left", "total"]);
  assert.deepEqual(b.later, ["./part"]);
  assert.equal(readStatements(`export = {};`), null);
  assert.deepEqual(readStatements(`const a = signal(0), b = 1;\nclass C extends D { static x = go(); }\nconst e = window;`).map((s) => s.plain), [false, false, true]);
});

test("a file that gives another one as one name is cut too, and that other one stays whole", async (t) => {
  const p = await page(t, {
    "main.ts": `import { small } from "./index";\nexport const now = small;\nexport const open = () => import("./later").then((m) => m.run());`,
    "later.ts": `import { big, rules } from "./index";\nexport const run = () => [big().length, rules.one, rules.two()];`,
    "index.ts": `export * from "./both";\nexport * as rules from "./rules";\nexport const SCHEMA = 1;`,
    "both.ts": `export const small = 1;\nexport const big = () => ${long("later words")};`,
    "rules.ts": `export const one = 1;\nexport const two = () => one + 1;`,
  });
  assert.doesNotMatch(p.start, /later words/);
  const m = await p.run();
  assert.equal(m.now, 1);
  assert.deepEqual(await m.open(), [252, 1, 2]);
});

test("an index that import() loads too gives all its names, and the start has only what it asks for", async (t) => {
  const p = await page(t, {
    "main.ts": `import { small } from "./lib";\nexport const now = small;\nexport const all = () => import("./lib");`,
    "lib/index.ts": `export { small, big as large } from "./both";\nexport * from "./more";`,
    "lib/both.ts": `export const small = 1;\nexport const big = () => ${long("later words")};`,
    "lib/more.ts": `export type More = string;\nexport const more = (): More => ${long("more words")};`,
    "lib/package.json": `{ "sideEffects": false }`,
  });
  assert.doesNotMatch(p.start, /later words|more words/);
  const all = await (await p.run()).all();
  assert.deepEqual([Object.keys(all).sort(), all.small, all.large().length, all.more().length], [["large", "more", "small"], 1, 252, 251]);
});

test("a file the start reaches but uses nothing of, which passes on all of a file that is cut, works later", async (t) => {
  const p = await page(t, {
    "main.ts": `import { small } from "./both";\nimport { quick } from "./mid";\nexport const now = [small, quick];\nexport const open = () => import("./later").then((m) => m.run());`,
    "mid.ts": `import { read } from "./notes";\nexport const quick = 2;\nexport const slow = () => [read(), ${long("slow words")}];`,
    "later.ts": `import { slow } from "./mid";\nimport { big, read } from "./notes";\nexport const run = () => [slow()[0], big().length, read()];`,
    "notes.ts": `import { big } from "./both";\nexport * from "./both";\nexport const read = () => big().length;`,
    "both.ts": `export const small = 1;\nexport const big = () => ${long("later words")};`,
    "package.json": `{ "sideEffects": false }`,
  });
  assert.doesNotMatch(p.start, /later words|slow words/);
  assert.deepEqual(await (await p.run()).open(), [252, 252, 252]);
});
