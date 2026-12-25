// Pages loaded before they are looked at: one at a time, silent until looked at, and only as many as are worth it.
import { beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { Tab, TabsState } from "./core/types";

const NOW = Date.now();
const tabs = signal<Pick<TabsState, "tabs" | "activeId">>({ activeId: "front", tabs: [] });
const pages = signal<Record<string, { wvId?: string }>>({}), owners = signal<Record<string, { instance: string; at: number }>>({});
const log: string[] = [];
let loaded: ((id: string) => void)[] = [];
vi.mock("./state", () => ({ tabs }));
vi.mock("./mini", () => ({ viewInstance: () => "me" }));
vi.mock("./pageAudio", () => ({ mutePage: vi.fn(async (_wv: string, muted: boolean, id: string) => { log.push(`${muted ? "mute" : "unmute"} ${id}`); }) }));
vi.mock("./pages", () => ({
  pages, owners,
  ensurePage: vi.fn(async (t: Tab) => { const { putAway } = await import("./aheadTabs"); if (putAway(t)) return; log.push(`load ${t.id}`); pages.value = { ...pages.value, [t.id]: { wvId: `wv_${t.id}` } }; }),
  setTabMuted: vi.fn(async (id: string, muted: boolean) => { log.push(`${muted ? "mute" : "unmute"} ${id}`); }),
  waitLoaded: vi.fn(() => new Promise<boolean>((done) => { loaded.push(() => done(true)); })),
}));
const { loadAhead, loadSoonBack, resetLoadAhead, startLoadAhead } = await import("./loadAhead");
const { aheadTabs } = await import("./aheadTabs");

const tab = (id: string, over: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/`, title: id, pinned: false, private: false, agent: false, lastActive: 0, ...over });
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r)); };
const next = async () => { loaded.shift()?.(""); await flush(); };
beforeEach(() => { log.length = 0; loaded = []; pages.value = {}; owners.value = {}; tabs.value = { activeId: "front", tabs: [tab("front")] }; resetLoadAhead(); });

it("loads a snoozed page a minute before its time, silent, and gives its sound back when it is looked at", async () => {
  const stop = startLoadAhead();
  tabs.value = { activeId: "front", tabs: [tab("front"), tab("a", { snoozedUntil: NOW + 30_000 }), tab("b", { snoozedUntil: NOW + 3_600_000 })] };
  loadSoonBack(NOW);
  await flush();
  expect(log).toEqual(["load a", "mute a"]);
  expect([...aheadTabs.value]).toEqual(["a"]);
  await next();
  tabs.value = { activeId: "front", tabs: [tab("front"), tab("a", { snoozedUntil: null }), tab("b", { snoozedUntil: NOW + 3_600_000 })] };
  expect([...aheadTabs.value]).toEqual([]); // back in time: its page stays
  tabs.value = { ...tabs.value, activeId: "a" };
  expect(log).toEqual(["load a", "mute a", "unmute a"]);
  stop();
});

it("lets go of a page whose tab is put off again", async () => {
  const stop = startLoadAhead();
  tabs.value = { activeId: "front", tabs: [tab("front"), tab("a", { snoozedUntil: NOW + 30_000 })] };
  loadSoonBack(NOW);
  await flush();
  tabs.value = { activeId: "front", tabs: [tab("front"), tab("a", { snoozedUntil: NOW + 86_400_000 })] };
  expect([...aheadTabs.value]).toEqual([]);
  stop();
});

it("loads three of thirty that are back at once, one after the other", async () => {
  const stop = startLoadAhead();
  tabs.value = { activeId: "front", tabs: [tab("front"), ...Array.from({ length: 30 }, (_, i) => tab(`t${i}`, { lastActive: i, snoozedUntil: null, snoozeBack: { why: "changed", at: Date.now() } }))] };
  await flush();
  expect(log).toEqual(["load t29", "mute t29"]);
  await next(); await next(); await next();
  expect(log.filter((l) => l.startsWith("load"))).toEqual(["load t29", "load t28", "load t27"]);
  tabs.value = { ...tabs.value };
  await flush();
  expect(log.filter((l) => l.startsWith("load"))).toHaveLength(3);
  stop();
});

it("leaves a page alone that another view holds, or that is there already", async () => {
  owners.value = { a: { instance: "other", at: Date.now() } };
  pages.value = { b: { wvId: "wv_b" } };
  loadAhead([tab("a"), tab("b")]);
  await flush();
  expect(log).toEqual([]);
});
