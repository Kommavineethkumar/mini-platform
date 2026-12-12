import { expect, it, vi } from "vitest";
import type { FsChange } from "@mini/sdk";
import { followSet, MAX_WATCHED_FOLDERS, RETRY_MS, watchFolders } from "../src/liveWatch";

const need = <T,>(value: T | null | undefined): T => { if (value == null) throw new Error("expected a value"); return value; };
const settle = () => new Promise((r) => setTimeout(r, 0));
function fakeHost() {
  const live = new Map<string, (c: FsChange[]) => void>();
  const ended: string[] = [];
  const start = vi.fn(async (folder: string, cb: (c: FsChange[]) => void) => { live.set(folder, cb); return () => { live.delete(folder); ended.push(folder); }; });
  return { live, ended, start };
}

it("starts a watch per folder once and ends the ones that drop out of the set", async () => {
  const h = fakeHost();
  const w = watchFolders(h.start, () => {});
  w.follow(["", "src"]); await settle();
  w.follow(["src", "docs"]); await settle();
  expect(h.start.mock.calls.map((c) => c[0])).toEqual(["", "src", "docs"]);
  expect(h.ended).toEqual([""]);
  w.close();
  expect([...h.live.keys()]).toEqual([]);
});

it("hands each change batch to the listener with the folder it came from", async () => {
  const h = fakeHost();
  const seen: [string, FsChange[]][] = [];
  const w = watchFolders(h.start, (f, c) => seen.push([f, c]));
  w.follow(["src"]); await settle();
  need(h.live.get("src"))([{ name: "a.ts", kind: "modified" }]);
  expect(seen).toEqual([["src", [{ name: "a.ts", kind: "modified" }]]]);
});

it("ends a watch that came up after its folder was already dropped", async () => {
  const h = fakeHost();
  let release!: () => void;
  h.start.mockImplementationOnce((folder, cb) => new Promise<() => void>((r) => { release = () => { h.live.set(folder, cb); r(() => { h.live.delete(folder); h.ended.push(folder); }); }; }));
  const w = watchFolders(h.start, () => {});
  w.follow(["src"]); w.follow([]);
  release(); await settle();
  expect(h.ended).toEqual(["src"]);
});

it("drops a folder whose watch cannot start and tries it again on the next follow", async () => {
  const h = fakeHost();
  h.start.mockRejectedValueOnce(new Error("no folder"));
  const w = watchFolders(h.start, () => {});
  w.follow(["src"]); await settle();
  w.follow(["src"]); await settle();
  expect(h.start).toHaveBeenCalledTimes(2);
  expect([...h.live.keys()]).toEqual(["src"]);
});

it("treats a host without watching as a watch that cannot start", async () => {
  const w = watchFolders(() => { throw new TypeError("watch is not a function"); }, () => {});
  expect(() => w.follow(["src"])).not.toThrow();
  await settle();
});

it("never holds more than the limit", async () => {
  const h = fakeHost();
  const w = watchFolders(h.start, () => {});
  w.follow(Array.from({ length: MAX_WATCHED_FOLDERS + 5 }, (_, i) => `d${i}`)); await settle();
  expect(h.live.size).toBe(MAX_WATCHED_FOLDERS);
});

it("tries a watch that could not start once more after a short wait, and then gives up", async () => {
  vi.useFakeTimers();
  try {
    const h = fakeHost();
    h.start.mockRejectedValueOnce(new Error("too_many_watches"));
    const w = watchFolders(h.start, () => {});
    w.follow(["src"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.start).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(h.start).toHaveBeenCalledTimes(2);
    expect([...h.live.keys()]).toEqual(["src"]);
    w.close();

    const g = fakeHost();
    g.start.mockRejectedValue(new Error("gone"));
    const v = watchFolders(g.start, () => {});
    v.follow(["x"]);
    await vi.advanceTimersByTimeAsync(RETRY_MS * 5);
    expect(g.start).toHaveBeenCalledTimes(2);
    v.close();
  } finally { vi.useRealTimers(); }
});

it("does not retry after close", async () => {
  vi.useFakeTimers();
  try {
    const h = fakeHost();
    h.start.mockRejectedValueOnce(new Error("early"));
    const w = watchFolders(h.start, () => {});
    w.follow(["src"]);
    await vi.advanceTimersByTimeAsync(0);
    w.close();
    await vi.advanceTimersByTimeAsync(RETRY_MS * 2);
    expect(h.start).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});

it("follows the root and the expanded tree folders as well as the folders of open files, open files first", () => {
  expect(followSet([], [])).toEqual([""]);
  expect(followSet(["src", "src"], ["docs", "src/ui"])).toEqual(["src", "", "docs", "src/ui"]);
  const crowded = followSet(["a"], Array.from({ length: 30 }, (_, i) => `d${i}`));
  expect(crowded.slice(0, MAX_WATCHED_FOLDERS)).toContain("a");
  expect(crowded[0]).toBe("a");
});

it("keeps an exhausted watch out of later retries until its folder leaves the follow set", async () => {
  vi.useFakeTimers();
  try {
    const start = vi.fn(async (folder: string) => {
      if (folder === "gone") throw new Error("folder missing");
      return () => {};
    });
    const w = watchFolders(start, () => {});
    w.follow(["gone"]);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(start.mock.calls.map(([folder]) => folder)).toEqual(["gone", "gone"]);

    w.follow(["gone", "src"]);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(start.mock.calls.map(([folder]) => folder)).toEqual(["gone", "gone", "src"]);

    w.follow(["src"]);
    w.follow(["src", "gone"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(start.mock.calls.map(([folder]) => folder)).toEqual(["gone", "gone", "src", "gone"]);
    w.close();
  } finally { vi.useRealTimers(); }
});
