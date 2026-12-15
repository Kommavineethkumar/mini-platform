// Prompt 33 glue: clearing one profile, switching the profile for new tabs with tabs open, and reopening Mini.
import { beforeEach, describe, expect, it, vi } from "vitest";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const store = new Map<string, unknown>();
const context = { workspace: "fixture-workspace" };
const kvGet = vi.fn(async (k: string, _workspace?: string) => store.get(k));
const kvSet = vi.fn(async (k: string, v: unknown) => { store.set(k, structuredClone(v)); });
const request = vi.fn(async (_m: string, _p: string, _b?: unknown): Promise<any> => ({}));
const clearStore = vi.fn(async (s: string) => ({ store: s, cleared: ["system"] }));
const cap = vi.fn(async (_capability: string, _op: string, _args: unknown) => ({}));
const closePage = vi.fn(async () => {});
vi.mock("./webview", () => ({ wv: { clearStore } }));
vi.mock("./pages", () => ({ closePage, ensurePage: vi.fn(async () => {}), hidePageNow: vi.fn(), preconnectUrl: vi.fn(), navigate: vi.fn(), restoreScrollOnLoad: vi.fn(), scrollOf: vi.fn(async () => undefined), sleepTab: vi.fn() }));
vi.mock("./shell", () => ({ occlude: vi.fn() }));
vi.mock("./mini", () => ({
  standalone: false,
  viewInstance: () => "i1",
  viewId: () => "main",
  viewParams: () => ({}),
  openBrowserView: vi.fn(),
  mini: {
    context,
    on: () => () => {},
    cap,
    request,
    kv: {
      get: kvGet,
      set: kvSet,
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
const { snapshots } = await import("./lookAgain");
const forgetProfile = vi.spyOn(snapshots(), "forgetProfile");

const acme = { key: "prj-acme-1", projectId: "prj_acme", name: "Acme", createdAt: 1 };
const beta = { key: "prj-beta-1", projectId: "prj_beta", name: "Beta", createdAt: 2 };

beforeEach(async () => {
  context.workspace = "fixture-workspace"; store.clear(); kvGet.mockClear(); kvSet.mockClear(); request.mockClear(); clearStore.mockClear(); closePage.mockClear(); cap.mockClear(); forgetProfile.mockClear();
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

it.each(["same workspace", "another workspace"] as const)("ignores a late profile refresh after a newer one in %s", async (scope) => {
  let finish!: (value: unknown) => void;
  const waiting = new Promise<unknown>((resolve) => { finish = resolve; });
  store.set(KV.newTabProfile, `project-${acme.key}`);
  kvGet.mockReturnValueOnce(waiting);
  const old = P.refreshProfiles();
  if (scope === "another workspace") context.workspace = "another";
  store.set(KV.profiles, [beta]);
  store.set(KV.newTabProfile, `project-${beta.key}`);
  await P.refreshProfiles();
  expect(PS.newTabIdentity.value).toEqual({ kind: "project", key: beta.key });
  finish([acme]);
  await old;
  expect(PS.profiles.value).toEqual([beta]);
  expect(PS.newTabIdentity.value).toEqual({ kind: "project", key: beta.key });
  expect(kvGet).toHaveBeenCalledWith(KV.profiles, context.workspace);
});

it("does not hide a just-confirmed project profile behind an earlier inventory read", async () => {
  let finish!: (value: unknown) => void;
  const waiting = new Promise<unknown>(resolve => { finish = resolve; });
  store.set(KV.newTabProfile, `project-${beta.key}`);
  kvGet.mockReturnValueOnce(waiting);
  const older = P.refreshProfiles();
  const profile = await P.ensureProfile({ id: "prj_fixture_new", name: "New profile" });
  expect(PS.profiles.peek()).toEqual([acme, beta, profile]);
  expect(store.get(KV.profiles)).toEqual([acme, beta, profile]);

  finish([acme, beta]);
  await older;
  expect(PS.profiles.peek()).toEqual([acme, beta, profile]);
  expect(PS.newTabIdentity.peek()).toEqual({ kind: "project", key: beta.key });

  const renamed = { ...acme, name: "Renamed by a peer" };
  store.set(KV.profiles, [beta, renamed, profile]);
  await P.refreshProfiles();
  expect(PS.profiles.peek()).toEqual([beta, renamed, profile]);
  expect(PS.newTabIdentity.peek()).toEqual({ kind: "project", key: beta.key });
});

it("does not publish a profile refresh after leaving its workspace, even without a replacement refresh", async () => {
  let finish!: (value: unknown) => void;
  const waiting = new Promise<unknown>((resolve) => { finish = resolve; });
  kvGet.mockReturnValueOnce(waiting);
  const old = P.refreshProfiles();
  context.workspace = "another";
  finish([beta]);
  await old;
  expect(PS.profiles.value).toEqual([acme, beta]);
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
    // Look again: the page text kept in each cleared profile goes with its history (and only that profile's).
    expect(forgetProfile.mock.calls.map((c) => c[0])).toEqual([`project-${acme.key}`, `project-${beta.key}`]);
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

it("does not offer a new project profile after its save fails, and explicit retry can save it", async () => {
  kvSet.mockRejectedValueOnce(new Error("Could not save profile"));
  const input = { id: "prj_fixture_pending", name: "Pending profile" };
  await expect(P.ensureProfile(input)).rejects.toThrow("Could not save profile");
  expect(PS.profiles.value).toEqual([acme, beta]);
  expect(P.planFor({ url: "https://site.test/", project: input })).toHaveProperty("ask");
  const profile = await P.ensureProfile(input);
  expect(PS.profiles.value).toEqual([acme, beta, profile]);
  expect(store.get(KV.profiles)).toEqual([acme, beta, profile]);
  expect(kvSet).toHaveBeenCalledTimes(2);
});

it("waits for one save before returning the profile to either link action", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  kvSet.mockImplementationOnce(async (key, value) => { await gate; store.set(key, structuredClone(value)); });
  const input = { id: "prj_fixture_concurrent", name: "Concurrent profile" };
  const first = P.ensureProfile(input);
  let pending = true;
  const second = P.ensureProfile(input).finally(() => { pending = false; });
  try {
    await vi.waitFor(() => expect(kvSet).toHaveBeenCalledTimes(1));
    expect(pending).toBe(true);
    expect(PS.profiles.value).toEqual([acme, beta]);
  } finally {
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual(b);
  }
  expect(kvSet).toHaveBeenCalledTimes(1);
});

it("does not put a queued old-workspace profile into the newly active workspace", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  kvSet.mockImplementationOnce(async (key, value) => { await gate; store.set(key, structuredClone(value)); });
  const first = P.ensureProfile({ id: "prj_pending", name: "Pending" });
  const next = P.ensureProfile({ id: "prj_other", name: "Old queued" });
  const firstRefused = expect(first).rejects.toThrow("The workspace changed");
  const nextRefused = expect(next).rejects.toThrow("The workspace changed");
  try {
    await vi.waitFor(() => expect(kvSet).toHaveBeenCalledTimes(1));
    context.workspace = "elsewhere";
  } finally {
    release();
    await Promise.all([firstRefused, nextRefused]);
  }
  expect(kvSet).toHaveBeenCalledTimes(1);
  expect(PS.profiles.value).toEqual([acme, beta]);
});

it.each(["profiles", "default", "other workspace"] as const)("does not mistake a temporary profile read failure for an empty workspace (%s)", async failed => {
  await P.chooseNewTabIdentity({ kind: "project", key: acme.key });
  await P.loadProfiles();
  if (failed === "other workspace") {
    context.workspace = "different";
    store.clear();
  }
  const read = kvGet.getMockImplementation();
  if (!read) throw new Error("Expected a fixture read");
  const key = failed === "default" ? KV.newTabProfile : KV.profiles;
  kvGet.mockImplementation(async (k, workspace) => {
    if (k === key) throw new Error("Temporary storage outage");
    return read(k, workspace);
  });
  try {
    await P.refreshProfiles();
    if (failed === "other workspace") {
      expect(PS.profiles.peek()).toEqual([]);
      expect(PS.newTabIdentity.peek()).toEqual({ kind: "personal" });
    } else {
      expect(PS.profiles.peek()).toEqual([acme, beta]);
      const id = await openTab("https://fixture.example/next");
      expect(S.tabs.peek().tabs.find(t => t.id === id)?.profile).toBe(`project-${acme.key}`);
    }
  } finally { kvGet.mockImplementation(read); }
});

it.each([["object", { profiles: [] }], ["null", null]] as const)(
  "does not switch new tabs to Personal after a malformed saved profile list (%s)",
  async (_shape, invalid) => {
    const choice = { kind: "project", key: acme.key };
    store.set(KV.newTabProfile, "project-" + acme.key);
    expect(await P.loadProfiles()).toBe(true);
    expect(PS.newTabIdentity.peek()).toEqual(choice);
    store.set(KV.profiles, invalid);
    await P.refreshProfiles();

    expect(kvSet).not.toHaveBeenCalled();
    expect(kvGet).toHaveBeenCalledWith(KV.profiles, context.workspace);
    const id = await openTab("https://profiles.fixture.invalid/after-refresh");
    expect(S.tabs.peek().tabs.find(t => t.id === id)?.profile).toBe("project-" + acme.key);
    expect(PS.profiles.peek()).toEqual([acme, beta]);
    expect(PS.newTabIdentity.peek()).toEqual(choice);

    store.set(KV.profiles, [beta]);
    expect(await P.loadProfiles()).toBe(true);
    expect(PS.profiles.peek()).toEqual([beta]);
    expect(PS.newTabIdentity.peek()).toEqual({ kind: "personal" });
  },
);

it("does not confirm or carry a malformed saved profile list into a different workspace", async () => {
  store.set(KV.newTabProfile, "project-" + acme.key);
  expect(await P.loadProfiles()).toBe(true);
  context.workspace = "profile-recovery-other-workspace";
  store.set(KV.profiles, { profiles: [] });
  expect(await P.loadProfiles()).toBe(false);
  expect(PS.profiles.peek()).toEqual([]);
  expect(PS.newTabIdentity.peek()).toEqual({ kind: "personal" });
  expect(kvGet).toHaveBeenCalledWith(KV.profiles, context.workspace);
  expect(kvSet).not.toHaveBeenCalled();
});

it.each(["absent", "empty"] as const)("still accepts a genuinely %s saved profile list", async state => {
  store.set(KV.newTabProfile, "project-" + acme.key);
  expect(await P.loadProfiles()).toBe(true);
  if (state === "absent") store.delete(KV.profiles);
  else store.set(KV.profiles, []);

  expect(await P.loadProfiles()).toBe(true);
  expect(PS.profiles.peek()).toEqual([]);
  expect(PS.newTabIdentity.peek()).toEqual({ kind: "personal" });
  expect(kvSet).not.toHaveBeenCalled();
});

it("keeps the selected profile for this session when remembering it is unconfirmed", async () => {
  kvSet.mockRejectedValueOnce(new Error("Synthetic default profile write failure"));
  const choice = { kind: "project", key: acme.key } as const;
  const result = await P.chooseNewTabIdentity(choice);
  expect(PS.newTabIdentity.peek()).toEqual(choice);
  expect(store.get(KV.newTabProfile)).toBeUndefined();
  expect(result).toMatchObject({ label: "Acme", outcome: "unconfirmed" });
  expect(kvSet).toHaveBeenCalledTimes(1);
});

it("retires a pending default profile receipt after the workspace changes", async () => {
  let finish = () => {};
  const held = new Promise<void>(resolve => { finish = resolve; });
  kvSet.mockImplementationOnce(() => held);
  const result = P.chooseNewTabIdentity({ kind: "project", key: acme.key });
  try {
    await vi.waitFor(() => expect(kvSet).toHaveBeenCalledTimes(1));
    context.workspace = "different";
  } finally { finish(); }
  expect((await result).outcome).toBe("superseded");
  expect(kvSet).toHaveBeenCalledTimes(1);
});

it.each(["before choice", "during save"] as const)("keeps a new tab on the chosen profile after an old default read starts %s", async order => {
  const choice = { kind: "project", key: beta.key } as const;
  const old = `project-${acme.key}`;
  const added = { key: "prj-third-3", projectId: "prj_third", name: "Third fixture", createdAt: 3 };
  store.set(KV.newTabProfile, old);
  await P.loadProfiles();
  expect(PS.profiles.peek()).toEqual([acme, beta]);
  store.set(KV.profiles, [acme, beta, added]);
  let releaseRead!: (value: unknown) => void;
  let releaseWrite!: () => void;
  const heldRead = new Promise<unknown>(resolve => { releaseRead = resolve; });
  const heldWrite = new Promise<void>(resolve => { releaseWrite = resolve; });
  const read = must(kvGet.getMockImplementation());
  const save = must(kvSet.getMockImplementation());
  let called = false;
  kvGet.mockImplementation((key, workspace) => {
    if (key === KV.newTabProfile && !called) { called = true; return heldRead; }
    return read(key, workspace);
  });
  if (order === "during save") kvSet.mockImplementationOnce(async (key, value) => {
    await heldWrite;
    await save(key, value);
  });

  let oldRead: Promise<boolean> | undefined;
  let selected: ReturnType<typeof P.chooseNewTabIdentity> | undefined;
  try {
    if (order === "before choice") oldRead = P.loadProfiles();
    selected = P.chooseNewTabIdentity(choice);
    if (order === "before choice") expect((await selected).outcome).toBe("saved");
    else {
      await vi.waitFor(() => expect(kvSet).toHaveBeenCalledWith(KV.newTabProfile, `project-${beta.key}`, context.workspace));
      oldRead = P.loadProfiles();
    }
    expect(called).toBe(true);
    releaseRead(old);
    expect(await oldRead).toBe(true);
    expect(PS.profiles.peek()).toEqual([acme, beta, added]);
    const id = await openTab("mini://newtab");
    expect(S.tabs.peek().tabs.find(tab => tab.id === id)?.profile).toBe(`project-${beta.key}`);

    releaseWrite();
    expect((await selected).outcome).toBe("saved");
    expect(store.get(KV.newTabProfile)).toBe(`project-${beta.key}`);
  } finally {
    releaseRead(old); releaseWrite();
    await oldRead; await selected;
    kvGet.mockImplementation(read); kvSet.mockImplementation(save);
  }
});

it("keeps the latest new-tab profile after two quick choices and a reload", async () => {
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  const save = kvSet.getMockImplementation();
  if (!save) throw new Error("Expected a fixture write");
  kvSet.mockImplementationOnce(async (key, value) => { await held; await save(key, value); });
  try {
    const first = P.chooseNewTabIdentity({ kind: "project", key: acme.key });
    await vi.waitFor(() => expect(kvSet.mock.calls[0]?.slice(0, 2)).toEqual([KV.newTabProfile, `project-${acme.key}`]));
    const second = P.chooseNewTabIdentity({ kind: "project", key: beta.key });
    expect(PS.newTabIdentity.peek()).toEqual({ kind: "project", key: beta.key });
    release();
    const results = await Promise.all([first, second]);
    expect(results.map(result => result.outcome)).toEqual(["superseded", "saved"]);
    expect(store.get(KV.newTabProfile)).toBe(`project-${beta.key}`);
    await P.loadProfiles();
    expect(PS.newTabIdentity.peek()).toEqual({ kind: "project", key: beta.key });
  } finally { release(); kvSet.mockImplementation(save); }
});
