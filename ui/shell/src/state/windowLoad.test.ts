// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

/** One browser's locks: a number is free again when the window that has it goes. */
const held = new Set<string>();
const locks = { request: async (name: string, _o: unknown, run: (lock: unknown) => unknown) => { const free = !held.has(name); if (free) held.add(name); return run(free ? {} : null); } };
const load = async () => { vi.resetModules(); const m = await import("./windowLoad"); m.windowLoad(); await new Promise((r) => setTimeout(r)); return m.windowLoad(); };

beforeEach(() => { held.clear(); localStorage.clear(); vi.stubGlobal("navigator", { locks }); });
afterEach(() => vi.unstubAllGlobals());

it("a window that loads again after a crash has the same id and another load; a second window beside it has its own", async () => {
  const first = await load();
  const beside = await load();
  held.delete("mini.window.1"); // the first one crashed
  const again = await load();
  expect(again?.id).toBe(first?.id);
  expect(again?.load).not.toBe(first?.load);
  expect(beside?.id).not.toBe(first?.id);
});

it("another browser's first window is another window", async () => {
  const here = await load();
  held.clear(); localStorage.clear();
  expect((await load())?.id).not.toBe(here?.id);
});

it("says nothing where it cannot be sure: more windows than numbers, or no locks", async () => {
  for (let i = 0; i < 7; i++) expect(await load()).toBeDefined();
  expect(await load()).toBeUndefined();
  vi.stubGlobal("navigator", {});
  expect(await load()).toBeUndefined();
});
