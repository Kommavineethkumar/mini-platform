// Kin, "Reopen" (labs.kin): the Browser brings back one closed tab by its id, in the background, with the same id, address,
// profile and opener, in its group when that still exists, and answers the Undo action. Nothing else is reopened.
import { beforeEach, describe, expect, it, vi } from "vitest";

const kv = vi.hoisted(() => new Map<string, unknown>());
const s = vi.hoisted(() => ({ tabs: [] as Array<Record<string, unknown>>, groups: [] as Array<Record<string, unknown>>, activeId: "t_front" as string | null, dispatch: [] as unknown[], scroll: [] as unknown[] }));
vi.mock("./mini", () => ({ mini: { kv: { get: async (k: string) => kv.get(k) ?? undefined, set: async (k: string, v: unknown) => { kv.set(k, v); } }, ui: { toast: () => {}, toastError: () => {} } }, openBrowserView: () => {}, viewInstance: () => "b" }));
vi.mock("./pages", () => ({ closePage: async () => {}, hidePageNow: () => {}, navigate: async () => {}, restoreScrollOnLoad: (id: string, at: unknown) => { s.scroll.push([id, at]); }, scrollOf: async () => undefined, sleepTab: async () => {} }));
vi.mock("./shell", () => ({ occlude: () => () => {} }));
vi.mock("./profileState", () => ({ newTabIdentity: { value: null } }));
vi.mock("./clipboard", () => ({ copyText: async () => true }));
vi.mock("./state", () => ({
  tabs: {
    get value() { return { tabs: s.tabs, groups: s.groups, activeId: s.activeId, rev: 0 }; },
    peek() { return this.value; },
  },
  uid: (p: string) => `${p}_new`,
  homeUrl: () => "mini://newtab",
  dispatch: async (...actions: Array<Record<string, unknown>>) => {
    s.dispatch.push(...actions);
    for (const a of actions) {
      if (a.type === "open" && !s.tabs.some((t) => t.id === a.id)) s.tabs.push({ id: a.id, url: a.url, openedAt: a.now });
      if (a.type === "close") s.tabs = s.tabs.filter((t) => t.id !== a.id);
    }
  },
}));

import { closeTab, keptKinTabs, reopenKinTab } from "./tabActions";
import { KV } from "./core/types";

const rec = (over: Record<string, unknown> = {}) => ({ url: "https://ring.example/", title: "Ring buffers", closedAt: 1, tabId: "t_ring", parentId: "t_p", profile: "project-birch", scroll: { x: 0, y: 300 }, group: { id: "g_1", name: "Queues", color: "#123456" }, ...over });

beforeEach(() => {
  kv.clear();
  Object.assign(s, { tabs: [{ id: "t_front", url: "https://x/" }], groups: [{ id: "g_1", name: "Queues", color: "#123456" }], activeId: "t_front", dispatch: [], scroll: [] });
});

describe("Reopen a closed relative", () => {
  it("opens that one tab with its own id, in the background, and takes it off recently closed", async () => {
    kv.set(KV.closed, [{ url: "https://other.example/", title: "Other", closedAt: 2 }, rec()]);
    const out = await reopenKinTab("t_ring");
    expect(out?.ids).toEqual(["t_ring"]);
    expect(out?.undo).toMatch(/^kin:reclose:\d+$/);
    expect(s.dispatch).toEqual([expect.objectContaining({ type: "open", id: "t_ring", url: "https://ring.example/", title: "Ring buffers", group: "g_1", activate: false, parentId: "t_p", profile: "project-birch" })]);
    expect((kv.get(KV.closed) as unknown[]).length).toBe(1);
    expect(s.scroll).toEqual([["t_ring", { x: 0, y: 300 }]]);
  });

  it("does not put a reopened relative in another group merely because its name matches", async () => {
    s.groups = [{ id: "g_replacement", name: "Queues", color: "#654321" }];
    kv.set(KV.closed, [rec()]);
    expect(await reopenKinTab("t_ring")).toMatchObject({ ids: ["t_ring"] });
    expect(s.dispatch[0]).toMatchObject({ type: "open", group: null, activate: false });
    expect(s.groups).toEqual([{ id: "g_replacement", name: "Queues", color: "#654321" }]);
  });

  it("preserves its saved tab label and explicit engine, with its original group even after a rename", async () => {
    s.groups = [{ id: "g_1", name: "Renamed", color: "#654321" }];
    kv.set(KV.closed, [rec({ name: "Read next", engine: "chromium" })]);
    expect(await reopenKinTab("t_ring")).toMatchObject({ ids: ["t_ring"] });
    expect(s.dispatch[0]).toMatchObject({ type: "open", group: "g_1", title: "Ring buffers", name: "Read next", engine: "chromium", activate: false });
    expect(s.activeId).toBe("t_front");
  });

  it("leaves a group that is gone alone, and refuses an unknown id, an open id or an odd id", async () => {
    s.groups = [];
    kv.set(KV.closed, [rec()]);
    await reopenKinTab("t_ring");
    expect(s.dispatch[0]).toMatchObject({ group: null });
    expect(s.groups).toEqual([]);

    s.dispatch = [];
    kv.set(KV.closed, [rec()]);
    expect(await reopenKinTab("t_ring")).toBeNull(); // open now
    expect(await reopenKinTab("t_none")).toBeNull();
    expect(await reopenKinTab("<x>")).toBeNull();
    expect(s.dispatch).toEqual([]);
    expect((kv.get(KV.closed) as unknown[]).length).toBe(1);
  });
});

describe("which closed tabs Reopen could still bring back (kin:kept)", () => {
  it("names only the asked ids the ring keeps, never an open tab's, and writes nothing", async () => {
    kv.set(KV.closed, [rec(), { url: "https://old.example/", title: "Old", closedAt: 0 }, rec({ tabId: "t_two", url: "https://two.example/" })]);
    const before = JSON.stringify(kv.get(KV.closed));
    expect(await keptKinTabs(["t_two", "t_ring", "t_front", "t_none"])).toEqual(["t_two", "t_ring"]);
    expect(JSON.stringify(kv.get(KV.closed))).toBe(before);
    expect(s.dispatch).toEqual([]);
    expect(s.tabs.map((t) => t.id)).toEqual(["t_front"]);
  });

  it("never names a private or agent tab that closed, and not a tab once Reopen brought it back", async () => {
    s.tabs.push({ id: "t_priv", url: "https://p.example/", title: "P", private: true, agent: false }, { id: "t_bot", url: "https://g.example/", title: "G", private: false, agent: true }, { id: "t_pub", url: "https://a.example/", title: "A", private: false, agent: false });
    for (const id of ["t_priv", "t_bot", "t_pub"]) await closeTab(id);
    expect(await keptKinTabs(["t_priv", "t_bot", "t_pub"])).toEqual(["t_pub"]);
    expect(await reopenKinTab("t_pub")).toMatchObject({ ids: ["t_pub"] });
    expect(await keptKinTabs(["t_pub"])).toEqual([]);
  });
});

it("gives Kin reopening the same saved pinned place without taking focus", async () => {
  const home = { url: "https://fixture.example/pin", title: "Kept pin", spot: { x: 0, y: 400, at: 5 } };
  kv.set(KV.closed, [rec({ pinned: true, home })]);
  expect(await reopenKinTab("t_ring")).toMatchObject({ ids: ["t_ring"] });
  expect(s.dispatch[0]).toMatchObject({ type: "open", pinned: true, home, activate: false });
});
