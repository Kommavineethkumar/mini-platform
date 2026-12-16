// Reopen a closed group from History: one press brings back the group's tabs closed today, in their group, from one complete
// read of the ring, with no Labs switch and no session limit. Against a fake host, as reopenGroup.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ClosedTab } from "./core/closed";

const store = new Map<string, unknown>();
let unreadable = false;
const handlers = new Map<string, (i: unknown) => Promise<unknown>>();
const kvSet = vi.fn(async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); });
const wv = {
  create: vi.fn(async () => ({ id: "wv1" })), navigate: vi.fn(async () => ({})), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})),
  close: vi.fn(async () => ({})), zoom: vi.fn(async () => ({})), eval: vi.fn(async () => ({})), capture: vi.fn(), onEvent: vi.fn(() => () => {}),
};
vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => ({ x: 250, y: 50, w: 900, h: 700 }), refreshRect: async () => ({ x: 250, y: 50, w: 900, h: 700 }),
  hostRole: async () => "server", viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}), ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    handle: (a: string, f: (i: unknown) => Promise<unknown>) => handlers.set(a, f),
    on: () => () => {},
    kv: { get: async (k: string) => { if (unreadable) throw new Error("storage down"); return store.get(k); }, set: kvSet, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(), focus: vi.fn() },
    cap: vi.fn(async () => ({})),
  },
}));

const S = await import("./state");
const TA = await import("./tabActions");
const CL = await import("./closedTabsLab");
const { KV } = await import("./core/types");

const trip = { id: "g1", name: "Trip", color: "#123456" };
const rec = (n: number, extra: Partial<ClosedTab> = {}): ClosedTab => ({ url: `https://s${n}.example/`, title: `Page ${n}`, closedAt: Date.now() - n * 1000, ...extra });
const seed = async (list: ClosedTab[]) => { store.set(KV.closed, list); await TA.loadClosed(); };
const ring = () => (store.get(KV.closed) as ClosedTab[] | undefined) ?? [];
const openUrls = () => S.tabs.value.tabs.map((t) => t.url).sort();

beforeEach(async () => {
  unreadable = false; store.clear(); handlers.clear(); kvSet.mockClear();
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  CL.closedTabsOn.value = false;
});

describe("reopenClosedGroup", () => {
  it("brings back every unpinned tab of that group closed today, in the group, and leaves the rest of the ring alone", async () => {
    const other = { id: "g2", name: "Other", color: "#654321" };
    await seed([rec(1, { group: trip }), rec(2, { group: other }), rec(3, { group: trip }), rec(4), rec(5, { group: trip, pinned: true })]);
    const back = await TA.reopenClosedGroup("g1");
    expect(back.map((b) => b.entry.title)).toEqual(["Page 1", "Page 3"]);
    expect(openUrls()).toEqual(["https://s1.example/", "https://s3.example/"]);
    expect(S.tabs.value.groups.map((g) => g.name)).toEqual(["Trip"]);
    expect(S.tabs.value.tabs.every((t) => t.group === "g1")).toBe(true);
    expect(ring().map((e) => e.title)).toEqual(["Page 2", "Page 4", "Page 5"]);
  });

  it("works with the Labs switch off and does not depend on when this view started", async () => {
    // Pin the clock to local noon: "an hour ago" is only "today" when the test does not run just after midnight.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(new Date().setHours(12, 0, 0, 0)));
      await seed([rec(1, { group: trip, closedAt: Date.now() - 3_600_000 }), rec(2, { group: trip, closedAt: Date.now() - 3_700_000 })]);
      expect(CL.closedTabsOn.value).toBe(false);
      expect((await TA.reopenClosedGroup("g1")).length).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reopens nothing when the group has fewer than 2 tabs left in today's ring, or is not there, and does not rewrite the ring", async () => {
    await seed([rec(1, { group: trip }), rec(2, { group: { ...trip, id: "g2" } })]);
    kvSet.mockClear();
    expect(await TA.reopenClosedGroup("g1")).toEqual([]);
    expect(await TA.reopenClosedGroup("missing")).toEqual([]);
    expect(kvSet).not.toHaveBeenCalled();
    expect(S.tabs.value.tabs).toEqual([]);
  });

  it("does not bring back a group closed on an earlier day", async () => {
    const old = Date.now() - 3 * 86_400_000;
    await seed([rec(1, { group: trip, closedAt: old }), rec(2, { group: trip, closedAt: old })]);
    expect(await TA.reopenClosedGroup("g1")).toEqual([]);
    expect(ring()).toHaveLength(2);
  });

  it("a second press reopens nothing more", async () => {
    await seed([rec(1, { group: trip }), rec(2, { group: trip })]);
    expect((await TA.reopenClosedGroup("g1")).length).toBe(2);
    expect(await TA.reopenClosedGroup("g1")).toEqual([]);
    expect(S.tabs.value.tabs).toHaveLength(2);
  });

  it("refuses when the ring cannot be read completely, rather than reopening from a stale copy", async () => {
    await seed([rec(1, { group: trip }), rec(2, { group: trip })]);
    unreadable = true;
    await expect(TA.reopenClosedGroup("g1")).rejects.toThrow();
    expect(S.tabs.value.tabs).toEqual([]);
  });
});
