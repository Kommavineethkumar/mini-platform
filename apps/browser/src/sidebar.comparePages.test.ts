// "Compare these pages" from the sidebar's group and picked-tab menus: the shell names tabs, and the Browser checks each again.
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>(), handlers = new Map<string, (i: unknown) => Promise<unknown>>();
const evals = vi.fn(async () => ({}));
vi.mock("./webview", () => ({ wv: { create: vi.fn(async () => ({ id: "wv1" })), navigate: vi.fn(async () => ({})), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})), close: vi.fn(async () => ({})), zoom: vi.fn(async () => ({})), eval: evals, capture: vi.fn(), onEvent: vi.fn(() => () => {}) } }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }), refreshRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }),
  hostRole: async () => "server", viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}), ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    app: { id: "dev.mini.browser" }, context: { workspace: "w1" },
    handle: (a: string, f: (i: unknown) => Promise<unknown>) => handlers.set(a, f), on: () => () => {},
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(), focus: vi.fn() }, cap: vi.fn(async () => ({})),
  },
}));
const S = await import("./state");
const B = await import("./sidebar");
const { comparePick } = await import("./compareOpen");
const { KV } = await import("./core/types");
type Kept = { items: { pages: { url: string }[] }[] };
const kept = () => (store.get(KV.comparePages) as Kept | undefined)?.items.map((c) => c.pages.map((p) => p.url)) ?? [];
const open = (id: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url: `https://${id}.example/`, title: id, now: 1, ...extra } as never);
const cmd = (args: unknown) => { const f = handlers.get("sidebar.action"); if (!f) throw new Error("no handler"); return f(args); };
const urls = () => S.tabs.value.tabs.map((t) => t.url).filter((u) => u.startsWith("mini://"));

beforeEach(async () => {
  store.clear(); handlers.clear(); comparePick.value = null;
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  S.settings.value = { ...S.settings.value, labsComparePages: true };
  B.resetPublished(); B.registerSidebarCommands();
  for (const id of ["a", "b", "c"]) await open(id);
  await open("p", { private: true }); await open("g", { agent: true });
});

describe("Compare these pages", () => {
  it("opens the table for the tabs named, leaving out private ones, an agent's and unknown ids", async () => {
    await expect(cmd({ id: "a", action: "comparePages", ids: ["a", "b", "p", "g", "nope", 7] })).resolves.toEqual({ ok: true });
    expect(kept()).toEqual([["https://a.example/", "https://b.example/"]]);
    expect(urls()).toHaveLength(1); expect(urls()[0]).toMatch(/^mini:\/\/compare\/cmp/);
  });
  it("lets the person choose when one tab is left, or more than six were named", async () => {
    await cmd({ id: "a", action: "comparePages", ids: ["a", "p"] });
    expect(urls()).toEqual(["mini://compare"]); expect(comparePick.value?.ids).toEqual(["a"]);
    for (const id of ["d", "e", "f", "h"]) await open(id);
    await cmd({ id: "a", action: "comparePages", ids: ["a", "b", "c", "d", "e", "f", "h"] });
    expect(urls()).toEqual(["mini://compare"]); expect(comparePick.value?.ids).toHaveLength(7);
    expect(kept()).toEqual([]);
  });
  it("does nothing with the switch off", async () => {
    S.settings.value = { ...S.settings.value, labsComparePages: false };
    await expect(cmd({ id: "a", action: "comparePages", ids: ["a", "b"] })).rejects.toThrow("Turn on Compare pages in Settings › Advanced › Labs first.");
    expect(kept()).toEqual([]); expect(urls()).toEqual([]);
  });
});
