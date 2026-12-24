import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { allWorkers, missingIn } from "./worker-globals.mjs";

test("no app's worker names what only a page or Node has", async () => {
  const all = await allWorkers();
  assert.ok(all.length > 30, "every app with a worker is looked at");
  const bad = all.flatMap(({ app, missing }) => missing.map((m) => `${app}: ${m.name} in ${m.file}: ${m.line}`));
  assert.deepEqual(bad, [], "A worker runs in Mini's own engine: see docs/CONTRACT.md for what it has. Use the host (ctx.cap, ctx.net) or write it out.");
});

test("a name is found in what the worker imports, and an app's own thing of the same name is not", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mini-worker-"));
  try {
    writeFileSync(join(dir, "lib.ts"), "export const read = (u: string) => fetch(u);\nexport const unused = () => localStorage.length;\n");
    writeFileSync(join(dir, "worker.ts"), 'import { read } from "./lib";\nconst confirm = (o: { location: string }) => o.location;\nexport default { a: () => [read("x"), confirm({ location: "here" }), new URL("https://a.example").host] };\n');
    assert.deepEqual((await missingIn(join(dir, "worker.ts"), dir)).map(({ file, name }) => [file, name]), [["lib.ts", "fetch"]]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
