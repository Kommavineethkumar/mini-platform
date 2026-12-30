// A page loaded ahead stays silent until it is looked at: also after its own load, or any other tab, changes something, which brings
// every page's sound in line with its tab again (`syncPageAudio`, as pages.ts runs it).
import { expect, it, vi } from "vitest";
import { effect, signal, untracked } from "@preact/signals";
import type { Tab, TabsState } from "./core/types";

const tabs = signal<Pick<TabsState, "tabs" | "activeId">>({ activeId: "front", tabs: [] });
const pages = signal<Record<string, { wvId?: string; loading: boolean }>>({});
const heard = new Map<string, boolean>();
vi.mock("./state", () => ({ tabs }));
vi.mock("./mini", () => ({ viewInstance: () => "me" }));
vi.mock("./live", () => ({ quietToast: () => {} }));
vi.mock("./webview", () => ({ wv: { setMuted: async (id: string, muted: boolean) => { heard.set(id, !muted); return { ok: true, muted, state: "confirmed" }; } } }));
vi.mock("./pages", () => ({
  pages, owners: signal({}),
  ensurePage: async (t: Tab) => { heard.set(`wv_${t.id}`, true); pages.value = { ...pages.value, [t.id]: { wvId: `wv_${t.id}`, loading: true } }; },
  waitLoaded: async () => true,
}));
const { loadAhead, startLoadAhead } = await import("./loadAhead");
const { syncPageAudio } = await import("./pageAudio");
const { quiet } = await import("./unseen");

const tab = (id: string, over: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/`, title: id, pinned: false, private: false, agent: false, lastActive: 0, ...over });
const flush = () => new Promise((r) => setTimeout(r));

it("keeps a page loaded ahead silent while it goes on loading, until it is looked at", async () => {
  tabs.value = { activeId: "front", tabs: [tab("front"), tab("a")] };
  const stops = [effect(() => { const p = pages.value, t = tabs.value.tabs; void quiet.value; untracked(() => syncPageAudio(p as never, t)); }), startLoadAhead()];
  loadAhead([tabs.value.tabs[1] as Tab]);
  await flush();
  expect(heard.get("wv_a")).toBe(false);
  pages.value = { ...pages.value, a: { wvId: "wv_a", loading: false } };
  await flush();
  expect(heard.get("wv_a")).toBe(false);
  tabs.value = { ...tabs.value, activeId: "a" };
  await flush();
  expect(heard.get("wv_a")).toBe(true);
  for (const stop of stops) stop();
});
