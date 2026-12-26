import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { Tab } from "../core/types";

type FixtureTab = Pick<Tab, "id" | "url" | "openedAt" | "private" | "agent" | "control">;
const sourceTab = (id: string): FixtureTab => ({ id, url: `https://${id}.fixture.invalid/`, openedAt: 1, private: false, agent: false });
const engines = signal<any[]>([]), tabs = signal<{ tabs: FixtureTab[] }>({ tabs: [] });
const changeTab = (id: string, update: Partial<FixtureTab>) => {
  tabs.value = { tabs: tabs.peek().tabs.map(t => t.id === id ? { ...t, ...update } : t) };
};
const quietToast = vi.fn();
vi.mock("../live", () => ({ quietToast }));
const engineAction = vi.fn(async (_args: any): Promise<unknown> => ({}));
const reopenTab = vi.fn(async (_id: string, _options: unknown) => {});
vi.mock("../state", () => ({ tabs }));
vi.mock("../pages", () => ({ reopenTab, engineOfTab: () => "chromium" }));
vi.mock("./registry", () => ({ engines, engineAction, engineById: (id: string) => engines.value.find((e) => e.id === id), engineBusy: (e: any) => ["downloading", "unpacking", "warming"].includes(e?.download?.phase), loadEngines: async () => engines.value, startEngineEvents: () => {} }));
const S = await import("./switch");
let stop: () => void;
beforeEach(() => {
  engineAction.mockReset().mockResolvedValue({}); reopenTab.mockReset().mockResolvedValue();
  quietToast.mockClear();
  S.pendingSwitches.value = {};
  tabs.value = { tabs: [sourceTab("a"), sourceTab("b")] };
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
  it.each(["prepare download", "warm", "reopen"] as const)(
    "keeps the banner dismissed when %s fails, without retrying automatically", async phase => {
      let fail!: (error: Error) => void;
      const pending = () => new Promise<never>((_, reject) => { fail = reject; });
      if (phase === "prepare download") engineAction.mockImplementationOnce(pending);
      if (phase === "reopen") reopenTab.mockImplementationOnce(pending);
      const first = S.requestEngine("a", "chromium");
      if (phase !== "prepare download") {
        await first;
        if (phase === "warm") engineAction.mockImplementationOnce(pending);
        ready();
      }
      await vi.waitFor(() => expect(fail).toBeTypeOf("function"));
      const token = S.pendingSwitches.value.a?.token;
      S.dismissEngineProgress("a");
      fail(new Error("Fixture engine operation failed"));
      await first;
      await vi.waitFor(() => expect(S.pendingSwitches.value.a?.phase).toBe("error"));
      expect(S.pendingSwitches.value.a).toMatchObject({ token, error: "Fixture engine operation failed", dismissed: true });
      expect(engineAction.mock.calls.map(([args]) => args.action)).toEqual(phase === "prepare download" ? ["download"] : ["download", "warm"]);
      expect(reopenTab).toHaveBeenCalledTimes(phase === "reopen" ? 1 : 0);
    },
  );
  it("does not switch a tab closed during download", async () => {
    await S.requestEngine("a", "chromium"); tabs.value = { tabs: [sourceTab("b")] }; ready();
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

it("retires a page changed during download without cancelling a sibling switch", async () => {
  await S.requestEngine("a", "chromium");
  engines.value = [{ id: "chromium", downloaded: false, download: { phase: "downloading" } }];
  await S.requestEngine("b", "chromium");
  const b = S.pendingSwitches.value.b;
  changeTab("a", { url: "https://replacement.fixture.invalid/" });
  ready();

  await vi.waitFor(() => expect(reopenTab).toHaveBeenCalledWith("b", { engine: "chromium" }));
  expect(reopenTab).toHaveBeenCalledExactlyOnceWith("b", { engine: "chromium" });
  expect(b?.engineId).toBe("chromium");
  expect(S.pendingSwitches.value.a).toBeUndefined();
  expect(engineAction.mock.calls.map(([args]) => args.action)).toEqual(["download", "warm"]);
  expect(quietToast).toHaveBeenCalledExactlyOnceWith("The page or tab controls changed. Open How Mini browses again.");
});

it.each(["agent drives", "private changed", "same id new tab", "navigated away and back"] as const)(
  "does not reopen an engine selection invalidated during warm (%s)", async change => {
    await S.requestEngine("a", "chromium");
    let warmed!: () => void;
    engineAction.mockImplementationOnce(() => new Promise<void>(resolve => { warmed = resolve; }));
    ready();
    expect(S.pendingSwitches.value.a?.phase).toBe("warming");

    if (change === "agent drives") changeTab("a", { agent: true, control: "agent" });
    else if (change === "private changed") changeTab("a", { private: true });
    else if (change === "same id new tab") changeTab("a", { openedAt: 9 });
    else {
      changeTab("a", { url: "https://replacement.fixture.invalid/" });
      changeTab("a", { url: sourceTab("a").url });
    }
    warmed();
    await Promise.resolve();
    await Promise.resolve();
    expect(reopenTab).not.toHaveBeenCalled();
    expect(S.pendingSwitches.value.a).toBeUndefined();
    expect(quietToast).toHaveBeenCalledExactlyOnceWith("The page or tab controls changed. Open How Mini browses again.");
    expect(engineAction.mock.calls.map(([args]) => args.action)).toEqual(["download", "warm"]);
  });

it("checks live Agent control again before starting an engine request", async () => {
  changeTab("a", { agent: true, control: "agent" });
  await expect(S.requestEngine("a", "chromium")).rejects.toThrow("The page or tab controls changed.");
  expect(engineAction).not.toHaveBeenCalled();
  expect(reopenTab).not.toHaveBeenCalled();
  expect(S.pendingSwitches.value.a).toBeUndefined();
});
