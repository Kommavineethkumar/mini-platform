// Two windows changing recently closed tabs at the same time: neither loses what the other did.
import { beforeEach, expect, it, vi } from "vitest";
import type { TabAction } from "./core/tabs";

const store = new Map<string, unknown>();
const copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
/** What the other window does between this one's read of the ring and its write. */
let other: (() => void) | undefined;
const meanwhile = (k: string) => { if (k !== "browser.closed") return; const go = other; other = undefined; go?.(); };
vi.mock("./webview", () => ({ wv: { create: async () => ({ id: "wv1" }), close: async () => ({}), eval: async () => ({}), onEvent: () => () => {} } }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }), refreshRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }),
  hostRole: async () => "server", viewId: () => "main", viewInstance: () => "me", viewSlot: () => "pane", viewParams: () => ({}), onSlot: () => () => {}, openBrowserView: () => {},
  ready: async () => ({ view: { id: "main", instance: "me", slot: "pane" }, settings: {} }),
  mini: {
    context: { workspace: "ws1" }, handle: () => {}, on: () => () => {}, ui: { toast: () => {}, toastError: () => {} }, cap: async () => ({}),
    kv: {
      get: async (k: string) => copy(store.get(k)),
      set: async (k: string, v: unknown) => { meanwhile(k); store.set(k, copy(v)); }, delete: async (k: string) => { store.delete(k); }, getPrefix: async () => [], list: async () => [],
      compareExchange: async (k: string, was: unknown, next: unknown) => { meanwhile(k); if (JSON.stringify(store.get(k)) !== JSON.stringify(was)) return false; store.set(k, copy(next)); return true; },
    },
  },
}));
const S = await import("./state"), TA = await import("./tabActions"), { KV } = await import("./core/types");
const NOW = Date.now(), closed = () => (store.get(KV.closed) as { url: string }[]).map((r) => r.url);
const record = (id: string) => ({ url: `https://${id}.example/`, title: id, tabId: id, closedAt: NOW });
const open = (id: string) => S.dispatch({ type: "open", id, url: `https://${id}.example/`, title: id, now: NOW, activate: false } as TabAction);

beforeEach(() => { store.clear(); other = undefined; S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 }; });

it("keeps a tab the other window closes while this one closes its own", async () => {
  await open("here0001"); await open("stay0001");
  other = () => { store.set(KV.closed, [record("there001")]); };
  expect(await TA.closeTab("here0001")).toBe(true);
  expect(closed()).toEqual(["https://here0001.example/", "https://there001.example/"]);
});
it("does not bring back in the list what the other window reopened meanwhile", async () => {
  store.set(KV.closed, [record("there001"), record("here0001")]);
  other = () => { store.set(KV.closed, [record("here0001")]); };
  await TA.undoCloseTab("here0001");
  expect(closed()).toEqual([]);
});
