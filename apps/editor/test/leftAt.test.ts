// Where files were left (leftAt.ts): kept per workspace, read back defensively, and shared by two Editors without a loss.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LEFT_READ_MS, LEFT_WRITE_DELAY_MS, LeftStore, leftKey, MAX_LEFT, readLeft } from "../src/leftAt";

const host = () => {
  const data = new Map<string, unknown>();
  return {
    data,
    get: vi.fn(async (k: string) => data.get(k)),
    set: vi.fn(async (k: string, v: unknown) => { data.set(k, v); }),
    compareExchange: vi.fn(async (k: string, was: unknown, next: unknown) => { if (JSON.stringify(data.get(k)) !== JSON.stringify(was)) return false; data.set(k, next); return true; }),
  };
};
const paths = (kv: ReturnType<typeof host>, ws = "w") => readLeft(kv.data.get(leftKey(ws))).map((f) => f.path);
let clock = 0;
const open = async (kv: ReturnType<typeof host>, ws = "w") => { const s = new LeftStore(kv, { now: () => ++clock }); await s.ready(ws); return s; };

beforeEach(() => { vi.useFakeTimers(); clock = 0; });
afterEach(() => { vi.useRealTimers(); });

it("gives a file its place back the next time the Editor starts", async () => {
  const kv = host(), first = await open(kv);
  first.keep("w", "notes/a.md", { line: 40, column: 3, top: 31 });
  expect(kv.compareExchange).not.toHaveBeenCalled(); // waits for the cursor to rest
  await vi.advanceTimersByTimeAsync(LEFT_WRITE_DELAY_MS);
  expect((await open(kv)).of("notes/a.md")).toMatchObject({ line: 40, column: 3, top: 31 });
  expect((await open(kv, "other")).of("notes/a.md")).toBeUndefined();
});

it("keeps nothing for a file left at its start, a draft, another workspace or a line that is no line", async () => {
  const kv = host(), s = await open(kv);
  s.keep("w", "a.md", { line: 1, column: 1, top: 1 });
  s.keep("w", "draft:1", { line: 5, column: 1 });
  s.keep("elsewhere", "b.md", { line: 5, column: 1 });
  s.keep("w", "c.md", { line: Number.NaN, column: 1 });
  await s.flush();
  expect(kv.data.size).toBe(0);
  s.keep("w", "a.md", { line: 9, column: 1 }); await s.flush();
  expect(paths(kv)).toEqual(["a.md"]);
  s.keep("w", "a.md", { line: 1, column: 1, top: 1 }); await s.flush(); // gone back to the start: nothing to come back to
  expect(s.of("a.md")).toBeUndefined();
  expect(paths(kv)).toEqual([]);
});

it("keeps the lines that were on screen while another view is in the text's place, for the same line only", async () => {
  const s = await open(host());
  s.keep("w", "a.md", { line: 40, column: 3, top: 31 });
  s.keep("w", "a.md", { line: 40, column: 4 });
  expect(s.of("a.md")).toMatchObject({ column: 4, top: 31 });
  s.keep("w", "a.md", { line: 90, column: 1 });
  expect(s.of("a.md")?.top).toBeUndefined();
});

it("keeps what a second Editor wrote meanwhile, and follows a renamed folder", async () => {
  const kv = host(), one = await open(kv), two = await open(kv);
  one.keep("w", "docs/a.md", { line: 5, column: 1 }); two.keep("w", "b.md", { line: 6, column: 1 });
  await Promise.all([one.flush(), two.flush()]);
  expect(paths(kv).sort()).toEqual(["b.md", "docs/a.md"]);
  one.moved("docs", "notes"); await one.flush();
  expect(paths(kv).sort()).toEqual(["b.md", "notes/a.md"]);
  expect(one.of("docs/a.md")).toBeUndefined();
});

it("does not write while the storage is taken back, and opens without places when storage refuses or never answers", async () => {
  const kv = host(), s = await open(kv);
  s.keep("w", "a.md", { line: 5, column: 1 }, false);
  await s.flush();
  expect(kv.data.size).toBe(0);
  expect(s.of("a.md")?.line).toBe(5);
  kv.get.mockRejectedValueOnce(new Error("no"));
  expect((await open(kv)).of("a.md")).toBeUndefined();
  kv.get.mockReturnValueOnce(new Promise(() => {}));
  const stuck = new LeftStore(kv), ready = vi.fn();
  void stuck.ready("w").then(ready);
  await vi.advanceTimersByTimeAsync(LEFT_READ_MS);
  expect(ready).toHaveBeenCalled();
});

it("drops what is malformed and all but the last files left", () => {
  expect(readLeft("x")).toEqual([]);
  expect(readLeft([null, { path: "a", line: 0, column: 1, at: 1 }, { path: "", line: 1, column: 1, at: 1 }, { path: "b", line: 2, column: 1, top: -4, at: 1, text: "words" }]))
    .toEqual([{ path: "b", line: 2, column: 1, at: 1 }]);
  const many = readLeft(Array.from({ length: MAX_LEFT + 5 }, (_, i) => ({ path: `f${i}`, line: 2, column: 1, at: i })));
  expect(many).toHaveLength(MAX_LEFT);
  expect(many[0]?.path).toBe(`f${MAX_LEFT + 4}`);
});
