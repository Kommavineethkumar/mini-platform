// A pane that starts again comes back on the tab it showed, not on what it was once opened with.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TabAction } from "./core/tabs";

const f = vi.hoisted(() => ({ store: new Map<string, unknown>(), slot: "pane", me: "pane1" }));
const copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
vi.mock("./webview", () => ({ wv: { create: async () => ({ id: "wv1" }), close: async () => ({}), eval: async () => ({}), show: async () => ({}), hide: async () => ({}), setBounds: async () => ({}), onEvent: () => () => {} } }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }), refreshRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }),
  hostRole: async () => "server", viewId: () => "main", viewInstance: () => f.me, viewSlot: () => f.slot, viewParams: () => ({}), onSlot: () => () => {}, openBrowserView: () => {},
  ready: async () => ({ view: { id: "main", instance: f.me, slot: f.slot }, settings: {} }),
  mini: {
    context: { workspace: "ws1" }, app: { id: "dev.mini.browser" }, handle: () => {}, on: () => () => {}, ui: { toast: () => {}, toastError: () => {} }, cap: async () => ({}),
    kv: {
      get: async (k: string) => copy(f.store.get(k)), set: async (k: string, v: unknown) => { f.store.set(k, copy(v)); }, delete: async (k: string) => { f.store.delete(k); }, getPrefix: async () => [], list: async () => [],
      compareExchange: async (k: string, was: unknown, next: unknown) => { if (JSON.stringify(f.store.get(k)) !== JSON.stringify(was)) return false; f.store.set(k, copy(next)); return true; },
    },
  },
}));
// The page itself is another test's matter (pages.handoff.test.ts).
vi.mock("./pages", async (orig) => ({ ...(await orig<typeof import("./pages")>()), takePageCommitted: async () => {} }));
const S = await import("./state"), { KV } = await import("./core/types");
const { handleViewParams } = await import("./viewHandoff"), { frontBefore, resetPaneFrontForTests, startPaneFront } = await import("./paneFront");
const open = (id: string, activate: boolean, more: object = {}) => S.dispatch({ type: "open", id, url: `https://${id}.example/`, title: id, now: Date.now(), activate, ...more } as TabAction);
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
let stop = () => {};

beforeEach(async () => {
  f.store.clear(); f.slot = "pane"; f.me = "pane1"; resetPaneFrontForTests(); S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  await open("news0001", true); await open("work0001", false);
});
afterEach(() => { stop(); stop = () => {}; });
const urls = () => S.tabs.value.tabs.map((t) => t.url);

it("does not open a page again that was closed since, nor bring it to the front", async () => {
  f.store.set(KV.paneFront, [["pane2", "news0001"], ["pane1", "work0001"]]);
  await handleViewParams({ url: "https://old.example/" }, { resume: true });
  expect(urls()).toEqual(["https://news0001.example/", "https://work0001.example/"]);
  expect(S.tabs.value.activeId).toBe("work0001");
  await handleViewParams({ tabId: "news0001" }, { resume: true });
  expect(S.tabs.value.activeId).toBe("work0001");
});
it("leaves what is in front when its tab is gone, and does as before when nothing was kept", async () => {
  f.store.set(KV.paneFront, [["pane1", "gone0001"]]);
  await handleViewParams({ tabId: "work0001" }, { resume: true });
  expect(S.tabs.value.activeId).toBe("news0001");
  resetPaneFrontForTests(); f.store.delete(KV.paneFront);
  await handleViewParams({ tabId: "work0001" }, { resume: true });
  expect(S.tabs.value.activeId).toBe("work0001");
});
it("still goes where a new link says", async () => {
  f.store.set(KV.paneFront, [["pane1", "news0001"]]);
  await handleViewParams({ tabId: "work0001" });
  expect(S.tabs.value.activeId).toBe("work0001");
});
it("keeps each pane's front tab, never a private one, and nothing for a window", async () => {
  f.store.set(KV.paneFront, [["pane2", "work0001"]]);
  stop = startPaneFront(); expect(await frontBefore()).toBeNull();
  await wait(900);
  expect(f.store.get(KV.paneFront)).toEqual([["pane2", "work0001"], ["pane1", "news0001"]]);
  await open("secret01", true, { private: true }); await wait(900);
  expect(JSON.stringify(f.store.get(KV.paneFront))).not.toContain("secret01");
  f.slot = "window"; f.me = "win1"; await S.dispatch({ type: "activate", id: "work0001", now: Date.now() } as TabAction); await wait(900);
  expect(JSON.stringify(f.store.get(KV.paneFront))).not.toContain("win1");
});
it("does not keep a tab that another view shows, and keeps it once it is shown here", async () => {
  const { owners } = await import("./pages");
  const held = (instance: string) => { owners.value = { news0001: { instance, wvId: "wv9", at: Date.now() } } as never; };
  held("pop_win_1");
  stop = startPaneFront(); await frontBefore(); await wait(900);
  expect(f.store.get(KV.paneFront)).toBeUndefined();
  held("pane1"); await wait(900);
  expect(f.store.get(KV.paneFront)).toEqual([["pane1", "news0001"]]);
  owners.value = {};
});
