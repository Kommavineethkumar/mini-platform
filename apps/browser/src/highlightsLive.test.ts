// Gathered highlights on the live page (Labs): with the switch on, each web page with highlights gets them drawn by the engine's
// page layer, again after each load; private and Agent tabs never; off, they are cleared.
import { describe, expect, it, vi } from "vitest";
import type { signal } from "@preact/signals";

const h = vi.hoisted(() => ({ marks: [] as [string, unknown][], loads: 0, failSend: false, take: null as string | null, delayedTake: undefined as Promise<string | null> | undefined, jumps: [] as [string, string][] }));
vi.mock("./highlights", async () => {
  const { signal, computed, effect } = await import("@preact/signals");
  const gathered = signal(false);
  let visit = {};
  effect(() => { if (!gathered.value) visit = {}; });
  return {
    captureGatheredJumpVisit: () => gathered.peek() ? visit : null,
    isGatheredJumpVisit: (before: object | null) => gathered.peek() && before === visit,
    gatheredOn: computed(() => gathered.value), __gathered: gathered, highlightStore: signal({}), loadHighlights: async () => { h.loads++; },
    readerJump: signal(null), requestJump: (url: string, id: string) => { h.jumps.push([url, id]); return true; },
  };
});
vi.mock("./state", async () => {
  const { signal, computed } = await import("@preact/signals");
  const tabs = signal<{ tabs: { id: string }[]; activeId?: string }>({ tabs: [] });
  return { tabs, activeTab: computed(() => tabs.value.tabs.find((t) => t.id === tabs.value.activeId) ?? null) };
});
vi.mock("./pages", async () => ({ pages: (await import("@preact/signals")).signal({}) }));
vi.mock("./webview", () => ({ wv: { marks: async (id: string, a: { take?: true }) => { if (a.take) return { key: h.delayedTake ? await h.delayedTake : h.take }; h.marks.push([id, a]); if (h.failSend) { h.failSend = false; throw new Error("Temporary renderer reply failure"); } return {}; } } }));

type Sig<T> = ReturnType<typeof signal<T>>;
const { onMarkPressed, startHighlightsLive } = await import("./highlightsLive");
const hl = (await import("./highlights")) as unknown as { __gathered: Sig<boolean>; highlightStore: Sig<Record<string, unknown>>; readerJump: Sig<{ tabId: string; url: string } | null> };
const { tabs } = (await import("./state")) as unknown as { tabs: Sig<{ tabs: unknown[]; activeId?: string }> };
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
    expect(h.marks).toEqual([["w1", { set: [{ key: "h1:0", text: "Ring buffers", color: "yellow" }], presses: true }]]);
    h.marks.length = 0;
    // A reload drops the marks with the document: they are sent again once it has loaded, not while loading.
    pages.value = { ...pages.value, t1: { wvId: "w1", loading: true, loadCompletion: 1 } };
    expect(h.marks).toEqual([]);
    pages.value = { ...pages.value, t1: { wvId: "w1", loading: false, loadCompletion: 2 } };
    expect(h.marks).toEqual([["w1", { set: [{ key: "h1:0", text: "Ring buffers", color: "yellow" }], presses: true }]]);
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
  it.each(["draw", "clear"] as const)("retries a refused %s on the same document at the next page update", async operation => {
    const url = "https://fixture.example/p";
    hl.__gathered.value = false;
    hl.highlightStore.value = { [url]: { url, title: "Page", items: [item("h1", "Review this")], updatedAt: 1 } };
    tabs.value = { tabs: [tab("fixture", url)] };
    const page = { wvId: "fixture-page", loading: false, loadCompletion: 8 };
    pages.value = { fixture: page };
    startHighlightsLive();
    if (operation === "clear") hl.__gathered.value = true;
    h.marks.length = 0;
    h.failSend = true;
    try {
      hl.__gathered.value = operation === "draw";
      expect(h.marks).toHaveLength(1);
      await Promise.resolve();
      expect(h.marks).toHaveLength(1); // no retry loop when nothing changes
      pages.value = { fixture: { ...page, canBack: true } };
      expect(h.marks).toHaveLength(2);
      expect(h.marks[1]).toEqual(h.marks[0]);
      await Promise.resolve();
      pages.value = { fixture: { ...page, canForward: true } };
      expect(h.marks).toHaveLength(2);
    } finally { h.failSend = false; hl.__gathered.value = false; }
  });

  it("a click on a mark opens Reader at its passage, only for the tab in front, its own highlight, and with the switch on", async () => {
    hl.highlightStore.value = { "https://a.test/p": { url: "https://a.test/p", title: "A", items: [item("h1", "Ring buffers")], updatedAt: 1 } };
    tabs.value = { tabs: [tab("t1", "https://a.test/p"), tab("t2", "https://a.test/p", { private: true })], activeId: "t1" };
    pages.value = { t1: { wvId: "w1", loading: false, loadCompletion: 1 }, t2: { wvId: "w2", loading: false, loadCompletion: 1 } };
    hl.__gathered.value = true;
    h.take = "h1:0";
    await onMarkPressed("w1", "t1");
    expect(h.jumps).toEqual([["https://a.test/p", "h1"]]);
    expect(hl.readerJump.value).toMatchObject({ tabId: "t1", url: "https://a.test/p", started: false });
    hl.readerJump.value = null;
    h.jumps.length = 0;
    // Nothing for: no press to take, a key that is not one of this page's highlights, a private tab, a tab behind, the switch off.
    for (const [key, wvId, tabId, front] of [[null, "w1", "t1", "t1"], ["h9:0", "w1", "t1", "t1"], ["x", "w1", "t1", "t1"], ["h1:0", "w2", "t2", "t2"], ["h1:0", "w1", "t1", "t2"]] as const) {
      h.take = key;
      tabs.value = { ...tabs.value, activeId: front };
      await onMarkPressed(wvId, tabId);
    }
    tabs.value = { ...tabs.value, activeId: "t1" };
    h.take = "h1:0";
    hl.__gathered.value = false;
    await onMarkPressed("w1", "t1");
    expect(h.jumps).toEqual([]);
    expect(hl.readerJump.value).toBeNull();
  });

  it.each(["disabled","re-enabled","reloaded"])("ignores a delayed mark press after the original page changes (%s)", async (change) => {
    const url = "https://a.test/p";
    hl.highlightStore.value = { [url]: { url, title:"A", items:[item("h1","Read this")], updatedAt:1 } };
    tabs.value = { tabs:[tab("t1",url)], activeId:"t1" };
    pages.value = { t1:{ wvId:"wv1", loading:false, loadCompletion:4 } };
    hl.__gathered.value = true;
    hl.readerJump.value = null;
    h.jumps.length = 0;
    let finish!: (id: string) => void;
    h.delayedTake = new Promise<string>(resolve => { finish=resolve; });
    try {
      const open = onMarkPressed("wv1","t1");
      if (change === "reloaded") pages.value = { t1:{ wvId:"wv1", loading:false, loadCompletion:5 } };
      else {
        hl.__gathered.value = false;
        if (change === "re-enabled") hl.__gathered.value = true;
      }
      finish("h1:0");
      await open;
      expect(h.jumps).toEqual([]);
      expect(hl.readerJump.value).toBeNull();
    } finally {
      finish("h1:0");
      h.delayedTake = undefined;
      hl.__gathered.value = false;
    }
  });
});
