// See a value when it runs (Labs): what stands beside a line, and that it claims no more than is known.
import { expect, it } from "vitest";
import type { ValuesState } from "@mini/sdk/shown-values";
import { type About, mayRun, noteFor } from "../src/seevalue/words";

const run = (id: string, startedAt: number, endedAt: number | null, command: string | null = "node a.js", exit: number | null = endedAt === null ? null : 0) => ({ id, command, folder: "/w", startedAt, endedAt, exit });
const about = (o: Partial<About> = {}): About => ({ id: "aaaa", path: "src/a.js", family: "js", savedAt: 100, here: () => true, ...o });
const s = (runs: ValuesState["runs"], ...places: ValuesState["places"]): ValuesState => ({ v: 1, runs, places });
const said = (st: ValuesState, o?: Partial<About>) => { const n = noteFor(st, about(o)); return [n.value, n.words]; };

it("the last value, and how often when it was more than once", () => {
  expect(said(s([run("r", 200, 300)], { id: "aaaa", run: "r", n: 1, last: "12" }))).toEqual(["12", ""]);
  expect(said(s([run("r", 200, 300)], { id: "aaaa", run: "r", n: 1200, last: "12" }))).toEqual(["12", "ran 1,200 times"]);
  expect(said(s([run("r", 200, 300)], { id: "aaaa", run: "r", n: 1, last: "" }))).toEqual(["(empty)", ""]);
});

it("before there is one: save it, run it, or on its way", () => {
  expect(said(s([]), { savedAt: null })).toEqual([null, "save the file, then run it"]);
  expect(said(s([]))).toEqual([null, "not run yet"]);
  expect(said(s([run("r", 200, null)]))).toEqual([null, "not reached yet"]);
  // A run from before the line was there says nothing about it.
  expect(said(s([run("r", 50, 60)]))).toEqual([null, "not run yet"]);
});

it("did not run: only of a command that may have run it, in this folder, and it says which", () => {
  const n = noteFor(s([run("r", 200, 300)]), about());
  expect([n.value, n.words]).toEqual([null, "did not run"]);
  expect(n.title).toContain("“node a.js” ended without coming to this line.");
  for (const c of ["ls", "git status", "npm install", "cat src/a.js", null]) expect(said(s([run("r", 200, 300, c)])), String(c)).toEqual([null, "not run yet"]);
  expect(said(s([run("r", 200, 300)]), { here: () => false })).toEqual([null, "not run yet"]);
  // A site's code runs in the browser: its server was only stopped.
  expect(said(s([run("r", 200, 300, "npm run dev", 130)]))).toEqual([null, "not run yet"]);
  // The same command again did not come by, though it did before.
  const before = { id: "aaaa", run: "r", n: 3, last: "12" };
  expect(said(s([run("r", 200, 300), run("q", 400, 500)], before))).toEqual([null, "did not run"]);
  expect(said(s([run("r", 200, 300), run("q", 400, null)], before))).toEqual(["12", "from the run before"]);
  expect(said(s([run("r", 200, 300), run("q", 400, 500, "npm test")], before))).toEqual(["12", "ran 3 times"]);
});

it("which commands may have run a file", () => {
  for (const [c, path, f] of [["npm test", "a.ts", "js"], ["FOO=1 pnpm run start", "a.ts", "js"], ["cd x && node --watch server.js", "a.js", "js"], ["python -m shop.cart", "shop/cart.py", "py"], ["pytest", "a.py", "py"], ["go test ./...", "a.go", "go"], ["cargo run", "a.rs", "rust"], ["./build.sh", "build.sh", "shell"], ["make", "a.c.py", "py"]] as const) expect(mayRun(c, path, f), c).toBe(true);
  for (const [c, path, f] of [["npm ci", "a.ts", "js"], ["npx tsc --noEmit", "a.ts", "js"], ["go vet ./...", "a.go", "go"], ["cargo check", "a.rs", "rust"], ["node", "a.js", "js"], ["python x.py", "a.js", "js"], ["", "a.js", "js"]] as const) expect(mayRun(c, path, f), c).toBe(false);
});
