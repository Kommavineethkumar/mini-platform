// @vitest-environment happy-dom
// Pre-mended in the Portal (settings.html#premended): STA-06's card and toast for an older portal, the Portal's boot
// failure as the three-part card, and a section whose code could not load. With the lab off each keeps today's line; with
// it on, nothing happens without a press.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOT_REACHED, PortalError } from "./host";
import { ErrorState, ToastHost, run } from "./kitx";
import { setPremended } from "./premended";
import { PremendedError, PremendedSectionFailed } from "./premendedCard";
import { bootErrorFor } from "./session";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); setPremended(false); vi.useRealTimers(); });

const show = (node: preact.ComponentChild) => act(() => { render(node, root); });
const text = () => root.textContent ?? "";
const buttons = () => [...root.querySelectorAll("button")].map((b) => b.textContent?.trim());
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
const noRoute = () => new PortalError("not_found", "No such endpoint.", 404, { portalStatus: 404 });

describe("STA-06, an older portal", () => {
  it("the card says the portal is older and offers nothing to press, so no controls and no Try again", async () => {
    setPremended(true);
    const retry = vi.fn();
    await show(h(PremendedError, { error: noRoute(), onRetry: retry, read: true }));
    expect(root.querySelector(".mini-error-card")?.getAttribute("data-portal-failure")).toBe("older");
    expect(text()).toContain("does not have this yet");
    expect(text()).toContain("Ask whoever runs your portal to update it.");
    expect(text()).not.toContain("No longer there");
    expect(buttons()).toEqual(["Details"]);
    await act(() => { window.dispatchEvent(new Event("online")); });
    expect(retry).not.toHaveBeenCalled();
  });

  it("with the lab off the line stays as today", async () => {
    await show(h(ErrorState, { error: noRoute(), onRetry: () => {}, read: true }));
    expect(root.querySelector(".mini-error-card")).toBeNull();
    expect(text()).toContain("No such endpoint.");
  });

  it("a failed action's toast says the portal is older with the lab on, and keeps the portal's words with it off", async () => {
    vi.useFakeTimers();
    await show(h(ToastHost, {}));
    await act(async () => { await run({ done: "Saved" }, () => Promise.reject(noRoute())); });
    expect(text()).toContain("No such endpoint.");
    await act(() => { vi.advanceTimersByTime(8000); });
    setPremended(true);
    await act(async () => { await run({ done: "Saved" }, () => Promise.reject(noRoute())); });
    expect(text()).toContain("This portal is older than this part of Mini, so it could not do that and nothing was changed.");
    await act(() => { vi.advanceTimersByTime(8000); });
    // A caller's own words for the failure win.
    await act(async () => { await run({ done: "Saved", fail: () => "This Portal cannot apply a reviewed snapshot." }, () => Promise.reject(noRoute())); });
    expect(text()).toContain("This Portal cannot apply a reviewed snapshot.");
    expect(text()).not.toContain("This portal is older");
  });
});

describe("the Portal's boot failure", () => {
  it("keeps the failure itself, so with the lab on it is the three-part card; off, the same line as before", async () => {
    const boot = bootErrorFor(new PortalError("upstream_error", NOT_REACHED));
    expect(boot.message).toBe(NOT_REACHED);
    expect(boot.error?.code).toBe("upstream_error");
    const retry = vi.fn();
    await show(h(ErrorState, { error: boot.error ?? boot.message, onRetry: retry, read: true }));
    expect(root.querySelector(".mini-error-card")).toBeNull();
    expect(text()).toContain(NOT_REACHED);

    await act(() => { setPremended(true); });
    expect(root.querySelector(".mini-error-card")?.getAttribute("data-portal-failure")).toBe("unreachable");
    expect(text()).toContain("Nothing in your organisation was changed.");
    expect(retry).not.toHaveBeenCalled();
    await act(() => { (button("Try again") as HTMLButtonElement).click(); });
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe("a section whose code could not load", () => {
  it("first offers Try again; from the second failure in a row, Reload the Portal, each only on a press", async () => {
    const retry = vi.fn();
    const reload = vi.fn();
    await show(h(PremendedSectionFailed, { fails: 1, onRetry: retry, onReload: reload }));
    expect(text()).toContain("The Portal could not load the code for this section");
    expect(text()).toContain("Nothing in your organisation was changed.");
    expect(buttons()).toEqual(["Try again"]);
    expect(retry).not.toHaveBeenCalled();
    await act(() => { (button("Try again") as HTMLButtonElement).click(); });
    expect(retry).toHaveBeenCalledTimes(1);

    await show(h(PremendedSectionFailed, { fails: 2, onRetry: retry, onReload: reload }));
    expect(text()).toContain("Mini may have been updated while the Portal was open.");
    expect(buttons()).toEqual(["Reload the Portal"]);
    expect(reload).not.toHaveBeenCalled();
    await act(() => { (button("Reload the Portal") as HTMLButtonElement).click(); });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
