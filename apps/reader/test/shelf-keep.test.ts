// Which PDFs keep their page for a project's shelf (shelf/keep.ts): how they are noted, and one read back.
import { beforeEach, expect, it, vi } from "vitest";
import { docKey, KEPT_KEY } from "../src/core";
import { keepPages, keptRecord, keptWith, type KeepKv } from "../src/shelf/keep";

const fx = vi.hoisted(() => ({ store: new Map<string, unknown>(), refuse: false }));
vi.mock("@mini/sdk", () => ({ mini: { kv: { get: async (k: string) => { if (fx.refuse) throw new Error("busy"); return fx.store.get(k); } } } }));
beforeEach(() => { fx.store.clear(); fx.refuse = false; });

/** Storage as the SDK gives it. `race` runs between the first read and its swap. */
function kv(swaps: boolean, race?: () => void) {
  const writes: unknown[] = [];
  const put = (v: unknown) => { writes.push(v); fx.store.set(KEPT_KEY, v); };
  return { writes, kv: {
    get: async (k: string) => fx.store.get(k), set: async (_k: string, v: unknown) => put(v),
    ...(swaps ? { compareExchange: async (_k: string, was: unknown, next: unknown) => { race?.(); race = undefined; if (fx.store.get(KEPT_KEY) !== was) return false; put(next); return true; } } : {}),
  } as unknown as KeepKv };
}

it("puts what is on the shelf in front, once each, and reads a damaged list as none", () => {
  expect(keptWith(["a", "b", 3, "c"], ["c", "d"])).toEqual(["c", "d", "a", "b"]);
  expect(keptWith({ v: 1 }, ["a"])).toEqual(["a"]);
});

it.each([true, false])("writes only when something changes (swaps: %s)", async (swaps) => {
  const s = kv(swaps);
  await keepPages(s.kv, "ws", []);
  expect(s.writes).toEqual([]);
  await keepPages(s.kv, "ws", ["a.pdf", "b.pdf"]);
  await keepPages(s.kv, "ws", ["a.pdf", "b.pdf"]);
  await keepPages(s.kv, "ws", ["b.pdf"]);
  expect(s.writes).toEqual([["a.pdf", "b.pdf"], ["b.pdf", "a.pdf"]]);
});

it("keeps what another Reader noted at the same time", async () => {
  const s = kv(true, () => fx.store.set(KEPT_KEY, ["theirs.pdf"]));
  await keepPages(s.kv, "ws", ["mine.pdf"]);
  expect(fx.store.get(KEPT_KEY)).toEqual(["mine.pdf", "theirs.pdf"]);
});

it("reads a kept record with its turn, and does not take a storage that fails for a PDF without a page", async () => {
  fx.store.set(docKey("a.pdf"), { path: "a.pdf", title: "A", page: 4, pages: 9, progress: 0.4, updatedAt: 2, rotation: 90 });
  expect(await keptRecord("a.pdf", "ws")).toMatchObject({ page: 4, rotation: 90 });
  expect(await keptRecord("b.pdf", "ws")).toBeUndefined();
  expect(await keptRecord("a.pdf", undefined)).toBeUndefined();
  fx.refuse = true;
  await expect(keptRecord("a.pdf", "ws")).rejects.toThrow("busy");
});
