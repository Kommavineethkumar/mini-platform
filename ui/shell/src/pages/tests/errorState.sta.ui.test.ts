// @vitest-environment happy-dom
// Pre-mended, fourth step: more of the design's STA states through ErrorState. A portal that asks Mini to slow down (STA-18)
// gets a warning card that counts its wait down and tries once it is over; pages whose failed read was drawn as "Off",
// "Loading…" or a quiet note (STA-14) now show the three-part card with a true "What is safe".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { api, HostError } from "../../api/client";
import { humanError, portalSlowDown, waitWords } from "../common/errors";
import { failureNote, slowDownWait } from "../common/fixPlanners";
import { ErrorState } from "../common/ui";
import { Running } from "../settings/Running";
import { Notifications } from "../settings/Notifications";
import { Background } from "../settings/Background";
import { RelaySessions } from "../relay/Sessions";
import { labPremended, resetLabsForTest } from "../../state/labs";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); labPremended.value = true; });
afterEach(() => { act(() => { render(null, root); }); root.remove(); resetLabsForTest(); vi.useRealTimers(); vi.restoreAllMocks(); });

const mount = (vnode: ComponentChild) => act(() => { render(vnode, root); });
const one = <T extends Element = HTMLElement>(sel: string, from: ParentNode = root): T => { const el = from.querySelector<T>(sel); if (!el) throw new Error(`missing ${sel}`); return el; };
const facts = () => [...root.querySelectorAll(".mini-fail-facts > .mini-fail-fact")].map((f) => [one("dt", f).textContent, one("dd", f).textContent]);
const button = (label: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === label); if (!b) throw new Error(`missing button ${label}`); return b; };
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };

describe("a portal that asks Mini to slow down (STA-18)", () => {
  const limited = (ms: number) => new HostError(429, { code: "rate_limited" as never, message: "Too Many Requests", detail: { portalStatus: 429, retryAfterMs: ms } });

  it("is worded with the wait the portal asked for, and read back exactly", () => {
    expect(humanError(limited(12_000))).toBe("The portal asked Mini to slow down. Wait 12 seconds, then try again.");
    expect(humanError(limited(90_000))).toBe("The portal asked Mini to slow down. Wait 2 minutes, then try again.");
    expect(waitWords(1)).toBe("1 second");
    expect(waitWords(60_000)).toBe("1 minute");
    expect(slowDownWait(portalSlowDown(12_000))).toBe(12_000);
    expect(slowDownWait(portalSlowDown(90_000))).toBe(120_000);
    expect(slowDownWait("Wait 12 seconds, then try again.")).toBeUndefined();
    // Not the portal (Mini's own app-action limit): the host's words stay, and nothing is counted down.
    const busy = new HostError(429, { code: "rate_limited" as never, message: "Mini is busy running app actions. Try again when some work finishes.", detail: { retryAfterMs: 1000 } });
    expect(humanError(busy)).toBe("Mini is busy running app actions. Try again when some work finishes.");
    expect(failureNote(humanError(busy), { canRetry: true })).toBeUndefined();
  });

  it("counts the wait down, tries once it is over, and offers Try again now", async () => {
    vi.useFakeTimers();
    let settle: () => void = () => {};
    const retry = vi.fn(() => new Promise<void>((r) => { settle = r; }));
    const error = humanError(limited(12_000));
    mount(h(ErrorState, { error, onRetry: retry, title: "Mini cannot load the team" }));
    const card = one(".mini-error-card");
    expect(card.getAttribute("data-failure")).toBe("limit");
    expect(card.getAttribute("data-tone")).toBe("warn");
    expect(facts()).toEqual([
      ["1What happened", error],
      ["2What is safe", "Nothing was lost. Mini will try again in 12 seconds."],
      ["3One thing to do", "Mini tries again by itself once the wait is over, or press Try again now."],
    ]);
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(facts()[1][1]).toBe("Nothing was lost. Mini will try again in 7 seconds.");
    expect(retry).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(7000); });
    expect(retry).toHaveBeenCalledTimes(1);
    expect(button("Trying again…").disabled).toBe(true);
    expect(facts()[1][1]).toBe("Nothing was lost. Mini is trying again.");
    await act(async () => { settle(); await Promise.resolve(); });
    // Turned away again with the same wait: it waits the whole wait again, not a back-off of its own.
    await act(async () => { vi.advanceTimersByTime(11_000); });
    expect(retry).toHaveBeenCalledTimes(1);
    act(() => { button("Try again now").click(); });
    expect(retry).toHaveBeenCalledTimes(2);
    await act(async () => { settle(); await Promise.resolve(); });
    // Coming back online is no reason to call a portal that asked for a wait.
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it("starts over with a new wait when the portal names one", async () => {
    vi.useFakeTimers();
    const retry = vi.fn(() => Promise.resolve());
    mount(h(ErrorState, { error: humanError(limited(12_000)), onRetry: retry }));
    await act(async () => { vi.advanceTimersByTime(4000); });
    mount(h(ErrorState, { error: humanError(limited(30_000)), onRetry: retry }));
    expect(facts()[1][1]).toBe("Nothing was lost. Mini will try again in 30 seconds.");
    await act(async () => { vi.advanceTimersByTime(12_000); });
    expect(retry).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(18_000); });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("promises no try of its own without a retry, or when the caller turns that off", async () => {
    vi.useFakeTimers();
    const error = humanError(limited(12_000));
    mount(h(ErrorState, { error }));
    expect(facts()).toEqual([["1What happened", error], ["2One thing to do", "Wait, then try again."]]);
    const retry = vi.fn();
    mount(h(ErrorState, { error, onRetry: retry, autoRetry: false }));
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(retry).not.toHaveBeenCalled();
    expect(button("Try again")).toBeTruthy();
  });

  it("keeps the old markup with the lab off", () => {
    labPremended.value = false;
    mount(h(ErrorState, { error: humanError(limited(12_000)), onRetry: () => {} }));
    expect(root.querySelector(".mini-error-card")).toBeNull();
    expect(root.textContent).toContain("Wait 12 seconds");
  });

  it("with the lab off still says what is safe and what to do, with the raw words behind Technical details", () => {
    labPremended.value = false;
    mount(h(ErrorState, { error: "Mini cannot list your apps.", safe: "Nothing was changed.", todo: "Check the host, then try again.", details: "E_LIST 503", onRetry: () => {} }));
    const box = root.querySelector('[role="alert"]');
    expect(root.querySelector(".mini-error-card")).toBeNull();
    expect(box?.textContent).toContain("Nothing was changed.");
    expect(box?.textContent).toContain("Check the host, then try again.");
    expect(box?.querySelector("details summary")?.textContent).toBe("Technical details");
    expect(box?.querySelector("details")?.textContent).toContain("E_LIST 503");
  });
});

describe("a failed read is never drawn as settings or an empty list (STA-14)", () => {
  const down = () => Promise.reject(new TypeError("Failed to fetch"));

  it("Running shows the card, not Loading… for ever", async () => {
    vi.spyOn(api, "running").mockImplementation(down);
    mount(h(Running, { toast: () => {} }));
    await flush();
    expect(root.textContent).not.toContain("Loading…");
    expect(one(".mini-error-card").textContent).toContain("Mini cannot list what is running");
    expect(facts()[1]).toEqual(["2What is safe", "Nothing was paused, stopped or started. Mini was only reading the list. Mini will try again when it reconnects."]);
  });

  it("Notifications and Background show the card in place of switches drawn as Off", async () => {
    vi.spyOn(api, "notifications").mockImplementation(down);
    mount(h(Notifications, { toast: () => {} } as never));
    await flush();
    expect(one(".mini-error-card").textContent).toContain("Mini cannot read its notification settings");
    expect(root.textContent).not.toContain("Off: nothing shows outside Mini's window.");
    expect(root.querySelector('[aria-label="Show notifications on this computer"]')).toBeNull();
    act(() => { render(null, root); });

    vi.spyOn(api, "background").mockImplementation(down);
    mount(h(Background, { toast: () => {} }));
    await flush();
    expect(one(".mini-error-card").textContent).toContain("Mini cannot read its background settings");
    expect(root.textContent).not.toContain("Off: Mini quits with its last window.");
  });

  it("Relay's connected devices show the card, and Try again reads them", async () => {
    const sessions = vi.spyOn(api, "relaySessions").mockRejectedValueOnce(new HostError(500, { code: "internal", message: "" }))
      .mockResolvedValue({ sessions: [] } as never);
    mount(h(RelaySessions, { count: 0, onRevoke: async () => {} }));
    await flush();
    expect(facts()).toEqual([
      ["1What happened", "Something went wrong inside Mini. Try again."],
      ["2What is safe", "No device was signed out or forgotten."],
      ["3One thing to do", "Try again."],
    ]);
    expect(root.textContent).not.toContain("No connected devices.");
    act(() => { button("Try again").click(); });
    await flush();
    expect(sessions).toHaveBeenCalledTimes(2);
    expect(root.querySelector(".mini-error-card")).toBeNull();
    expect(root.textContent).toContain("No connected devices.");
  });
});
