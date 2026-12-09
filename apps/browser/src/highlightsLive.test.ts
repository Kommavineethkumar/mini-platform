// Gathered highlights on the live page (Labs): with the switch on, each web page with highlights gets them drawn by the engine's
// page layer, again after each load; private and Agent tabs never; off, they are cleared.
import { describe, expect, it, vi } from "vitest";
import type { signal } from "@preact/signals";

const h = vi.hoisted(() => ({ marks: [] as [string, unknown][], loads: 0 }));
vi.mock("./highlights", async () => {
  const { signal, computed } = await import("@preact/signals");
  const gathered = signal(false);
  return { gatheredOn: computed(() => gathered.value), __gathered: gathered, highlightStore: signal({}), loadHighlights: async () => { h.loads++; } };
});
vi.mock("./state", async () => ({ tabs: (await import("@preact/signals")).signal({ tabs: [] }) }));
vi.mock("./pages", async () => ({ pages: (await import("@preact/signals")).signal({}) }));
vi.mock("./webview", () => ({ wv: { marks: async (id: string, a: unknown) => { h.marks.push([id, a]); return {}; } } }));

type Sig<T> = ReturnType<typeof signal<T>>;
const { startHighlightsLive } = await import("./highlightsLive");
const hl = (await import("./highlights")) as unknown as { __gathered: Sig<boolean>; highlightStore: Sig<Record<string, unknown>> };
const { tabs } = (await import("./state")) as unknown as { tabs: Sig<{ tabs: unknown[] }> };
const { pages } = (await import("./pages")) as unknown as { pages: Sig<Record<string, unknown>> };

const tab = (id: string, url: string, extra = {}) => ({ id, url, title: id, pinned: false, private: false, agent: false, lastActive: 0, ...extra });
const item = (id: string, text: string) => ({ id, color: "yellow", at: 1, parts: [{ block: 0, start: 0, end: 1, text }] });

describe("Gathered highlights on the live page", () => {
  it("marks pages with highlights while on, again after a load, never private or Agent tabs, and clears when off", () => {
    hl.highlightStore.value = {
      "https://a.test/p": { url: "https://a.test/p", title: "A", items: [item("h1", "Ring buffers")], updatedAt: 1 },
      "https://b.test/q": { url: "https://b.test/q", title: "B", items: [item("h2", "Back pressure")], updatedAt: 1 },
    };
    tabs.value = { tabs: [tab("t1", "https://a.test/p#s"), tab("t2", "https://b.test/q", { private: true }), tab("t3", "https://b.test/q", { agent: true }), tab("t4", "https://c.test/")] };
    pages.value = { t1: { wvId: "w1", loading: false, loadCompletion: 1 }, t2: { wvId: "w2", loading: false, loadCompletion: 1 }, t3: { wvId: "w3", loading: false, loadCompletion: 1 }, t4: { wvId: "w4", loading: false, loadCompletion: 1 } };
    startHighlightsLive();
    expect(h.marks, "off: nothing").toEqual([]);
    hl.__gathered.value = true;
    expect(h.loads).toBe(1);
    expect(h.marks).toEqual([["w1", { set: [{ key: "h1:0", text: "Ring buffers", color: "yellow" }] }]]);
    h.marks.length = 0;
    // A reload drops the marks with the document: they are sent again once it has loaded, not while loading.
    pages.value = { ...pages.value, t1: { wvId: "w1", loading: true, loadCompletion: 1 } };
    expect(h.marks).toEqual([]);
    pages.value = { ...pages.value, t1: { wvId: "w1", loading: false, loadCompletion: 2 } };
    expect(h.marks).toEqual([["w1", { set: [{ key: "h1:0", text: "Ring buffers", color: "yellow" }] }]]);
    h.marks.length = 0;
    // A highlight removed in Reader clears it from the live page.
    hl.highlightStore.value = { ...hl.highlightStore.value, "https://a.test/p": { url: "https://a.test/p", title: "A", items: [], updatedAt: 2 } };
    expect(h.marks).toEqual([["w1", { clear: true }]]);
    h.marks.length = 0;
    hl.highlightStore.value = { ...hl.highlightStore.value, "https://a.test/p": { url: "https://a.test/p", title: "A", items: [item("h1", "Ring buffers")], updatedAt: 3 } };
    h.marks.length = 0;
    hl.__gathered.value = false;
    expect(h.marks).toEqual([["w1", { clear: true }]]);
  });
});
