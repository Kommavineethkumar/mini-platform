import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

const engines = signal<any[]>([]), tabs = signal<any>({ tabs: [] });
const engineAction = vi.fn(async (_args: any): Promise<unknown> => ({}));
const reopenTab = vi.fn(async (_id: string, _options: any) => {});
vi.mock("../state", () => ({ tabs }));
vi.mock("../pages", () => ({ reopenTab, engineOfTab: () => "chromium" }));
vi.mock("./registry", () => ({ engines, engineAction, engineById: (id: string) => engines.value.find((e) => e.id === id), engineBusy: (e: any) => ["downloading", "unpacking", "warming"].includes(e?.download?.phase), loadEngines: async () => engines.value, startEngineEvents: () => {} }));
const S = await import("./switch");
let stop: () => void;
beforeEach(() => {
  engineAction.mockReset().mockResolvedValue({}); reopenTab.mockReset().mockResolvedValue();
  S.pendingSwitches.value = {};
  tabs.value = { tabs: [{ id: "a" }, { id: "b" }] };
  engines.value = [{ id: "chromium", downloaded: false }];
  stop = S.startPendingSwitches();
});
afterEach(() => stop());
const ready = () => { engines.value = [{ id: "chromium", downloaded: true, download: { phase: "ready" } }]; };

describe("download and switch", () => {
  it("keeps browsing and switches only the requesting tab when ready", async () => {
    await S.requestEngine("a", "chromium");
    expect(engineAction).toHaveBeenCalledWith({ action: "download", engineId: "chromium" });
    expect(reopenTab).not.toHaveBeenCalled();
    ready();
    await vi.waitFor(() => expect(reopenTab).toHaveBeenCalledWith("a", { engine: "chromium" }));
    expect(engineAction).toHaveBeenCalledWith({ action: "warm", engineId: "chromium" });
    expect(S.pendingSwitches.value).toEqual({});
  });
  it("cancels a pending switch even if a ready event arrives later", async () => {
    await S.requestEngine("a", "chromium");
    await S.cancelEngineSwitch("a"); ready();
    await Promise.resolve();
    expect(reopenTab).not.toHaveBeenCalled();
    expect(engineAction).toHaveBeenCalledWith({ action: "cancel", engineId: "chromium" });
  });
  it("dismissing the banner while warming does not cancel the switch", async () => {
    await S.requestEngine("a", "chromium");
    let warm!: () => void;
    engineAction.mockImplementationOnce(() => new Promise<void>((r) => { warm = r; }));
    ready();
    S.dismissEngineProgress("a"); warm();
    await vi.waitFor(() => expect(reopenTab).toHaveBeenCalledTimes(1));
  });
  it("does not switch a tab closed during download", async () => {
    await S.requestEngine("a", "chromium"); tabs.value = { tabs: [{ id: "b" }] }; ready();
    expect(reopenTab).not.toHaveBeenCalled();
    expect(S.pendingSwitches.value.a).toBeUndefined();
  });
  it("surfaces download failure and permits retry", async () => {
    engineAction.mockRejectedValueOnce(new Error("Offline"));
    await S.requestEngine("a", "chromium");
    expect(S.pendingSwitches.value.a).toMatchObject({ phase: "error", error: "Offline" });
    await S.requestEngine("a", "chromium"); ready();
    await vi.waitFor(() => expect(reopenTab).toHaveBeenCalledTimes(1));
  });
  it("does not replace a failed repair with an automatic warm", async () => {
    engines.value = [{ id: "chromium", downloaded: true, startError: { message: "broken" } }];
    engineAction.mockRejectedValueOnce(new Error("Repair failed"));
    await S.requestEngine("a", "chromium");
    expect(engineAction).toHaveBeenCalledTimes(1);
    expect(engineAction).toHaveBeenCalledWith({ action: "repair", engineId: "chromium" });
    expect(S.pendingSwitches.value.a?.error).toBe("Repair failed");
  });
});

it("keeps a newer download request when an older tab switch completes", async () => {
  let complete!: () => void;
  reopenTab.mockImplementationOnce(() => new Promise<void>((r) => { complete = r; }));
  await S.requestEngine("a", "chromium"); ready();
  await vi.waitFor(() => expect(reopenTab).toHaveBeenCalledTimes(1));
  engines.value = [{ id: "chromium", downloaded: false, download: { phase: "downloading" } }];
  await S.requestEngine("a", "chromium");
  const token = S.pendingSwitches.value.a.token;
  complete(); await Promise.resolve(); await Promise.resolve();
  expect(S.pendingSwitches.value.a?.token).toBe(token);
});


it("leaves pending download on cancellation and permits retry", async () => {
  await S.requestEngine("a", "chromium");
  engines.value = [{ id: "chromium", downloaded: false, download: { phase: "cancelled" } }];
  expect(S.pendingSwitches.value.a).toMatchObject({ phase: "error", error: "Download cancelled" });
  expect(reopenTab).not.toHaveBeenCalled();
  engines.value = [{ id: "chromium", downloaded: false }];
  await S.requestEngine("a", "chromium"); ready();
  await vi.waitFor(() => expect(reopenTab).toHaveBeenCalledTimes(1));
});
