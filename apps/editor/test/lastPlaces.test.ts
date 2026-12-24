// Where the person was in each file (lastPlaces.ts): finding the place again, and keeping it.
import { Text } from "@codemirror/state";
import { expect, it, vi } from "vitest";
import { keptMoved, LastPlaces, lineHash, MAX_LAST_PLACES, placesKey, readKeptPlaces, spotNow, spotOf, together } from "../src/lastPlaces";

const doc = (n: number, extra: Record<number, string> = {}) => Text.of(Array.from({ length: n }, (_, i) => extra[i + 1] ?? `line ${i + 1} of the file`));
const at = (d: Text, line: number, column = 1) => d.line(line).from + column - 1;

it("a file that did not change opens at the same line, column and scroll place", () => {
  const d = doc(100), s = spotOf("a.ts", d, at(d, 40, 4), 31);
  expect(s).toMatchObject({ line: 40, column: 4, top: 31 });
  expect(spotNow(s, d)).toEqual(s);
});
it("lines added above move the place with its line, the scroll place too", () => {
  const d = doc(100), s = spotOf("a.ts", d, at(d, 40), 31);
  const next = Text.of(["new", "new two", "new three", ...d.toJSON()]);
  expect(spotNow(s, next)).toMatchObject({ line: 43, top: 34 });
  expect(spotNow(s, Text.of(d.toJSON().slice(10)))).toMatchObject({ line: 30, top: 21 });
});
it("the nearest of several equal lines is taken, and another indent is the same line", () => {
  const d = doc(60, { 20: "  return total;", 50: "return total;" }), s = spotOf("a.ts", d, at(d, 50));
  const next = Text.of([...d.toJSON().slice(0, 45), ...d.toJSON().slice(46)]);
  expect(spotNow(s, next).line).toBe(49);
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
it("reads back what is sound, newest per file, and no more than it keeps", () => {
  expect(readKeptPlaces("junk")).toEqual({ files: [] });
  const k = readKeptPlaces({ files: [{ path: "a", line: 3, at: 5 }, { path: "a", line: 9, column: 2, at: 8 }, { path: "draft:x", line: 1, at: 1 }, { path: "b", line: 0, at: 1 }, 7], edit: { path: "a", line: 3, column: 1, at: 5, top: 4 }, told: 12 });
  expect(k).toEqual({ files: [{ path: "a", line: 9, column: 2, at: 8 }], edit: { path: "a", line: 3, column: 1, at: 5 }, told: 12 });
  expect(readKeptPlaces({ files: Array.from({ length: 200 }, (_, i) => ({ path: `f${i}`, line: 1, at: i + 1 })) }).files).toHaveLength(MAX_LAST_PLACES);
});
it("two panes' places go together, and a renamed folder takes its files along", () => {
  const a = { files: [{ path: "src/a", line: 1, column: 1, at: 1 }], edit: { path: "src/a", line: 1, column: 1, at: 1 } }, b = { files: [{ path: "src/a", line: 2, column: 1, at: 2 }, { path: "b", line: 7, column: 1, at: 1 }], told: 3 };
  const both = together(a, b);
  expect(both.files.map((f) => `${f.path}:${f.line}`)).toEqual(["src/a:2", "b:7"]);
  expect(both).toMatchObject({ told: 3, edit: { path: "src/a" } });
  expect(keptMoved(both, "src", "lib")).toMatchObject({ files: [{ path: "lib/a" }, { path: "b" }], edit: { path: "lib/a" } });
});

function host() {
  const data = new Map<string, unknown>();
  return { data, get: vi.fn(async (k: string) => data.get(k)), set: vi.fn(async (k: string, v: unknown) => { data.set(k, structuredClone(v)); }) };
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

it("many moves are one write, and the way out sends at once", async () => {
  const kv = host(); let line = 1, now = 1000;
  const p = new LastPlaces(kv, () => ({ line, column: 1 }), () => true, { delayMs: 15, now: () => ++now });
  await p.open("w");
  for (line = 1; line < 30; line++) p.touch("a.ts");
  await pause(60);
  expect(kv.set).toHaveBeenCalledTimes(1);
  expect(readKeptPlaces(kv.data.get(placesKey("w"))).files[0]).toMatchObject({ path: "a.ts", line: 30 });
  line = 44; p.touch("a.ts"); p.flush();
  expect(kv.set).toHaveBeenCalledTimes(2); // in the same turn: the page may be gone in the next
  await pause(0);
  expect(readKeptPlaces(kv.data.get(placesKey("w"))).files[0]).toMatchObject({ line: 44 });
});
it("adds to what another pane kept meanwhile, and never writes before it could read", async () => {
  const kv = host();
  const p = new LastPlaces(kv, () => ({ line: 5, column: 1 }), () => true, { delayMs: 5 });
  await p.open("w");
  kv.data.set(placesKey("w"), { files: [{ path: "other.ts", line: 9, column: 1, at: 1 }] });
  p.touch("a.ts"); await pause(40);
  expect(readKeptPlaces(kv.data.get(placesKey("w"))).files.map((f) => f.path)).toEqual(["a.ts", "other.ts"]);
  const bad = host(); bad.get.mockRejectedValue(new Error("no"));
  const q = new LastPlaces(bad, () => ({ line: 5, column: 1 }), () => true, { delayMs: 5, log: () => {} });
  await q.open("w"); q.touch("a.ts"); q.flush(); await pause(20);
  expect(bad.set).not.toHaveBeenCalled();
});
it("keeps nothing while the storage is taken back", async () => {
  const kv = host();
  const p = new LastPlaces(kv, () => ({ line: 5, column: 1 }), () => false, { delayMs: 5 });
  await p.open("w"); p.touch("a.ts"); await pause(20); p.flush();
  expect(kv.set).not.toHaveBeenCalled();
});
it("says when the Editor was used before, and remembers the last edit", async () => {
  const kv = host();
  kv.data.set(placesKey("w"), { files: [{ path: "a", line: 1, column: 1, at: 500 }] });
  const p = new LastPlaces(kv, () => ({ line: 2, column: 3 }), () => true, { delayMs: 5, now: () => 9000 });
  await p.open("w");
  p.edited("b", { line: 12, column: 3, hash: "abc" });
  expect(p.facts).toMatchObject({ before: 500, edit: { path: "b", line: 12, hash: "abc" } });
});
