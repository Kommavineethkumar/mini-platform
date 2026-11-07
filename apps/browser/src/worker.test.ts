import { describe, expect, it } from "vitest";
import worker from "./worker";
import { KV, type BookmarksState, type HistoryEntry, type TabsState } from "./core/types";

function ctx(initial: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>(Object.entries(initial));
  return {
    kv,
    cap: async (capability: string, op: string, args: any) => {
      expect(capability).toBe("storage.kv");
      if (op === "get") return { value: kv.get(args.key) ?? null };
      if (op === "set") { kv.set(args.key, JSON.parse(JSON.stringify(args.value))); return {}; }
      throw new Error("unexpected op " + op);
    },
  };
}

const tabsState: TabsState = {
  rev: 3, activeId: "a",
  groups: [{ id: "g1", name: "Research", color: "#000", collapsed: false }],
  tabs: [
    { id: "a", url: "https://a.example/", title: "A", group: "g1", pinned: false, private: false, agent: false, lastActive: 5 },
    { id: "p", url: "https://secret.example/", title: "Secret", group: null, pinned: false, private: true, agent: false, lastActive: 6 },
    { id: "ag", url: "https://b.example/", title: "B", group: null, pinned: false, private: false, agent: true, control: "agent", lastActive: 7 },
  ],
};

describe("browser.tabs.list.v1", () => {
  it("lists tabs without private ones, with group names", async () => {
    const out = await worker["browser.tabs.list.v1"]({}, ctx({ [KV.tabs]: tabsState }));
    expect(out.tabs.map((t) => t.id)).toEqual(["a", "ag"]);
    expect(out.tabs[0]).toMatchObject({ group: "Research", active: true });
    expect(JSON.stringify(out)).not.toContain("secret.example");
  });
  it("is empty with nothing stored", async () => {
    expect(await worker["browser.tabs.list.v1"]({}, ctx())).toEqual({ tabs: [] });
  });
});

describe("browser.history.search.v1", () => {
  const history: HistoryEntry[] = Array.from({ length: 60 }, (_, i) => ({ url: `https://s.example/p${i}`, title: i % 2 ? "Odd page" : "Even page", visitedAt: i, by: i % 5 === 0 ? "agent" : "you" }));
  it("searches newest first and honours limit", async () => {
    const out = await worker["browser.history.search.v1"]({ q: "even", limit: 3 }, ctx({ [KV.history]: history }));
    expect(out.entries.map((e) => e.visitedAt)).toEqual([58, 56, 54]);
  });
  it("defaults the limit and caps it", async () => {
    expect((await worker["browser.history.search.v1"]({}, ctx({ [KV.history]: history }))).entries).toHaveLength(25);
    expect((await worker["browser.history.search.v1"]({ limit: 9999 }, ctx({ [KV.history]: history }))).entries).toHaveLength(60);
  });
});

describe("bookmarks", () => {
  it("adds, dedupes and files into a folder (created on demand)", async () => {
    const c = ctx();
    const a = await worker["browser.bookmark.add.v1"]({ url: "example.com/docs", title: "Docs", folder: "Research" }, c);
    expect(a.created).toBe(true);
    const again = await worker["browser.bookmark.add.v1"]({ url: "https://example.com/docs", title: "Docs v2" }, c);
    expect(again).toMatchObject({ id: a.id, created: false });
    const list = await worker["browser.bookmarks.list.v1"]({}, c);
    expect(list.folders).toEqual(["Research"]);
    expect(list.bookmarks).toHaveLength(1);
    expect(list.bookmarks[0]).toMatchObject({ title: "Docs v2", folder: "Research", url: "https://example.com/docs" });
    const stored = c.kv.get(KV.bookmarks) as BookmarksState;
    expect(stored.items[0]!.folder).toBe(stored.folders[0]!.id);
  });
  it("rejects non-web URLs with invalid_input", async () => {
    await expect(worker["browser.bookmark.add.v1"]({ url: "javascript:alert(1)" }, ctx())).rejects.toMatchObject({ code: "invalid_input" });
    await expect(worker["browser.bookmark.add.v1"]({}, ctx())).rejects.toMatchObject({ code: "invalid_input" });
  });
});
