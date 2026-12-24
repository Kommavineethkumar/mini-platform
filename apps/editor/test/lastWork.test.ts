// The line edited last and when the Editor was last used (lastWork.ts), and finding a line again in a file that changed (sameLine.ts).
import { Text } from "@codemirror/state";
import { expect, it, vi } from "vitest";
import { askMark, LastWorkStore, readWork, together, workKey, workMoved } from "../src/lastWork";
import { lineHash, spotNow, spotOf } from "../src/sameLine";

const doc = (n: number, extra: Record<number, string> = {}) => Text.of(Array.from({ length: n }, (_, i) => extra[i + 1] ?? `line ${i + 1} of the file`));
const at = (d: Text, line: number, column = 1) => d.line(line).from + column - 1;

it("a file that did not change opens at the same line, column and scroll place", () => {
  const d = doc(100), s = spotOf("a.ts", d, at(d, 40, 4), 31);
  expect(s).toMatchObject({ line: 40, column: 4, top: 31 });
  expect(spotNow(s, d)).toEqual(s);
});
it("lines added above move the place with its line, the scroll place too", () => {
  const d = doc(100), s = spotOf("a.ts", d, at(d, 40), 31);
  expect(spotNow(s, Text.of(["new", "new two", "new three", ...d.toJSON()]))).toMatchObject({ line: 43, top: 34 });
  expect(spotNow(s, Text.of(d.toJSON().slice(10)))).toMatchObject({ line: 30, top: 21 });
});
it("the nearest of several equal lines is taken, and another indent is the same line", () => {
  const d = doc(60, { 20: "  return total;", 50: "return total;" }), s = spotOf("a.ts", d, at(d, 50));
  expect(spotNow(s, Text.of([...d.toJSON().slice(0, 45), ...d.toJSON().slice(46)])).line).toBe(49);
});
it("a line that is gone keeps the number, and a shorter file ends the search at its last line", () => {
  const d = doc(100), s = spotOf("a.ts", d, at(d, 90), 80);
  expect(spotNow(s, doc(100, { 90: "something else now" })).line).toBe(90);
  expect(spotNow(s, Text.of(["one", "two"]))).toMatchObject({ line: 2, top: 1 });
});
it("a near-empty line has no hash, and neither has a file that may hold passwords", () => {
  expect(lineHash("  }")).toBeUndefined();
  const d = Text.of(["KEY=very-secret"]);
  expect(spotOf("a.ts", d, 0).hash).toBeTruthy();
  expect(spotOf("conf/.env", d, 0).hash).toBeUndefined();
  expect(JSON.stringify(spotOf("a.ts", d, 0))).not.toContain("secret");
});

it("reads back what is sound", () => {
  expect(readWork("junk")).toEqual({});
  expect(readWork({ edit: { path: "a", line: 0, at: 1 }, used: "x", told: 12, asked: ["ab", 7, "much too long"] })).toEqual({ told: 12, asked: ["ab"] });
  expect(readWork({ edit: { path: "a", line: 3, at: 5, text: "words" }, used: 9 })).toEqual({ edit: { path: "a", line: 3, column: 1, at: 5 }, used: 9 });
});
it("two panes' work goes together, and a renamed folder takes the edit along", () => {
  const edit = (path: string, at: number) => ({ path, line: 1, column: 1, at });
  const both = together({ edit: edit("src/a", 4), used: 9 }, { edit: edit("b", 2), told: 3, used: 5 });
  expect(both).toEqual({ edit: edit("src/a", 4), used: 9, told: 3 });
  expect(workMoved(both, "src", "lib").edit?.path).toBe("lib/a");
});
it("a view and what it was asked for read the same again, another line does not", () => {
  expect(askMark("p1", { path: "a.ts", line: 7 })).toBe(askMark("p1", { path: "a.ts", line: 7, kinFrom: "x" }));
  expect(askMark("p1", { path: "a.ts", line: 7 })).not.toBe(askMark("p1", { path: "a.ts", line: 8 }));
  expect(askMark("p1", {})).toBeUndefined();
});

function host() {
  const data = new Map<string, unknown>();
  return { data, get: vi.fn(async (k: string) => data.get(k)), set: vi.fn(async (k: string, v: unknown) => { data.set(k, structuredClone(v)); }) };
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const kept = (kv: ReturnType<typeof host>) => readWork(kv.data.get(workKey("w")));

it("many edits are one write, and the way out sends at once", async () => {
  const kv = host(); let now = 1000;
  const s = new LastWorkStore(kv, () => true, { delayMs: 15, now: () => ++now });
  await s.open("w");
  for (let line = 1; line < 30; line++) s.edited("a.ts", { line, column: 1 });
  await pause(60);
  expect(kv.set).toHaveBeenCalledTimes(1);
  expect(kept(kv).edit).toMatchObject({ path: "a.ts", line: 29 });
  s.edited("a.ts", { line: 44, column: 1 }); s.flush();
  expect(kv.set).toHaveBeenCalledTimes(2); // in the same turn: the page may be gone in the next
  await pause(0);
  expect(kept(kv).edit?.line).toBe(44);
});
it("only looking around is written once a minute, and as it was on the way out", async () => {
  const kv = host(); let now = 100_000;
  const s = new LastWorkStore(kv, () => true, { delayMs: 5, now: () => now });
  await s.open("w");
  s.use(); await pause(20);
  for (let i = 0; i < 5; i++) { now += 1000; s.use(); await pause(8); }
  expect(kv.set).toHaveBeenCalledTimes(1);
  s.flush(); await pause(0);
  expect(kept(kv).used).toBe(105_000);
});
it("adds to what another pane kept meanwhile, and never writes before it could read", async () => {
  const kv = host(), s = new LastWorkStore(kv, () => true, { delayMs: 5 });
  await s.open("w");
  kv.data.set(workKey("w"), { told: 7 });
  s.edited("a.ts", { line: 5, column: 1 }); await pause(40);
  expect(kept(kv)).toMatchObject({ told: 7, edit: { path: "a.ts" } });
  const bad = host(); bad.get.mockRejectedValue(new Error("no"));
  const q = new LastWorkStore(bad, () => true, { delayMs: 5, log: () => {} });
  await q.open("w"); q.edited("a.ts", { line: 5, column: 1 }); q.flush(); await pause(20);
  expect(bad.set).not.toHaveBeenCalled();
});
it("keeps nothing while the storage is taken back, and says when the Editor was used before", async () => {
  const kv = host(), s = new LastWorkStore(kv, () => false, { delayMs: 5 });
  kv.data.set(workKey("w"), { used: 500 });
  await s.open("w"); s.edited("a.ts", { line: 5, column: 1 }); await pause(20); s.flush();
  expect(kv.set).not.toHaveBeenCalled();
  expect(s.facts).toMatchObject({ before: 500, edit: { path: "a.ts" } });
  expect(s.facts.used).toBeGreaterThan(500);
});
