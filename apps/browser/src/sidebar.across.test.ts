// Tabs leaving for another workspace, this workspace's side (across.ts): what the Browser says of them, closing the ones that arrived as
// one batch in recently closed tabs, and bringing them back as they were. Against a fake host, as sidebar.closeGroup.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AcrossAnswer } from "./core/across";
import type { ClosedTab } from "./core/closed";
import type { TabAction } from "./core/tabs";

const store = new Map<string, unknown>();
const handlers = new Map<string, (i: unknown) => Promise<unknown>>();
const policy = vi.fn(async (): Promise<unknown> => ({ org: null, policy: {} }));
const kvSet = vi.fn(async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); });
const wv = {
  create: vi.fn(async () => ({ id: "wv1" })), navigate: vi.fn(async () => ({})), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})),
  close: vi.fn(async () => ({})), zoom: vi.fn(async () => ({})), eval: vi.fn(async (_id: string, code: string) => (code.includes("scrollX") ? [0, 480] : {})), capture: vi.fn(), onEvent: vi.fn(() => () => {}),
};
vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => ({ x: 250, y: 50, w: 900, h: 700 }), refreshRect: async () => ({ x: 250, y: 50, w: 900, h: 700 }),
  hostRole: async () => "server", viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}), ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    handle: (a: string, f: (i: unknown) => Promise<unknown>) => handlers.set(a, f), on: () => () => {}, policy,
    kv: { get: async (k: string) => store.get(k), set: kvSet, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(), focus: vi.fn() },
    cap: vi.fn(async () => ({})),
  },
}));

const S = await import("./state");
const P = await import("./pages");
const B = await import("./sidebar");
const { KV } = await import("./core/types");

const open = (id: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url: `https://${id}.example/`, title: `Title ${id}`, now: Date.now(), ...extra } as TabAction);
const ask = (action: string, extra: object): Promise<AcrossAnswer> => {
  const handler = handlers.get("sidebar.action");
  if (!handler) throw new Error("no handler");
  return handler({ id: "a", action, ...extra }) as Promise<AcrossAnswer>;
};
const ids = () => S.tabs.value.tabs.map((t) => t.id);
const byId = (id: string) => S.tabs.value.tabs.find((t) => t.id === id);
const ring = () => (store.get(KV.closed) as ClosedTab[] | undefined) ?? [];

beforeEach(async () => {
  store.clear(); handlers.clear(); kvSet.mockClear(); policy.mockResolvedValue({ org: null, policy: {} });
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  P.pages.value = {};
  B.registerSidebarCommands();
});

describe("what the Browser says of its tabs", () => {
  it("gives them as they may leave, and never a private one's address", async () => {
    await open("a", { url: "https://a.example/?token=1&q=2" });
    await open("p", { private: true, url: "https://secret.example/" });
    const { given } = await ask("across:give", { ids: ["a", "p"] });
    expect(given).toEqual({ tabs: [{ id: "a", url: "https://a.example/?q=2", title: "Title a" }], stays: [{ id: "p", why: "private" }] });
  });
  it("gives none when the organisation keeps its data in its apps", async () => {
    await open("a");
    policy.mockResolvedValue({ org: "org_1", policy: { data: { allowExport: false } } });
    expect((await ask("across:give", { ids: ["a"] })).given).toEqual({ tabs: [], stays: [{ id: "a", why: "policy" }] });
  });
  it("takes no more tabs than Undo can bring back", async () => {
    await expect(ask("across:give", { ids: Array.from({ length: 21 }, (_, i) => `t${i}`) })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(ask("across:give", {})).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("closing and bringing back", () => {
  it("closes them as one batch in recently closed tabs, and Undo brings back place, group, name, pin, profile and scroll", async () => {
    for (const id of ["first", "a", "b", "pin", "last"]) await open(id);
    await S.dispatch({ type: "createGroup", id: "g1", name: "Trip", tabId: "a", color: "#c2477d" });
    await S.dispatch({ type: "setGroup", id: "b", group: "g1" });
    await S.dispatch({ type: "rename", id: "a", name: "Plan" });
    await S.dispatch({ type: "pin", id: "pin", pinned: true });
    await S.dispatch({ type: "activate", id: "a", now: Date.now() });
    P.pages.value = { a: { wvId: "wv1", loading: false } };
    const before = S.tabs.value;
    const given = [...["a", "b", "pin"].map((id) => ({ id, url: `https://${id}.example/` }))];
    expect((await ask("across:close", { tabs: given })).closed?.sort()).toEqual(["a", "b", "pin"]);
    expect(ids()).toEqual(["first", "last"]);
    expect(kvSet.mock.calls.filter((c) => c[0] === KV.closed)).toHaveLength(1);
    expect(ring().find((e) => e.tabId === "a")).toMatchObject({ name: "Plan", scroll: { y: 480 } });

    expect((await ask("across:back", { ids: ["a", "b", "pin"], front: "a" })).back?.sort()).toEqual(["a", "b", "pin"]);
    expect(ids()).toEqual(before.tabs.map((t) => t.id));
    expect(byId("a")).toMatchObject({ name: "Plan", group: "g1" });
    expect(byId("b")?.group).toBe("g1");
    expect(byId("pin")?.pinned).toBe(true);
    expect(S.tabs.value.groups).toMatchObject([{ id: "g1", name: "Trip", color: "#c2477d" }]);
    expect(S.tabs.value.activeId).toBe("a");
    expect(ring()).toEqual([]);
  });
  it("leaves one open that went to another page meanwhile, and says which it closed", async () => {
    await open("a"); await open("b"); await open("c");
    await S.dispatch({ type: "update", id: "a", patch: { url: "https://a.example/next" } });
    expect(await ask("across:close", { tabs: [{ id: "a", url: "https://a.example/" }, { id: "b", url: "https://b.example/" }] })).toMatchObject({ closed: ["b"] });
    expect(ids()).toEqual(["a", "c"]);
  });
  it("closes nothing when recently closed tabs can't be kept, since Undo could not bring them back", async () => {
    await open("a"); await open("b");
    kvSet.mockImplementationOnce(async () => { throw new Error("full"); });
    expect(await ask("across:close", { tabs: [{ id: "a", url: "https://a.example/" }] })).toMatchObject({ closed: [] });
    expect(ids()).toEqual(["a", "b"]);
  });
  it("brings back only the ones asked for, behind the page the person is on now when none of them was in front", async () => {
    for (const id of ["a", "b", "c"]) await open(id);
    await ask("across:close", { tabs: [{ id: "a", url: "https://a.example/" }, { id: "b", url: "https://b.example/" }] });
    expect(await ask("across:back", { ids: ["b", "nowhere"] })).toMatchObject({ back: ["b"] });
    expect(ids()).toEqual(["b", "c"]);
    expect(S.tabs.value.activeId).toBe("c");
    expect(ring().map((e) => e.tabId)).toEqual(["a"]);
  });
  it("a tab of a project comes back in that project's profile", async () => {
    await open("a", { profile: "project-acme-1" }); await open("b");
    store.set(KV.profiles, [{ key: "acme-1", projectId: "prj_acme", name: "Acme", createdAt: 1 }]);
    expect((await ask("across:give", { ids: ["a"] })).given?.tabs[0]).toMatchObject({ profile: { key: "acme-1", projectId: "prj_acme" }, project: "Acme" });
    await ask("across:close", { tabs: [{ id: "a", url: "https://a.example/" }] });
    await ask("across:back", { ids: ["a"] });
    expect(byId("a")?.profile).toBe("project-acme-1");
  });
});
