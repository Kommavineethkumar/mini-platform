// @vitest-environment happy-dom
// Pre-mended, STA-10: a window that cannot reach its host at start shows the three-part card when the last switch value this
// device read is on, asks the host again by itself (never while hidden), and starts the window again only once the host
// answers. A lost session or the window's own code reload only on a press. With the switch off, or never read, the old line.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { HostLost } from "./HostLost";
import { BOOT_KEY } from "./hostLostModel";
import { HostError } from "../api/client";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); localStorage.clear(); sessionStorage.clear(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const facts = () => [...root.querySelectorAll(".mini-fail-facts > .mini-fail-fact")].map((f) => [f.querySelector("dt")?.textContent, f.querySelector("dd")?.textContent]);
const must = <T>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === label);

describe("HostLost", () => {
  it("says what happened, what is safe and the one thing to do, and asks again by itself until the host answers", async () => {
    vi.useFakeTimers();
    const probe = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue({});
    const restart = vi.fn();
    await act(async () => { render(h(HostLost, { error: "Cannot reach Mini on this computer. Is it still running?", probe, restart }), root); });
    expect(root.querySelector(".mini-fail-title")?.textContent).toContain("Mini cannot reach its host");
    expect(facts()[0]).toEqual(["1What happened", "This window cannot reach Mini’s host, so it cannot open your desk."]);
    expect(facts()[1]).toEqual(["2What is safe", "This window had not opened anything yet, so nothing in it was lost."]);
    expect(facts()[2][1]).toContain("Check that Mini is still running on this computer.");
    expect(facts()[2][1]).toContain("It asks again in 2 seconds.");
    expect(probe).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(2000); }); await flush();
    expect(probe).toHaveBeenCalledTimes(1);
    expect(facts()[0][1]).toMatch(/It has asked again 1 time since \d\d:\d\d\.$/);
    expect(restart).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(4000); }); await flush();
    expect(probe).toHaveBeenCalledTimes(2);
    expect(facts()[0][1]).toContain("2 times");
    await act(async () => { vi.advanceTimersByTime(8000); }); await flush();
    expect(probe).toHaveBeenCalledTimes(3);
    expect(restart).toHaveBeenCalledTimes(1);
  });

  it("starts again by itself once: back on the card with the host answering, it stops and offers Reload", async () => {
    const probe = vi.fn().mockResolvedValue({});
    const restart = vi.fn();
    const props = { error: "Cannot reach Mini on this computer. Is it still running?", probe, restart };
    await act(async () => { render(h(HostLost, props), root); });
    act(() => { must(button("Try again"), "Try again").click(); });
    await flush();
    expect(restart).toHaveBeenCalledTimes(1);
    // The window reloaded and failed the same way: the same card, in the same window's session.
    act(() => { render(null, root); });
    await act(async () => { render(h(HostLost, props), root); });
    act(() => { must(button("Try again"), "Try again").click(); });
    await flush();
    expect(restart).toHaveBeenCalledTimes(1);
    expect(facts()[0][1]).toContain("started again by itself and still could not open your desk");
    expect(root.querySelector(".mini-retry-in")).toBeNull();
    act(() => { must(button("Reload the window"), "Reload").click(); });
    expect(restart).toHaveBeenCalledTimes(2);
  });

  it("an ask that never gets a reply counts as no answer, and the card asks again", async () => {
    vi.useFakeTimers();
    const probe = vi.fn(() => new Promise(() => {}));
    const restart = vi.fn();
    await act(async () => { render(h(HostLost, { error: "Failed to fetch", probe, restart }), root); });
    await act(async () => { vi.advanceTimersByTime(2000); }); await flush();
    expect(button("Trying again…")?.disabled).toBe(true);
    await act(async () => { vi.advanceTimersByTime(10_000); }); await flush();
    expect(must(button("Try again"), "Try again").disabled).toBe(false);
    await act(async () => { vi.advanceTimersByTime(4000); }); await flush();
    expect(probe).toHaveBeenCalledTimes(2);
    expect(restart).not.toHaveBeenCalled();
  });

  it("takes the keyboard focus on Try again, and gives it back there once an ask ends", async () => {
    let fail: (e: unknown) => void = () => {};
    const probe = vi.fn(() => new Promise((_, no) => { fail = no; }));
    await act(async () => { render(h(HostLost, { error: "Failed to fetch", probe, restart: vi.fn() }), root); });
    await flush();
    expect(document.activeElement).toBe(button("Try again"));
    act(() => { must(button("Try again"), "Try again").click(); });
    await flush();
    expect(button("Trying again…")?.disabled).toBe(true);
    // A browser drops the focus of a button that turns disabled, to <body> (stood in for by a field that goes away).
    act(() => { const gone = document.createElement("input"); document.body.append(gone); gone.focus(); gone.remove(); });
    expect(document.activeElement).toBe(document.body);
    await act(async () => { fail(new TypeError("Failed to fetch")); }); await flush();
    expect(document.activeElement).toBe(button("Try again"));
  });

  it("a refusal is the host answering, so the window starts again", async () => {
    const probe = vi.fn().mockRejectedValue(new HostError(401, { code: "unauthenticated", message: "" } as never));
    const restart = vi.fn();
    await act(async () => { render(h(HostLost, { error: "Failed to fetch", probe, restart }), root); });
    act(() => { must(button("Try again"), "Try again").click(); });
    await flush();
    expect(probe).toHaveBeenCalledTimes(1);
    expect(restart).toHaveBeenCalledTimes(1);
  });

  it("Try again asks at once, and asks nothing while the window is hidden", async () => {
    vi.useFakeTimers();
    const probe = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const restart = vi.fn();
    await act(async () => { render(h(HostLost, { error: "Failed to fetch", probe, restart }), root); });
    act(() => { must(button("Try again"), "Try again").click(); });
    await flush();
    expect(probe).toHaveBeenCalledTimes(1);
    const vis = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => { vi.advanceTimersByTime(120_000); }); await flush();
    expect(probe).toHaveBeenCalledTimes(1);
    vis.mockReturnValue("visible");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); await flush();
    expect(probe).toHaveBeenCalledTimes(2);
    expect(restart).not.toHaveBeenCalled();
  });

  it("a lost session reloads only on the press, and never asks by itself", async () => {
    vi.useFakeTimers();
    const probe = vi.fn().mockResolvedValue({});
    const restart = vi.fn();
    await act(async () => { render(h(HostLost, { error: "Mini lost its session with this computer. Reload the window to reconnect.", probe, restart }), root); });
    expect(root.querySelector(".mini-fail-title")?.textContent).toContain("This window lost its session with Mini");
    await act(async () => { vi.advanceTimersByTime(120_000); }); await flush();
    expect(probe).not.toHaveBeenCalled();
    expect(restart).not.toHaveBeenCalled();
    act(() => { must(button("Reload the window"), "Reload the window").click(); });
    expect(restart).toHaveBeenCalledTimes(1);
    expect(probe).not.toHaveBeenCalled();
  });

  it("this window's own code: Reload the window, with the raw words behind Details", async () => {
    const restart = vi.fn();
    await act(async () => { render(h(HostLost, { error: "Failed to fetch dynamically imported module", code: true, probe: vi.fn(), restart }), root); });
    expect(root.querySelector(".mini-fail-title")?.textContent).toContain("This window did not finish loading");
    expect(root.textContent).not.toContain("It asks again");
    act(() => { must(button("Reload the window"), "Reload the window").click(); });
    expect(restart).toHaveBeenCalledTimes(1);
  });
});

describe("the start screen follows the switch this device last read", () => {
  // The real App, with a host that does not answer: init fails with the shell's own words.
  const start = async (on: boolean | undefined) => {
    if (on !== undefined) localStorage.setItem(BOOT_KEY, on ? "1" : "0");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "t", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
    // A lazy import the last App started must land before the module cache is cleared, or the next App import can wait on it forever.
    await vi.dynamicImportSettled();
    vi.resetModules();
    const { App } = await import("../App");
    await act(async () => { render(h(App, {}), root); });
    await flush();
  };
  afterEach(() => { delete (window as unknown as Record<string, unknown>).__MINI__; });

  it("on: the three-part card", async () => {
    await start(true);
    expect(root.querySelector('[data-testid="host-lost"] .mini-error-card')).not.toBeNull();
    expect(root.querySelector(".mini-fail-title")?.textContent).toContain("Mini cannot reach its host");
  }, 30_000);

  it("a window that read the switch keeps it on this device, and nothing before it was read", async () => {
    await start(undefined);
    const { labPremended, labsKnown } = await import("../state/labSignals");
    act(() => { labPremended.value = true; });
    expect(localStorage.getItem(BOOT_KEY)).toBeNull();
    act(() => { labsKnown.value = true; });
    expect(localStorage.getItem(BOOT_KEY)).toBe("1");
    act(() => { labPremended.value = false; });
    expect(localStorage.getItem(BOOT_KEY)).toBe("0");
  }, 30_000);

  // Each case loads the whole App fresh; one load per test keeps each inside its own timeout under a full parallel run.
  it("off: the old line", async () => {
    await start(false);
    expect(root.querySelector('[data-testid="host-lost"]')).toBeNull();
    expect(root.querySelector(".boot")?.textContent).toContain("Mini cannot reach its host");
    expect(root.querySelector(".mini-error-card")).toBeNull();
    // The host's raw words sit behind Technical details, and the one button has the keyboard focus.
    expect(root.querySelector(".boot details summary")?.textContent).toBe("Technical details");
    expect(document.activeElement).toBe(root.querySelector(".boot button"));
  }, 30_000);

  it("never read: the old line", async () => {
    await start(undefined);
    expect(root.querySelector('[data-testid="host-lost"]')).toBeNull();
    expect(root.querySelector(".mini-error-card")).toBeNull();
  }, 30_000);
});
