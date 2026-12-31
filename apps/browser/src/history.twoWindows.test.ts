// Two windows share one stored history: neither may undo what the other noted or deleted, and each shows what the other did.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { KV, type HistoryEntry, type Tab } from "./core/types";

const storage = new Map<string, unknown>();
const listeners = new Set<(e: unknown) => void>();
let hostRows: unknown[] = [];
const slow = () => new Promise((r) => setTimeout(r, 2));
const changed = (key: string) => { for (const fn of listeners) fn({ appId: "dev.mini.browser", workspace: "desk", key }); };

async function frame(view: string) {
  vi.resetModules();
  vi.doMock("./mini", () => ({
    viewInstance: () => view, viewParams: () => ({}), standalone: false,
    ready: async () => ({ settings: {} }),
    mini: {
      app: { id: "dev.mini.browser" }, context: { workspace: "desk" },
      on: (name: string, fn: (e: unknown) => void) => { if (name === "storage.changed") listeners.add(fn); return () => {}; },
      request: async (method: string) => { if (method === "GET") return { entries: hostRows }; throw new Error("no host"); },
      cap: async () => { throw new Error("not used"); },
      kv: {
        get: async (key: string) => { const v = structuredClone(storage.get(key)); await slow(); return v; },
        set: async (key: string, value: unknown) => { await slow(); storage.set(key, structuredClone(value)); changed(key); },
        delete: async (key: string) => { storage.delete(key); },
        list: async () => [],
        compareExchange: async (key: string, was: unknown, next: unknown) => {
          await slow();
          if (JSON.stringify(storage.get(key)) !== JSON.stringify(was)) return false;
          storage.set(key, structuredClone(next)); changed(key);
          return true;
        },
      },
    },
  }));
  return import("./state");
}
const tab = (id: string) => ({ id, url: "", private: false, agent: false }) as unknown as Tab;
const stored = () => ((storage.get(KV.history) ?? []) as HistoryEntry[]).map((h) => new URL(h.url).hostname.split(".")[0]).sort().join(" ");
const shown = (v: { history: { value: HistoryEntry[] } }) => v.history.value.map((h) => new URL(h.url).hostname.split(".")[0]).sort().join(" ");
const page = (name: string, at: number) => ({ url: `https://${name}.example/`, title: name, visitedAt: at, by: "you" as const });

beforeAll(async () => { await frame("first"); }, 60_000);
beforeEach(() => { storage.clear(); listeners.clear(); hostRows = []; });
afterEach(() => { vi.doUnmock("./mini"); vi.restoreAllMocks(); });

it("keeps the pages that two windows open in the same moment", async () => {
  const a = await frame("a"), b = await frame("b");
  a.noteVisit(tab("1"), "https://one.example/"); b.noteVisit(tab("2"), "https://two.example/");
  await Promise.all([a.flushHistory(), b.flushHistory()]);
  expect(stored()).toBe("one two");
});

it("does not bring back what one window deletes while the other opens a page", async () => {
  storage.set(KV.history, [page("secret", 1), page("kept", 2)]);
  const a = await frame("a"), b = await frame("b");
  const deleted = a.clearHistory((h) => h.url.includes("secret"));
  b.noteVisit(tab("2"), "https://two.example/");
  await Promise.all([deleted, b.flushHistory()]);
  expect(stored()).toBe("kept two");
});

it("shows in an open window what another one opened, and no longer what was deleted there", async () => {
  storage.set(KV.history, [page("secret", 1)]);
  const a = await frame("a"), b = await frame("b");
  await b.boot({ wipePrivate: false });
  b.hostHistory.value = [{ ...page("secret", 1), id: "h1" }];
  a.noteVisit(tab("1"), "https://one.example/");
  await a.flushHistory();
  await vi.waitFor(() => expect(shown(b)).toBe("one secret"), 3000);
  await a.clearHistory((h) => h.url.includes("secret"));
  await vi.waitFor(() => expect(shown(b)).toBe("one"), 3000);
  await vi.waitFor(() => expect(b.allHistory.value.some((h) => h.url.includes("secret"))).toBe(false), 3000);
});
