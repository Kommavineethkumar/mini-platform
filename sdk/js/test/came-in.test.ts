import { expect, it, vi } from "vitest";
import { askCameIn, parseBetween, parseCameIn, parseCameInAsk } from "../src/cameIn";
import type { MiniLink } from "../src/link";

const A = "a".repeat(40), B = "b".repeat(40);
it("reads two commits, and nothing that is not one", () => {
  expect(parseBetween({ folder: "/w/app", from: A, to: B, more: 1 })).toEqual({ folder: "/w/app", from: A, to: B });
  for (const bad of [null, {}, { folder: "", from: A, to: B }, { folder: "/w", from: "HEAD", to: B }, { folder: "/w", from: A, to: "--all" }, { folder: "/w\n", from: A, to: B }]) expect(parseBetween(bad)).toBeNull();
});
it("drops paths that leave the project or read as options", () => {
  expect(parseCameInAsk({ folder: "/w", from: A, to: B, tip: B, paths: ["a/b", "../x", "/etc", "-x", ":y", 1], examples: [".env.example"] })).toEqual({ folder: "/w", from: A, to: B, tip: B, paths: ["a/b"], examples: [".env.example"] });
});
it("reads an answer defensively", () => {
  expect(parseCameIn({ files: 2, commits: null, changed: ["a"], names: ["A", "B=1", "C"] })).toEqual({ files: 2, commits: null, changed: ["a"], names: ["A", "C"] });
  expect(parseCameIn({ files: -1 })).toBeNull();
});
it("asks once the other side is there, and leaves it again; without one it says nothing", async () => {
  const close = vi.fn(), call = vi.fn(async () => ({ files: 1, commits: 1, changed: [], names: [] }));
  const links = (state: string) => ({ consume: () => ({ on: (_: string, fn: (s: unknown) => void) => { queueMicrotask(() => fn({ state })); return () => {}; }, call, close }) }) as unknown as MiniLink;
  const ask = { folder: "/w", from: A, to: B, paths: [], examples: [] };
  expect(await askCameIn(links("up"), ask)).toEqual({ files: 1, commits: 1, changed: [], names: [] });
  expect(await askCameIn(links("down"), ask)).toBeNull();
  expect(await askCameIn(undefined, ask)).toBeNull();
  expect([call.mock.calls.length, close.mock.calls.length]).toEqual([1, 2]);
});
