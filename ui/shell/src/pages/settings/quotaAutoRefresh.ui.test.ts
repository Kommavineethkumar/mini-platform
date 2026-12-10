// @vitest-environment happy-dom
// Settings › Models reads a quota that has gone out of date again by itself. Each read starts a provider's CLI, so
// this pins down when it may: one registration at a time, only what has a reading, only while the page can be seen,
// spaced out, and never in a way the person has to notice when it fails.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type AcpRegistration, type AcpStatus, type ProviderQuotaWindow } from "../../api/client";
import { useLoad } from "../common/hooks";
import { AcpRegistrations } from "./Models";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, acpRegistrations: vi.fn(), checkAcp: vi.fn() } };
});

const MIN = 60_000;
const NOW = 1_700_000_000_000;
const win = (over: Partial<ProviderQuotaWindow> = {}): ProviderQuotaWindow => ({ label: "Weekly", usedPercent: 38, durationMinutes: 10_080, resetsAt: null, ...over });
const reg = (id: string, status: Partial<AcpStatus> | null): AcpRegistration => ({
  id, name: `Runtime ${id}`, allowTurns: true, canSignIn: false, history: [],
  status: status && { authMethodsOffered: false, models: ["sonnet"], usage: null, checkedAt: NOW, ...status },
});
/** A registration whose reading and last check are both `age` old. */
const read = (id: string, age: number) => reg(id, { usage: [win()], usageAt: Date.now() - age, checkedAt: Date.now() - age });
const stale = (id: string) => read(id, 20 * MIN);
const STATUS: AcpStatus = { authMethodsOffered: false, models: ["sonnet"], usage: [win()], checkedAt: NOW };

/** The list the page loads, as `Models` hands it to the group. */
function Page() {
  const registrations = useLoad(api.acpRegistrations, []);
  return h(AcpRegistrations, { registrations, openApp: vi.fn(), toast: vi.fn() } as never);
}

describe("automatic quota refresh", () => {
  let root: HTMLElement;
  let visibility: "visible" | "hidden";
  const checkAcp = vi.mocked(api.checkAcp);
  const list = vi.mocked(api.acpRegistrations);
  /** Let `ms` pass, with every timer and answer that falls due. */
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const mount = async () => { act(() => render(h(Page, null), root)); await pass(0); };
  const show = async (state: "visible" | "hidden") => {
    visibility = state;
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(0); });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    root = document.createElement("div");
    document.body.append(root);
    list.mockReset();
    checkAcp.mockReset();
  });
  afterEach(() => {
    act(() => render(null, root));
    root.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("reads a stale quota again once, quietly, and leaves it alone once it is fresh", async () => {
    list.mockResolvedValueOnce([stale("acp_1")]);
    list.mockImplementation(async () => [read("acp_1", 0)]);
    checkAcp.mockResolvedValue(STATUS);
    await mount();
    expect(checkAcp.mock.calls).toEqual([["acp_1", { quiet: true }]]);
    expect(list).toHaveBeenCalledTimes(2);
    await pass(4 * MIN);
    expect(checkAcp).toHaveBeenCalledOnce();
  });

  it("does not try again for 30 minutes when the attempt brought nothing back", async () => {
    list.mockImplementation(async () => [stale("acp_1")]);
    checkAcp.mockRejectedValue(new Error("The runtime did not start."));
    await mount();
    expect(checkAcp).toHaveBeenCalledOnce();
    expect(list).toHaveBeenCalledOnce();
    await pass(4 * MIN);
    expect(checkAcp).toHaveBeenCalledOnce();
    await pass(25 * MIN);
    expect(checkAcp).toHaveBeenCalledOnce();
    await pass(2 * MIN);
    expect(checkAcp).toHaveBeenCalledTimes(2);
  });

  it("holds back as long after a check that succeeded without a fresh reading", async () => {
    // The host kept the old reading: the row comes back checked now, read 20 minutes ago.
    list.mockResolvedValueOnce([stale("acp_1")]);
    list.mockImplementation(async () => [reg("acp_1", { usage: [win()], usageAt: NOW - 20 * MIN, checkedAt: NOW })]);
    checkAcp.mockResolvedValue(STATUS);
    await mount();
    expect(checkAcp).toHaveBeenCalledOnce();
    await pass(29 * MIN);
    expect(checkAcp).toHaveBeenCalledOnce();
  });

  it("never starts a runtime that has no reading", async () => {
    list.mockImplementation(async () => [reg("acp_1", null), reg("acp_2", { usage: null, checkedAt: NOW - 60 * MIN }), reg("acp_3", { usage: [], checkedAt: NOW - 60 * MIN })]);
    await mount();
    await pass(60 * MIN);
    expect(checkAcp).not.toHaveBeenCalled();
  });

  it("reads again a reading too old to show, and says what is missing until it has", async () => {
    // Read two days ago and not checked since: there are no meters to draw, and nobody should have to press anything.
    list.mockResolvedValueOnce([read("acp_1", 48 * 60 * MIN)]);
    list.mockImplementation(async () => [read("acp_1", 0)]);
    let answer: (status: AcpStatus) => void = () => {};
    checkAcp.mockImplementation(() => new Promise<AcpStatus>((resolve) => { answer = resolve; }));
    await mount();
    expect(checkAcp.mock.calls).toEqual([["acp_1", { quiet: true }]]);
    expect(root.querySelector("[data-quota]")).toBeNull();
    expect(root.textContent).toContain("The last quota reading is more than a day old.");
    expect(root.textContent).not.toContain("Account quota unavailable.");
    await act(async () => { answer(STATUS); await vi.advanceTimersByTimeAsync(0); });
    expect(root.querySelector("[data-quota]")).not.toBeNull();
    expect(root.textContent).not.toContain("more than a day old");
    expect(checkAcp).toHaveBeenCalledOnce();
  });

  it("leaves a current reading alone until it goes stale", async () => {
    list.mockImplementation(async () => [reg("acp_1", { usage: [win()], usageAt: NOW, checkedAt: NOW })]);
    checkAcp.mockRejectedValue(new Error("no"));
    await mount();
    await pass(15 * MIN);
    expect(checkAcp).not.toHaveBeenCalled();
    await pass(MIN);
    expect(checkAcp).toHaveBeenCalledOnce();
  });

  it("does nothing while the window is hidden, and catches up when it is shown", async () => {
    visibility = "hidden";
    list.mockImplementation(async () => [stale("acp_1")]);
    checkAcp.mockRejectedValue(new Error("no"));
    await mount();
    await pass(10 * MIN);
    expect(checkAcp).not.toHaveBeenCalled();
    await show("visible");
    expect(checkAcp).toHaveBeenCalledOnce();
  });

  it("checks two stale rows one after the other, never together", async () => {
    const fresh = new Set<string>();
    list.mockImplementation(async () => ["acp_1", "acp_2"].map((id) => fresh.has(id) ? read(id, 0) : stale(id)));
    let running = 0, most = 0;
    const finish: (() => void)[] = [];
    checkAcp.mockImplementation((id) => new Promise((resolve) => {
      most = Math.max(most, ++running);
      finish.push(() => { running--; fresh.add(id); resolve(STATUS); });
    }));
    await mount();
    expect(checkAcp.mock.calls.map(([id]) => id)).toEqual(["acp_1"]);
    // The first is still out: neither a look nor a list that arrives meanwhile starts the second.
    await pass(3 * MIN);
    expect(checkAcp).toHaveBeenCalledOnce();
    await act(async () => { finish[0]?.(); await vi.advanceTimersByTimeAsync(0); });
    expect(checkAcp.mock.calls.map(([id]) => id)).toEqual(["acp_1", "acp_2"]);
    await act(async () => { finish[1]?.(); await vi.advanceTimersByTimeAsync(0); });
    await pass(4 * MIN);
    expect(checkAcp).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
  });

  it("moves on to the next stale row at the next look when the first one fails", async () => {
    list.mockImplementation(async () => [stale("acp_1"), stale("acp_2")]);
    checkAcp.mockRejectedValue(new Error("no"));
    await mount();
    expect(checkAcp.mock.calls.map(([id]) => id)).toEqual(["acp_1"]);
    await pass(MIN);
    expect(checkAcp.mock.calls.map(([id]) => id)).toEqual(["acp_1", "acp_2"]);
    await pass(MIN);
    expect(checkAcp).toHaveBeenCalledTimes(2);
  });

  it("shows no error and disables nothing, whether the attempt is out or has failed", async () => {
    list.mockImplementation(async () => [reg("acp_1", { usage: [win({ resetsAt: NOW / 1000 - 60 })], usageAt: NOW - 20 * MIN, checkedAt: NOW - 20 * MIN })]);
    let fail = () => {};
    checkAcp.mockImplementation(() => new Promise((_, reject) => { fail = () => reject(new Error("The runtime did not start.")); }));
    await mount();
    const calm = () => {
      expect(root.querySelector('[role="alert"]')).toBeNull();
      expect([...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.disabled)).toEqual([]);
      expect(root.querySelector('[data-setting="acp_1"]')?.textContent).not.toContain("Refreshing…");
    };
    expect(checkAcp).toHaveBeenCalledOnce();
    expect(root.textContent).toContain("reset passed, refreshing…");
    calm();
    await act(async () => { fail(); await vi.advanceTimersByTimeAsync(0); });
    expect(root.textContent).not.toContain("refreshing…");
    expect(root.textContent).toContain("reset passed");
    calm();
  });

  it("stops looking when the page is closed", async () => {
    list.mockImplementation(async () => [read("acp_1", 14 * MIN)]);
    checkAcp.mockRejectedValue(new Error("no"));
    await mount();
    act(() => render(null, root));
    expect(vi.getTimerCount()).toBe(0);
    await pass(60 * MIN);
    expect(checkAcp).not.toHaveBeenCalled();
  });
});
