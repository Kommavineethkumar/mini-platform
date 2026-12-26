import assert from "node:assert/strict";
import { test } from "node:test";
import { namesAsked, readBarrel } from "./esbuild-barrels.mjs";
import { planParts, withoutEmpty } from "./esbuild-parts.mjs";

test("a file that only passes names on is read, and one with code of its own is not", () => {
  const barrel = readBarrel(`// all of it\nimport "./runs";\nexport { A, B as C, type D } from "./ab"; // two\nexport type { E } from "./e";\nexport * from "./rest";\n`);
  assert.deepEqual(barrel.files, ["./runs", "./ab", "./rest"]);
  assert.deepEqual([...barrel.named], [["A", ["./ab", "A"]], ["C", ["./ab", "B"]]]);
  assert.deepEqual(barrel.stars, ["./rest"]);
  assert.equal(readBarrel(`export { A } from "./a";\nexport const b = 1;`), null);
  assert.equal(readBarrel(`export * as all from "./a";`), null);
});

test("the names a file asks for: aliases and several statements count, types do not, and all of a module is said as such", () => {
  const asked = namesAsked(`import {\n  A, // first\n  B as C,\n  type D,\n} from "kit";\nexport { E } from "kit";\nimport type { F } from "kit";\nimport * as all from "sdk";\nimport "plain";\nimport one from "one";\n/* import { no } from "kit"; */`);
  assert.deepEqual([...asked.get("kit")], ["A", "B", "E"]);
  assert.equal(asked.get("sdk"), null);
  assert.equal(asked.get("one"), null);
  assert.ok(asked.has("sdk") && !asked.has("plain"));
});

/** `{ entry or module: [size, plain imports, later imports] }` as a graph. */
const graph = (files, entries) => ({
  entries: [...entries].sort(),
  sizes: new Map(Object.entries(files).map(([f, [size]]) => [f, size])),
  imports: Object.fromEntries(Object.entries(files).map(([f, [, now = [], later = []]]) => [f, [...now.map((path) => ({ path, kind: "import-statement" })), ...later.map((path) => ({ path, kind: "dynamic-import" }))]])),
});
const partOf = (parts, file) => parts.find((p) => p.files.includes(file))?.entries;

test("what the start has loaded is one part, whichever later parts also use it", () => {
  const parts = planParts(graph({ start: [1, ["a", "b", "c"], ["x", "y"]], x: [1, ["a", "p"]], y: [1, ["b", "p"]], a: [10], b: [10], c: [10], p: [10] }, ["start", "x", "y"]));
  assert.deepEqual([...parts.find((p) => p.files.includes("a")).files].sort(), ["a", "b", "c"]);
  assert.deepEqual(partOf(parts, "a"), ["start", "x", "y"]);
  assert.equal(partOf(parts, "p"), undefined, "a set that only later parts reach is as it was");
});

test("a later part counts on nothing that only some of the parts before it have", () => {
  const parts = planParts(graph({ start: [1, ["a"], ["x", "y"]], x: [1, ["q", "a"], ["z"]], y: [1, [], ["z"]], z: [1, ["q"]], a: [10], q: [10] }, ["start", "x", "y", "z"]));
  assert.equal(partOf(parts, "q"), undefined);
  assert.deepEqual(partOf(parts, "a"), ["start", "x", "y", "z"]);
});

test("small files are joined when what an entry then loads without need costs less than the file", () => {
  const files = { one: [0, ["both", "mine"]], two: [0, ["both"]], both: [1000], mine: [50] };
  assert.equal(partOf(planParts(graph(files, ["one", "two"])), "mine"), undefined);
  const joined = planParts(graph(files, ["one", "two"]), { perFile: 100 });
  assert.deepEqual(partOf(joined, "mine"), ["one", "two"]);
  assert.equal(partOf(planParts(graph({ ...files, mine: [500] }, ["one", "two"]), { perFile: 100 }), "mine"), undefined);
});

test("empty files go, and so do the imports of them", () => {
  const file = (path, text) => ({ path, text, contents: Buffer.from(text) });
  const out = withoutEmpty([file("/o/assets/a.js", `import"./e.js";import"/assets/e.js";import{x}from"./b.js";x();`), file("/o/assets/b.js", "export{x}"), file("/o/assets/e.js", "\n")]);
  assert.deepEqual(out.map((f) => f.path), ["/o/assets/a.js", "/o/assets/b.js"]);
  assert.equal(Buffer.from(out[0].contents).toString(), `import{x}from"./b.js";x();`);
});
