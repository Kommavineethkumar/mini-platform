// @vitest-environment happy-dom
// Settings › Models: an agent provider's account quota drawn as meters, with a countdown that moves on its own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type AcpRegistration, type AcpStatus, type ProviderQuotaWindow } from "../../api/client";
import { QuotaMeters } from "./QuotaMeters";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, checkAcp: vi.fn(), acpRegistrations: vi.fn() } };
});

const MIN = 60_000;
const NOW = 1_700_000_000_000;
const secondsFromNow = (ms: number) => (NOW + ms) / 1000;
const win = (over: Partial<ProviderQuotaWindow> = {}): ProviderQuotaWindow => ({ label: "Weekly", usedPercent: 38, durationMinutes: 10_080, resetsAt: null, ...over });
const reg = (status: Partial<AcpStatus> | null, over: Partial<AcpRegistration> = {}): AcpRegistration => ({
  id: "acp_1", name: "Claude Code", allowTurns: true, canSignIn: false, history: [],
  status: status && { authMethodsOffered: false, models: ["sonnet"], usage: null, checkedAt: NOW, ...status },
  ...over,
});

describe("QuotaMeters", () => {
  let root: HTMLElement;
  const mount = (row: AcpRegistration, refreshing = false) => act(() => render(h(QuotaMeters, { row, refreshing }), root));
  const bars = () => [...root.querySelectorAll<HTMLElement>('[role="progressbar"]')];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    root = document.createElement("div");
    document.body.append(root);
  });
  afterEach(() => {
    act(() => render(null, root));
    root.remove();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("draws one bar per window, with the numbers as text", () => {
    mount(reg({ usage: [win({ label: "Session", usedPercent: 12.4, durationMinutes: 300 }), win({ usedPercent: 91 }), win({ label: "Weekly Opus", usedPercent: 250 })] }));
    expect(bars().map((bar) => [bar.getAttribute("aria-label"), bar.getAttribute("aria-valuenow")])).toEqual([
      ["Session used", "12"], ["Weekly used", "91"], ["Weekly Opus used", "100"],
    ]);
    expect(bars().map((bar) => bar.style.getPropertyValue("--c"))).toEqual(["var(--ok)", "var(--danger)", "var(--danger)"]);
    const rows = [...root.querySelectorAll("[data-quota-window]")].map((row) => row.textContent);
    expect(rows[0]).toContain("12% used · 88% left");
    expect(rows[1]).toContain("91% used · 9% left");
    expect(rows[2]).toContain("100% used · 0% left");
    expect(root.querySelector('[role="group"]')?.getAttribute("aria-label")).toBe("Claude Code quota");
  });

  it("draws nothing when there is no reading", () => {
    const history: AcpRegistration["history"] = [{ at: NOW - MIN, kind: "quota", windows: [win()] }];
    for (const row of [reg(null), reg({ usage: null }, { history }), reg({ usage: [] }), reg({ usage: [win()], usageAt: NOW - 25 * 60 * MIN })]) {
      mount(row);
      expect(root.innerHTML).toBe("");
    }
  });

  it("says when the reading was taken, and nothing more while it is current", () => {
    mount(reg({ usage: [win()], usageAt: NOW - 3 * MIN }));
    expect(root.textContent).toContain("Read 3 min ago");
    expect(root.textContent).not.toContain("may be out of date");
    expect(root.textContent).not.toContain("last refresh failed");
  });

  it("marks a stale reading", () => {
    mount(reg({ usage: [win()], usageAt: NOW - 16 * MIN }));
    expect(root.textContent).toContain("Read 16 min ago · may be out of date");
  });

  it("says the last refresh failed only when the failure is newer than the reading", () => {
    mount(reg({ usage: [win()], usageAt: NOW - 2 * MIN }, { checkError: { reason: "The runtime did not start.", at: NOW - MIN } }));
    expect(root.textContent).toContain("Read 2 min ago · last refresh failed");
    mount(reg({ usage: [win()], usageAt: NOW - 2 * MIN }, { checkError: { reason: "The runtime did not start.", at: NOW - 5 * MIN } }));
    expect(root.textContent).not.toContain("last refresh failed");
  });

  it("names the pace only when use runs ahead of it", () => {
    const half = { durationMinutes: 300, resetsAt: secondsFromNow(150 * MIN) };
    mount(reg({ usage: [win({ ...half, usedPercent: 80 })] }));
    expect(root.textContent).toContain("resets in 2h 30m · ahead of even pace");
    mount(reg({ usage: [win({ ...half, usedPercent: 20 })] }));
    expect(root.textContent).toContain("resets in 2h 30m");
    expect(root.textContent).not.toContain("even pace");
  });

  it("says a reset has passed, and that a refresh is on its way when one is", () => {
    const row = reg({ usage: [win({ resetsAt: secondsFromNow(-MIN) })] });
    mount(row);
    expect(root.textContent).toContain("reset passed");
    expect(root.textContent).not.toContain("refreshing");
    mount(row, true);
    expect(root.textContent).toContain("reset passed, refreshing…");
  });

  it("moves the countdown and the age on its own, without asking the host", () => {
    mount(reg({ usage: [win({ resetsAt: secondsFromNow(10 * MIN + 5_000) })] }));
    expect(root.textContent).toContain("resets in 10m");
    expect(root.textContent).toContain("Read just now");
    act(() => { vi.advanceTimersByTime(MIN); });
    expect(root.textContent).toContain("resets in 9m");
    expect(root.textContent).toContain("Read 1 min ago");
    act(() => { vi.advanceTimersByTime(10 * MIN); });
    expect(root.textContent).toContain("reset passed");
    expect(api.checkAcp).not.toHaveBeenCalled();
    expect(api.acpRegistrations).not.toHaveBeenCalled();
  });

  it("stops its clock when it goes away", () => {
    mount(reg({ usage: [win()] }));
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    act(() => render(null, root));
    expect(vi.getTimerCount()).toBe(0);
  });
});
