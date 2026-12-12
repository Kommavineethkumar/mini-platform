// Kin, "Reopen" on a pulled thread (labs.kin, ROOMS-SPEC 3.8): a closed tab's record keeps its own id and where it was opened
// from, ids only, so it can come back with the same id; Undo closes it again only while it is the tab that press opened.
import { describe, expect, it } from "vitest";
import { closedEntry, KIN_KEPT_MAX, keptClosedIds, readClosed, takeClosed, type ClosedTab } from "./closed";
import { KIN_RECLOSE_ACTION, planCommand } from "./sidebar";
import type { TabsState } from "./types";

const tab = (over: Record<string, unknown> = {}) => ({ url: "https://a.example/x", title: "A", private: false, agent: false, pinned: false, group: null as string | null, ...over });

describe("a closed tab's record, for Kin", () => {
  it("keeps the tab's id, its opener tab and the row in another app it was opened from", () => {
    const e = closedEntry(tab({ id: "t_ab1", parentId: "t_0", openedBy: { appId: "dev.mini.terminal", id: "z9" } }), [], undefined, 7);
    expect(e).toEqual({ url: "https://a.example/x", title: "A", closedAt: 7, tabId: "t_ab1", parentId: "t_0", openedBy: { appId: "dev.mini.terminal", id: "z9" } });
  });
  it("leaves out an odd id, a self opener and a malformed openedBy, and still never records a private tab", () => {
    expect(closedEntry(tab({ id: "a b", parentId: "a b", openedBy: { appId: "x" } }), [], undefined, 1)).toEqual({ url: "https://a.example/x", title: "A", closedAt: 1 });
    expect(closedEntry(tab({ id: "t_1", parentId: "t_1" }), [], undefined, 1)).toEqual({ url: "https://a.example/x", title: "A", closedAt: 1, tabId: "t_1" });
    expect(closedEntry(tab({ id: "t_1", private: true }), [], undefined, 1)).toBeNull();
  });
  it("reads the ids back from storage, and drops what does not fit", () => {
    const raw = [
      { url: "https://a.example/", title: "A", closedAt: 1, tabId: "t_a", parentId: "t_p", openedBy: { appId: "notes", id: "n1" } },
      { url: "https://b.example/", title: "B", closedAt: 2, tabId: "<x>", parentId: 5, openedBy: { appId: "notes", id: "n1", url: "https://x" } },
    ];
    expect(readClosed(raw)).toEqual([
      { url: "https://a.example/", title: "A", closedAt: 1, tabId: "t_a", parentId: "t_p", openedBy: { appId: "notes", id: "n1" } },
      { url: "https://b.example/", title: "B", closedAt: 2 },
    ]);
  });
  it("takes out only the record with that id", () => {
    const l: ClosedTab[] = [{ url: "https://1/", title: "1", closedAt: 3, tabId: "t_1" }, { url: "https://2/", title: "2", closedAt: 2 }, { url: "https://3/", title: "3", closedAt: 1, tabId: "t_3" }];
    const got = takeClosed(l, "t_3");
    expect(got.entry?.url).toBe("https://3/");
    expect(got.rest.map((x) => x.url)).toEqual(["https://1/", "https://2/"]);
    expect(takeClosed(l, "t_9")).toEqual({ entry: null, rest: l });
  });
});

describe("Undo of a Reopen", () => {
  const s = (over: Record<string, unknown> = {}): TabsState => ({
    tabs: [{ id: "t_1", url: "https://a.example/", title: "A", group: null, pinned: false, private: false, agent: false, lastActive: 50, openedAt: 50, ...over }],
    groups: [], activeId: null, rev: 0,
  } as unknown as TabsState);
  const env = { now: 60, uid: (p: string) => `${p}_x` };
  const reclose = (st: TabsState, at: string) => planCommand(st, "sidebar.action", { id: "t_1", action: `${KIN_RECLOSE_ACTION}${at}` }, env);
  it("closes the tab while it is the one that press opened", () => {
    expect(reclose(s(), "50")).toEqual({ actions: [], effects: [{ kind: "close", id: "t_1" }] });
  });
  it("leaves it open when it is another tab by now, or an agent drives it", () => {
    expect(() => reclose(s({ openedAt: 51 }), "50")).toThrow(/left open/);
    expect(() => reclose(s(), "5x")).toThrow(/left open/);
    expect(() => reclose(s({ agent: true, control: "agent" }), "50")).toThrow(/agent/);
  });
});

describe("which closed tabs are still kept (kin:kept)", () => {
  const ring: ClosedTab[] = [
    { url: "https://1/", title: "1", closedAt: 3, tabId: "t_1" },
    { url: "https://2/", title: "2", closedAt: 2 },
    { url: "https://3/", title: "3", closedAt: 1, tabId: "t_3" },
  ];
  it("names only the asked ids the ring keeps, in the order asked", () => {
    expect(keptClosedIds(ring, ["t_3", "t_9", "t_1"], new Set())).toEqual(["t_3", "t_1"]);
    expect(keptClosedIds(ring, [], new Set())).toEqual([]);
  });
  it("never an open tab's id, even while the ring still has a record of it", () => {
    expect(keptClosedIds(ring, ["t_1", "t_3"], new Set(["t_1"]))).toEqual(["t_3"]);
  });
  it("drops what is not a tab id, counts a repeat once, and looks at no more than the cap", () => {
    expect(keptClosedIds(ring, ["t_1", "t_1", "a b", 7, null, { id: "t_3" }, "<t_3>"], new Set())).toEqual(["t_1"]);
    expect(keptClosedIds(ring, "t_1", new Set())).toEqual([]);
    expect(keptClosedIds(ring, null, new Set())).toEqual([]);
    const many = Array.from({ length: KIN_KEPT_MAX }, (_, i) => `t_x${i}`);
    expect(keptClosedIds(ring, [...many, "t_1"], new Set())).toEqual([]);
    expect(keptClosedIds(ring, [...many.slice(1), "t_1"], new Set())).toEqual(["t_1"]);
  });
  it("a record without its own id is never kept, whatever is asked", () => {
    const old: ClosedTab[] = [{ url: "https://2/", title: "2", closedAt: 2 }, { url: "https://4/", title: "4", closedAt: 1, parentId: "t_4" }];
    expect(keptClosedIds(old, ["t_4", "", "undefined"], new Set())).toEqual([]);
  });
});
