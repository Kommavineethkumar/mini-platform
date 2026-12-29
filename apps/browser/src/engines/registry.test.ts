import { expect, it, vi } from "vitest";
const hostGet = vi.fn(async (): Promise<unknown> => null);
let savedRules: Record<string, string> = {};
const get = vi.fn(async (): Promise<unknown> => savedRules);
const set = vi.fn(async (_key: string, value: unknown) => {
  if (typeof value === "object" && value) savedRules = value as Record<string, string>;
});
const listeners = new Map<string, (value: unknown) => void>();
const context = { workspace: "local:me" };
vi.mock("../mini", () => ({ engineAction: vi.fn(), hostGet, mini: { app: { id: "dev.mini.browser" }, context, on: (event: string, fn: any) => { listeners.set(event, fn); return () => {}; }, kv: { get, set } } }));
const R = await import("./registry");
it("updates progress and the global engine immediately from host events", () => {
  R.engines.value = [{ id: "chromium", family: "chromium", label: "Chromium", builtIn: false, installed: true, downloaded: false, available: true }];
  R.startEngineEvents();
  listeners.get("engine.progress")!({ id: "chromium", phase: "downloading", received: 50, total: 100 });
  expect(R.engines.value[0]?.download).toMatchObject({ received: 50, total: 100 });
  expect(R.engineBusy(R.engines.value[0])).toBe(true);
  listeners.get("engine.progress")!({ id: "chromium", phase: "ready" });
  expect(R.engines.value[0]?.downloaded).toBe(true);
  listeners.get("engine.changed")!({ to: "chromium" });
  expect(R.currentEngine.value).toBe("chromium");
  expect(R.engines.value[0]?.selected).toBe(true);
});

it("does not overwrite a newer progress event with a delayed engine list", async () => {
  let respond!: (value: unknown) => void;
  hostGet.mockImplementationOnce(() => new Promise((r) => { respond = r; }));
  const loading = R.loadEngines();
  listeners.get("engine.progress")!({ id: "chromium", phase: "downloading", received: 90, total: 100 });
  respond({ engines: [{ id: "chromium", download: { phase: "downloading", received: 10, total: 100 } }] });
  await loading;
  expect(R.engines.value[0]?.download?.received).toBe(90);
});

it("does not replace a confirmed engine failure with an older ready snapshot", async () => {
  let respond!: (value: unknown) => void;
  hostGet.mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }));
  const old = R.loadEngines();
  hostGet.mockResolvedValueOnce({ engines: [{ id: "chromium", downloaded: false, download: { phase: "error", error: "Install failed" } }] });
  await R.loadEngines();
  expect(R.engines.value[0]?.download?.phase).toBe("error");
  respond({ engines: [{ id: "chromium", downloaded: true, download: { phase: "ready" } }] });
  await old;
  expect(R.engines.value[0]).toMatchObject({ downloaded: false, download: { phase: "error", error: "Install failed" } });
});

it("does not claim a site rule was saved when storage refuses, and allows a retry", async () => {
  savedRules = { "other.example": "system" };
  await R.loadRules();
  set.mockRejectedValueOnce(new Error("Storage unavailable"));
  await expect(R.saveRule("target.example", "chromium")).rejects.toThrow("Storage unavailable");
  expect(R.siteRules.value).toEqual({ "other.example": "system" });
  await R.saveRule("target.example", "chromium");
  expect(R.siteRules.value).toEqual({ "other.example": "system", "target.example": "chromium" });
  expect(savedRules).toEqual(R.siteRules.value);
});

it("merges queued site edits against persisted rules and ignores a stale load", async () => {
  savedRules = { "existing.example": "system" };
  let finish!: (value: unknown) => void;
  get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const stale = R.loadRules();
  const first = R.saveRule("first.example", "chromium");
  const second = R.saveRule("second.example", "firefox");
  await Promise.all([first, second]);
  finish({});
  await stale;
  expect(R.siteRules.value).toEqual({ "existing.example": "system", "first.example": "chromium", "second.example": "firefox" });
  expect(savedRules).toEqual(R.siteRules.value);
});

it("re-reads the site rules when Settings removes one in the same store (ENG-07)", async () => {
  savedRules = { "a.example": "chromium", "b.example": "chromium" };
  await R.loadRules();
  R.startEngineEvents();
  savedRules = { "b.example": "chromium" };
  listeners.get("storage.changed")?.({ appId: "dev.mini.browser", workspace: "local:me", key: "browser.siteEngines" });
  await vi.waitFor(() => expect(R.siteRules.value).toEqual({ "b.example": "chromium" }));
});

it("only takes its own site-rule key, app and workspace as a rules change", () => {
  const ok = { appId: "dev.mini.browser", workspace: "local:me", key: "browser.siteEngines" };
  expect(R.rulesChangedElsewhere(ok, "dev.mini.browser", "local:me")).toBe(true);
  expect(R.rulesChangedElsewhere({ ...ok, key: "browser.tabs" }, "dev.mini.browser", "local:me")).toBe(false);
  expect(R.rulesChangedElsewhere({ ...ok, appId: "dev.other" }, "dev.mini.browser", "local:me")).toBe(false);
  expect(R.rulesChangedElsewhere({ ...ok, workspace: "local:work" }, "dev.mini.browser", "local:me")).toBe(false);
  expect(R.rulesChangedElsewhere(null, "dev.mini.browser", "local:me")).toBe(false);
});

it("Always on the question saves the site rule and the answer; changing or removing the rule drops the answer (ENG-06)", async () => {
  const kv = new Map<string, unknown>([["browser.siteEngines", { "other.example": "system" }]]);
  get.mockImplementation(async (key?: unknown) => kv.get(key as string));
  set.mockImplementation(async (key: string, value: unknown) => { kv.set(key, JSON.parse(JSON.stringify(value))); });
  try {
    await R.loadRules(); await R.loadAlways();
    await R.alwaysOpen("www.Meet.example", "chromium");
    expect(kv.get("browser.siteEngines")).toEqual({ "other.example": "system", "meet.example": "chromium" });
    expect(kv.get("browser.siteEnginesAlways")).toEqual({ "meet.example": "chromium" });
    expect(R.alwaysSite("https://meet.example/room", "chromium")).toBe(true);
    // Pointed at another engine from the site menu: the question comes back.
    await R.saveRule("meet.example", "webkit-pack");
    expect(kv.get("browser.siteEnginesAlways")).toEqual({});
    expect(R.alwaysSite("https://meet.example/room", "webkit-pack")).toBe(false);
    // Settings removes the rule (ENG-07) while this view runs: the answer goes with it.
    await R.alwaysOpen("meet.example", "chromium");
    kv.set("browser.siteEngines", { "other.example": "system" });
    R.startEngineEvents();
    listeners.get("storage.changed")?.({ appId: "dev.mini.browser", workspace: "local:me", key: "browser.siteEngines" });
    await vi.waitFor(() => expect(kv.get("browser.siteEnginesAlways")).toEqual({}));
    expect(R.alwaysRules.value).toEqual({});
  } finally { get.mockReset(); set.mockReset(); get.mockImplementation(async () => savedRules); }
});

it("does not claim Always was saved when storage refuses (ENG-06)", async () => {
  const kv = new Map<string, unknown>();
  get.mockImplementation(async (key?: unknown) => kv.get(key as string));
  set.mockImplementation(async (key: string, value: unknown) => { if (key === "browser.siteEnginesAlways") throw new Error("Storage unavailable"); kv.set(key, value); });
  try {
    await R.loadRules(); await R.loadAlways();
    await expect(R.alwaysOpen("meet.example", "chromium")).rejects.toThrow("Storage unavailable");
    expect(R.alwaysSite("https://meet.example/", "chromium")).toBe(false);
  } finally { get.mockReset(); set.mockReset(); get.mockImplementation(async () => savedRules); }
});

it("re-reads the Always answers when another view writes them", async () => {
  R.startEngineEvents();
  savedRules = { "meet.example": "chromium" };
  listeners.get("storage.changed")?.({ appId: "dev.mini.browser", workspace: "local:me", key: "browser.siteEnginesAlways" });
  await vi.waitFor(() => expect(R.alwaysRules.value).toEqual({ "meet.example": "chromium" }));
  expect(R.rulesChangedElsewhere({ appId: "dev.mini.browser", workspace: "local:work", key: "browser.siteEnginesAlways" }, "dev.mini.browser", "local:me", "browser.siteEnginesAlways")).toBe(false);
});

// The following rules and receipts are fictional. No engine is opened, switched, or installed.
it("does not restore a rule removed by a newer read from Settings", async () => {
  R.alwaysRules.value = {};
  let finish!: (value: unknown) => void;
  get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const older = R.loadRules();
  get.mockResolvedValueOnce({});
  await R.loadRules();
  finish({ "fictional.invalid": "chromium" }); await older;
  expect(R.siteRules.peek()).toEqual({});
});

it("does not restore an Always answer removed by a newer read", async () => {
  R.siteRules.value = { "fictional.invalid": "chromium" };
  let finish!: (value: unknown) => void;
  get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const older = R.loadAlways();
  get.mockResolvedValueOnce({});
  await R.loadAlways();
  finish({ "fictional.invalid": "chromium" }); await older;
  expect(R.alwaysSite("https://fictional.invalid/", "chromium")).toBe(false);
});

it("does not let an older read undo a confirmed local retirement of an Always answer", async () => {
  const saved = new Map<string, unknown>([
    ["browser.siteEngines", { "fictional.invalid": "chromium" }],
    ["browser.siteEnginesAlways", { "fictional.invalid": "chromium" }],
  ]);
  get.mockImplementation(async (key?: unknown) => saved.get(key as string));
  set.mockImplementation(async (key: string, value: unknown) => { saved.set(key, value); });
  try {
    await R.loadRules(); await R.loadAlways();
    let finish!: (value: unknown) => void;
    get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const older = R.loadAlways();
    await R.saveRule("fictional.invalid", null);
    expect(R.alwaysRules.peek()).toEqual({});
    finish({ "fictional.invalid": "chromium" }); await older;
    expect(R.alwaysRules.peek()).toEqual({});
  } finally { get.mockReset(); set.mockReset(); get.mockImplementation(async () => savedRules); }
});

it("does not publish either rule list from a different workspace", async () => {
  R.siteRules.value = {}; R.alwaysRules.value = {};
  let finishRules!: (value: unknown) => void, finishAlways!: (value: unknown) => void;
  get.mockImplementationOnce(() => new Promise(resolve => { finishRules = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { finishAlways = resolve; }));
  const rules = R.loadRules(), always = R.loadAlways();
  try {
    context.workspace = "local:other";
    finishRules({ "fictional.invalid": "chromium" }); finishAlways({ "fictional.invalid": "chromium" });
    await Promise.all([rules, always]);
    expect(R.siteRules.peek()).toEqual({});
    expect(R.alwaysRules.peek()).toEqual({});
  } finally { context.workspace = "local:me"; }
});
