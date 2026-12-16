import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ settings: vi.fn(), framesOf: vi.fn(), post: vi.fn() }));
vi.mock("../api/client", () => ({ api: { settings: mock.settings } }));
vi.mock("./bridge", () => ({ framesOf: mock.framesOf, post: mock.post }));
vi.mock("../state/store", () => ({ apps: { value: [{ id: "a" }, { id: "b" }] } }));
import { prefetchAppOpen, pushAllSettings, pushSettings, pushSettingsNow, readSettings, takePrefetchedSettings } from "./settingsPush";

beforeEach(() => {
  vi.clearAllMocks();
  mock.framesOf.mockImplementation((id: string) => [{ appId: id, ready: true }]);
  mock.settings.mockResolvedValue({ theme: "dark" });
});

describe("frame settings reads", () => {
  it("refreshes only the apps named by an invalidation burst", async () => {
    await pushAllSettings(["a", "a"]);
    expect(mock.settings.mock.calls).toEqual([["a"]]);
    expect(mock.post).toHaveBeenCalledTimes(1);
  });

  it("refreshes all open apps for a host that omits the changed app", async () => {
    await pushAllSettings();
    expect(mock.settings.mock.calls).toEqual([["a"], ["b"]]);
  });

  it("shares concurrent initialization and refresh reads without caching settled data", async () => {
    let finish!: (settings: Record<string, unknown>) => void;
    mock.settings.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const first = readSettings("a");
    const again = readSettings("a");
    const refresh = pushSettings("a");
    expect(first).toBe(again);
    expect(mock.settings).toHaveBeenCalledTimes(1);
    finish({ theme: "light" });
    await Promise.all([first, refresh]);
    await readSettings("a");
    expect(mock.settings).toHaveBeenCalledTimes(2);
  });

  it("retries failed reads and skips closed frames", async () => {
    mock.settings.mockRejectedValueOnce(new Error("offline"));
    await expect(readSettings("a")).rejects.toThrow("offline");
    await readSettings("a");
    mock.framesOf.mockReturnValue([{ ready: false }]);
    await pushSettings("b");
    expect(mock.settings.mock.calls).toEqual([["a"], ["a"]]);
  });

  it("drops only the changed app’s hover snapshot, even with no ready frames", async () => {
    mock.framesOf.mockReturnValue([]);
    mock.settings.mockResolvedValueOnce({ labsStream: false }).mockResolvedValueOnce({ mode: "unchanged" });
    prefetchAppOpen("agent");
    prefetchAppOpen("other");
    await Promise.resolve();
    pushSettingsNow("agent", { labsStream: true });
    mock.settings.mockResolvedValue({ labsStream: true });
    expect(await takePrefetchedSettings("agent")).toEqual({ labsStream: true });
    expect(await takePrefetchedSettings("other")).toEqual({ mode: "unchanged" });
    expect(mock.settings.mock.calls).toEqual([["agent"], ["other"], ["agent"]]);
  });

  it("does not reuse an in-flight hover read after an app refresh", async () => {
    let finish!: (s: Record<string, unknown>) => void;
    mock.settings.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    mock.settings.mockResolvedValue({ labsStream: true });
    prefetchAppOpen("agent");
    const refresh = pushAllSettings(["agent"]);
    finish({ labsStream: false });
    await refresh;
    expect(mock.post).toHaveBeenCalledWith({ appId: "agent", ready: true }, { type: "settings", settings: { labsStream: true } });
    expect(await takePrefetchedSettings("agent")).toEqual({ labsStream: true });
  });

  it("delivers settings already carried by an event without another read", () => {
    pushSettingsNow("a", { theme: "light" });
    expect(mock.settings).not.toHaveBeenCalled();
    expect(mock.post).toHaveBeenCalledWith({ appId: "a", ready: true }, { type: "settings", settings: { theme: "light" } });
  });
});
