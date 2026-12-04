// Prompt 33 glue: clearing one profile, switching the profile for new tabs with tabs open, and reopening Mini.
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
const request = vi.fn(async (_m: string, _p: string, _b?: unknown): Promise<any> => ({}));
const clearStore = vi.fn(async (s: string) => ({ store: s, cleared: ["system"] }));
const cap = vi.fn(async (_capability: string, _op: string, _args: unknown) => ({}));
const closePage = vi.fn(async () => {});
vi.mock("./webview", () => ({ wv: { clearStore } }));
vi.mock("./pages", () => ({ closePage, ensurePage: vi.fn(async () => {}), hidePageNow: vi.fn(), navigate: vi.fn(), restoreScrollOnLoad: vi.fn(), scrollOf: vi.fn(async () => undefined), sleepTab: vi.fn() }));
vi.mock("./shell", () => ({ occlude: vi.fn() }));
vi.mock("./mini", () => ({
  standalone: false,
  viewInstance: () => "i1",
  viewId: () => "main",
  viewParams: () => ({}),
  openBrowserView: vi.fn(),
  mini: {
    on: () => () => {},
    cap,
    request,
    kv: {
      get: async (k: string) => store.get(k),
      set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); },
      delete: async (k: string) => { store.delete(k); },
      list: async () => [],
    },
    ui: { toast: vi.fn() },
  },
}));

const S = await import("./state");
const PS = await import("./profileState");
const P = await import("./profiles");
const { openTab } = await import("./tabActions");
const { KV } = await import("./core/types");

const acme = { key: "prj-acme-1", projectId: "prj_acme", name: "Acme", createdAt: 1 };
const beta = { key: "prj-beta-1", projectId: "prj_beta", name: "Beta", createdAt: 2 };

beforeEach(async () => {
  store.clear(); request.mockClear(); clearStore.mockClear(); closePage.mockClear(); cap.mockClear();
  store.set(KV.profiles, [acme, beta]);
  await P.loadProfiles();
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  S.history.value = []; S.hostHistory.value = [];
});

describe("the profile for new tabs", () => {
  it("a new tab opens in the chosen profile; tabs already open keep theirs", async () => {
    const a = await openTab("https://site.test/a");
    const r = await P.chooseNewTabIdentity({ kind: "project", key: acme.key });
    expect(r.others).toBe(1);
    const b = await openTab("https://site.test/b");
    const t = (id: string) => S.tabs.value.tabs.find((x) => x.id === id)!;
    expect(t(a).profile).toBeUndefined();
    expect(t(b).profile).toBe(`project-${acme.key}`);
    // a private tab never takes the project; a tab opened beside another stays in that tab's profile
    expect(t(await openTab("https://site.test/p", { private: true })).profile).toBeUndefined();
    await P.chooseNewTabIdentity({ kind: "personal" });
    expect(t(await openTab("https://site.test/c", { after: b })).profile).toBe(`project-${acme.key}`);
  });

  it("is the same after reopening Mini, and falls back to Personal when that profile is gone", async () => {
    await P.chooseNewTabIdentity({ kind: "project", key: beta.key });
    PS.newTabIdentity.value = { kind: "personal" };
    await P.loadProfiles();
    expect(PS.newTabIdentity.value).toEqual({ kind: "project", key: beta.key });
    store.set(KV.profiles, [acme]);
    await P.loadProfiles();
    expect(PS.newTabIdentity.value).toEqual({ kind: "personal" });
  });
});

describe("clearing one project profile", () => {
  it("closes only its tabs, clears only its store and only its history", async () => {
    const mine = await openTab("https://site.test/", { profile: `project-${acme.key}` });
    const other = await openTab("https://site.test/", { profile: `project-${beta.key}` });
    const personal = await openTab("https://site.test/", { profile: null });
    const entry = (profile?: string) => ({ url: "https://site.test/", title: "", visitedAt: 1, by: "you" as const, ...(profile ? { profile } : {}) });
    store.set(KV.history, [entry(`project-${acme.key}`), entry(`project-${beta.key}`), entry()]);
    S.hostHistory.value = [{ ...entry(`project-${acme.key}`), id: "h1" }, { ...entry(), id: "h2" }];

    const r = await P.clearProfile(acme.key);
    expect(r).toEqual({ closed: 1, engines: ["system"] });
    expect(closePage).toHaveBeenCalledWith(mine);
    expect(S.tabs.value.tabs.map((t) => t.id).sort()).toEqual([other, personal].sort());
    expect(clearStore).toHaveBeenCalledWith(`project-${acme.key}`);
    expect(clearStore).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("DELETE", `/api/v1/history?profile=project-${acme.key}`);
    expect((store.get(KV.history) as any[]).map((h) => h.profile)).toEqual([`project-${beta.key}`, undefined]);
    expect(S.hostHistory.value.map((h) => h.id)).toEqual(["h2"]);
    // the profile stays unless the person asked to remove it
    expect(PS.profiles.value.map((p) => p.key)).toEqual([acme.key, beta.key]);
    await P.clearProfile(beta.key, { remove: true });
    expect(PS.profiles.value.map((p) => p.key)).toEqual([acme.key]);
    expect(store.get(KV.profiles)).toEqual([acme]);
  });

  it("refuses anything that is not a project key", async () => {
    await expect(P.clearProfile("../personal")).rejects.toThrow(/not a project profile/);
    expect(clearStore).not.toHaveBeenCalled();
  });

  it("leaves tabs, history and the profile alone when clearing is unsupported", async () => {
    const storeName = `project-${acme.key}`;
    const tab = await openTab("https://site.test/", { profile: storeName });
    const history = [{ url: "https://site.test/", title: "", visitedAt: 1, by: "you", profile: storeName }];
    store.set(KV.history, history);
    cap.mockRejectedValueOnce(new Error("Clearing a project profile is unavailable on this system."));

    await expect(P.clearProfile(acme.key, { remove: true })).rejects.toThrow(/unavailable/);
    expect(cap).toHaveBeenCalledWith("host.webview", "clearStore.check", { store: storeName });
    expect(S.tabs.value.tabs.map((t) => t.id)).toContain(tab);
    expect(closePage).not.toHaveBeenCalled();
    expect(clearStore).not.toHaveBeenCalled();
    expect(store.get(KV.history)).toEqual(history);
    expect(store.get(KV.profiles)).toEqual([acme, beta]);
  });
});

describe("where a link from another app opens", () => {
  it("in the project's profile when there is one; otherwise it asks", () => {
    expect(P.planFor({ url: "https://site.test/", project: { id: "prj_beta" } })).toMatchObject({ open: { kind: "project", key: beta.key } });
    expect(P.planFor({ url: "https://site.test/", project: { id: "prj_new" } })).toHaveProperty("ask");
    PS.projectsSupported.value = false;
    expect(P.planFor({ url: "https://site.test/", project: { id: "prj_beta" } })).toMatchObject({ ask: { reason: "unsupported" } });
    PS.projectsSupported.value = true;
  });

  it("a new project profile gets a key from its id alone, and is kept", async () => {
    const p = await P.ensureProfile({ id: "prj_new", name: "New" });
    expect(p.key).toMatch(/^prj-new-[a-z0-9]+$/);
    expect((store.get(KV.profiles) as any[]).some((x) => x.key === p.key)).toBe(true);
    expect(await P.ensureProfile({ id: "prj_new", name: "New again" })).toEqual(p);
  });
});
