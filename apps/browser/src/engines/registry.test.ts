import { expect, it, vi } from "vitest";
const hostGet = vi.fn(async (): Promise<unknown> => null);
let savedRules: Record<string, string> = {};
const get = vi.fn(async (): Promise<unknown> => savedRules);
const set = vi.fn(async (key: string, value: unknown) => {
  if (typeof value === "object" && value) savedRules = value as Record<string, string>;
});
const listeners = new Map<string, (value: any) => void>();
vi.mock("../mini", () => ({ engineAction: vi.fn(), hostGet, mini: { app: { id: "dev.mini.browser" }, context: { workspace: "local:me" }, on: (event: string, fn: any) => { listeners.set(event, fn); return () => {}; }, kv: { get, set } } }));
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
