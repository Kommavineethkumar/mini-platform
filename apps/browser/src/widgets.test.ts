import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { redactWidgetOutput } from "@mini/types/redaction";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import worker from "./worker";
import { recentPagesWidget, tabsWidget } from "./widgets";
import { KV, type BookmarksState, type HistoryEntry, type Tab, type TabsState } from "./core/types";

const NOW = 1_800_000_000_000;
const tab = (id: string, over: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example.com/path?token=abc`, title: `Page ${id}`, pinned: false, private: false, agent: false, lastActive: 1, ...over });
const state = (tabs: Tab[], activeId: string | null = null): TabsState => ({ tabs, groups: [], activeId, rev: 1 });
const valid = (d: unknown) => expect(checkWidgetData(d)).toBeNull();
const asRec = (d: any) => d as Record<string, any>;

describe("tabsWidget", () => {
  it("is empty with nothing stored, and says so in words", () => {
    for (const s of [undefined, null, state([])]) {
      const d = asRec(tabsWidget(s, NOW));
      valid(d);
      expect(d.kind).toBe("empty");
      expect(d.glance.text).toBe("No tabs");
    }
  });
  it("lists the snoozed tabs with when they come back when every tab is snoozed, so one can be opened early", () => {
    const d = asRec(tabsWidget(state([tab("b", { snoozedUntil: NOW + 9000 }), tab("a", { snoozedUntil: NOW + 1000 })]), NOW));
    valid(d);
    expect(d).toMatchObject({ kind: "list", value: 2, subtitle: "snoozed", glance: { text: "2 snoozed" } });
    expect((d.items as { id: string; icon: string; time: number; open: { params: { tabId: string } } }[]).map((i) => [i.id, i.icon, i.time, i.open.params.tabId])).toEqual([["a", "clock", NOW + 1000, "a"], ["b", "clock", NOW + 9000, "b"]]);
  });
  it("offers the last closed tab, also when nothing is open, only when one is kept", () => {
    const back = { text: "Reopen the last closed tab", open: { app: "dev.mini.browser", view: "main", params: { reopen: "last" } } };
    expect(asRec(tabsWidget(state([tab("a")]), NOW, true)).footer).toEqual(back);
    expect(asRec(tabsWidget(state([]), NOW, true)).footer).toEqual(back);
    expect(asRec(tabsWidget(state([tab("a")]), NOW)).footer.text).toBe("All tabs");
  });
  it("lists the active tab first, then the most recent; counts snoozed and leaves private ones out", () => {
    const d = asRec(tabsWidget(state([
      tab("old", { lastActive: 1 }), tab("new", { lastActive: 9 }), tab("act", { lastActive: 2 }),
      tab("pv", { private: true, title: "Secret" }), tab("sn", { snoozedUntil: NOW + 5000 }), tab("ag", { agent: true, lastActive: 5 }), tab("pin", { pinned: true, lastActive: 4 }),
    ], "act"), NOW));
    valid(d);
    expect(d.items.map((i: any) => i.id)).toEqual(["act", "new", "ag", "pin", "old", "sn"]);
    expect(d.items[0]).toMatchObject({ tint: "accent", icon: "globe", subtitle: "act.example.com", private: true, open: { app: "dev.mini.browser", view: "main", params: { tabId: "act" } } });
    expect(d.items[2]).toMatchObject({ icon: "agent", tint: "agent" });
    expect(d.items[3].icon).toBe("pin");
    expect([d.value, d.subtitle, d.glance.text]).toEqual([5, "tabs", "5 tabs"]);
    expect(d.footer.text).toBe("1 snoozed");
    expect(JSON.stringify(d)).not.toContain("Secret");
    expect(JSON.stringify(d)).not.toContain("token=abc");
  });
  it("truncates to six rows and says how many more", () => {
    const d = asRec(tabsWidget(state(Array.from({ length: 20 }, (_, i) => tab(`t${i}`, { lastActive: i }))), NOW));
    valid(d);
    expect(d.items).toHaveLength(6);
    expect(d.value).toBe(20);
    expect(d.glance.text).toBe("20 tabs");
  });
  it("copes with one tab, long, empty, hostile and control-character titles", () => {
    const d = asRec(tabsWidget(state([tab("a", { title: "x".repeat(500) }), tab("b", { title: "", url: "https://www.b.example/" }), tab("c", { title: "<img onerror=x>\n\u0000bad", url: "not a url" }), tab("d", { title: "", url: "" })]), NOW));
    valid(d);
    expect(d.items.every((i: any) => i.title.length > 0 && i.title.length <= 80 && !/[\u0000-\u001f]/.test(i.title))).toBe(true);
    expect(d.items.find((i: any) => i.id === "b").title).toBe("b.example");
    expect(asRec(tabsWidget(state([tab("only")]), NOW)).glance.text).toBe("1 tab");
  });
  it("survives garbage in the stored list", () => {
    valid(tabsWidget({ tabs: [null, 3, "x", tab("ok")] as any, activeId: null }, NOW));
    valid(tabsWidget({ tabs: "nope" as any, activeId: null }, NOW));
  });
});

describe("recentPagesWidget", () => {
  const h = (url: string, at: number, over: Partial<HistoryEntry> = {}): HistoryEntry => ({ url, title: "", visitedAt: at, by: "you", ...over });
  it("is empty with no history", () => {
    for (const x of [undefined, null, []]) { const d = asRec(recentPagesWidget(x as any, null, NOW)); valid(d); expect(d.kind).toBe("empty"); }
  });
  it("shows newest first, each page once, agent visits marked, and counts bookmarks", () => {
    const hist = [h("https://a.example/", 1, { title: "A" }), h("https://b.example/x", 2, { title: "B" }), h("https://www.a.example", 3, { title: "A again" }), h("https://c.example/", 4, { by: "agent", title: "C" })];
    const bm: BookmarksState = { folders: [], items: [{ id: "1", url: "https://a.example/", title: "A", folder: null, addedAt: 1 }] };
    const d = asRec(recentPagesWidget(hist, bm, NOW));
    valid(d);
    expect(d.items.map((i: any) => i.title)).toEqual(["C", "A again", "B"]);
    expect(d.items[0]).toMatchObject({ icon: "agent", tint: "agent", time: 4, private: true, open: { params: { url: "https://c.example/" } } });
    expect(d.footer.text).toBe("1 bookmark");
    expect(d.glance.text).toBe("3 recent pages");
  });
  it("does not count a bookmark made in a private tab", () => {
    const bm = { folders: [], items: [{ id: "1", url: "https://a.example/", title: "A", folder: null, addedAt: 1 }, { id: "2", url: "https://p.example/", title: "P", folder: null, addedAt: 2, private: true }] } as BookmarksState;
    const d = asRec(recentPagesWidget([h("https://a.example/", 1)], bm, NOW));
    expect(d.footer.text).toBe("1 bookmark");
    expect(JSON.stringify(d)).not.toMatch(/p\.example/);
  });
  it("truncates and survives hostile entries", () => {
    const hist = Array.from({ length: 50 }, (_, i) => h(`https://s.example/p${i}`, i, { title: i === 49 ? "t".repeat(400) : `P${i}` }));
    const d = asRec(recentPagesWidget([...hist, null as any, { url: 5 } as any, h("", 1), h("https://z.example/", Number.NaN)], null, NOW));
    valid(d);
    expect(d.items).toHaveLength(6);
    expect(d.value).toBe(51);
    expect(d.glance.text.length).toBeLessThanOrEqual(24);
    expect(JSON.stringify(d).length).toBeLessThan(50 * 1024);
  });
});

function ctx(initial: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>(Object.entries(initial));
  const calls: string[] = [];
  return { calls, cap: async (capability: string, op: string, args: any) => { calls.push(`${capability}.${op}:${args.key}`); expect(capability).toBe("storage.kv"); if (op === "get") return { value: kv.get(args.key) ?? null }; throw new Error(`unexpected op ${op}`); } };
}

describe("worker handlers", () => {
  it("tabs widget reads the shared tabs and whether one was closed (never the private key) and returns valid data", async () => {
    const c = ctx({ [KV.tabs]: state([tab("a")], "a"), [KV.private]: state([tab("p", { private: true, title: "Hidden" })]) });
    const d = await worker["browser.widget.tabs.v1"]({}, c);
    valid(d);
    expect(d.kind).toBe("list");
    expect(c.calls.sort()).toEqual([`storage.kv.get:${KV.closed}`, `storage.kv.get:${KV.tabs}`]);
    expect(asRec(d).footer.text).toBe("All tabs");
    expect(JSON.stringify(d)).not.toContain("Hidden");
  });
  it("is empty with nothing stored", async () => {
    expect((await worker["browser.widget.tabs.v1"]({}, ctx())).kind).toBe("empty");
    expect((await worker["browser.widget.recent.v1"]({}, ctx())).kind).toBe("empty");
  });
  it("recent widget reads history and bookmarks", async () => {
    const c = ctx({ [KV.history]: [{ url: "https://a.example/", title: "A", visitedAt: 5, by: "you" }], [KV.bookmarks]: { folders: [], items: [] } });
    const d = await worker["browser.widget.recent.v1"]({}, c);
    valid(d);
    expect(d.kind).toBe("list");
    expect(c.calls.sort()).toEqual([`storage.kv.get:${KV.bookmarks}`, `storage.kv.get:${KV.history}`]);
  });
});

describe("the manifest's widgets", () => {
  const m = manifest as any;
  it("pass the install checks", () => expect(checkManifest(m)).toEqual([]));
  it("have none actions, valid previews under 8 KB, needs inside the app's capabilities, privacy and a refresh of 30 s or more", () => {
    expect(m.widgets.map((w: any) => w.id)).toEqual(["tabs", "recent", "read-later"]);
    const caps = new Set(m.capabilities.map((c: any) => c.id));
    for (const w of m.widgets) {
      const a = m.actions.find((x: any) => x.id === w.action);
      expect(a).toMatchObject({ sideEffect: "none", handler: "worker" });
      expect(Object.keys(worker)).toContain(w.action);
      valid(w.preview);
      expect(JSON.stringify(w.preview).length).toBeLessThanOrEqual(8192);
      expect(w.needs.every((n: string) => caps.has(n))).toBe(true);
      expect(w.privacy).toBe("private");
      expect(w.refreshSec).toBeGreaterThanOrEqual(30);
      expect(w.sizes).toContain(w.defaultSize);
      expect(w.placements).toEqual(["sidebar", "dashboard"]);
    }
  });
  it("buttons and boxes name actions the Browser's worker answers, so they work with the Browser closed", () => {
    const ids = new Set(manifest.actions.filter((a) => a.handler === "worker").map((a) => a.id));
    type Drawn = { add?: { id: string }; actions?: { id: string }[]; items?: { action?: { id: string } }[] };
    const used = manifest.widgets.flatMap(({ preview }) => { const d = preview as Drawn; return [d.add?.id, ...(d.actions ?? []).map((a) => a.id), ...(d.items ?? []).map((i) => i.action?.id)]; }).filter((id) => id !== undefined);
    expect(new Set(used)).toEqual(new Set(["browser.readLater.add.v1", "browser.readLater.done.v1"]));
    for (const id of used) { expect(ids).toContain(id); expect(Object.keys(worker)).toContain(id); }
  });
  it("preview items open a view the app has", () => {
    const views = new Set(m.views.map((v: any) => v.id));
    for (const w of m.widgets) for (const i of [...w.preview.items, ...(w.preview.footer ? [w.preview.footer] : [])]) expect(views.has(i.open.view)).toBe(true);
  });
});

it("carries the originating Browser profile on a recent page open, including explicitly personal", () => {
  const history: HistoryEntry[] = [
    { url: "https://fixture.example/personal", title: "Personal", visitedAt: 1, by: "you" },
    { url: "https://fixture.example/project", title: "Project", visitedAt: 2, by: "you", profile: "project-fixture" },
  ];
  const widget = asRec(recentPagesWidget(history, null, NOW));
  expect(widget.items.map((item: { open: unknown }) => item.open)).toEqual([
    { app: "dev.mini.browser", view: "main", params: { url: history[1]?.url, historyProfile: "project-fixture" } },
    { app: "dev.mini.browser", view: "main", params: { url: history[0]?.url, historyProfile: null } },
  ]);
});

it("does not reveal the latest page title in the widget's glance during Presenting", () => {
  const title = "Private fixture title";
  const data = recentPagesWidget([{ url: "https://fixture.example/", title, visitedAt: 1, by: "you" }], null, NOW);
  const preview = redactWidgetOutput(data, "private", { surface: "island", presenting: true });
  const personal = redactWidgetOutput(data, "private");
  expect(preview).toMatchObject({ level: "glance", interactive: false, glance: { text: "1 recent page", icon: "history" } });
  expect(JSON.stringify(preview)).not.toContain(title);
  expect(personal.data?.items).toEqual([expect.objectContaining({ title })]);
});
