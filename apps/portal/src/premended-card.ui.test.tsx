// @vitest-environment happy-dom
// Pre-mended in the Portal (settings.html#premended; STA-05, STA-14, STA-18): with the shell's word that the lab is on, a
// failed read is the three-part card; with it off, today's line. The card's own asks (after a slow-down's wait, once back
// online) happen once, and every other ask waits for a press.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOT_REACHED, PortalError } from "./host";
import { Async, ErrorState, type Resource } from "./kitx";
import { setPremended } from "./premended";
import { PremendedError } from "./premendedCard";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); setPremended(false); vi.useRealTimers(); });

const show = (node: preact.ComponentChild) => act(() => { render(node, root); });
const text = () => root.textContent ?? "";
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
const unreachable = () => new PortalError("upstream_error", NOT_REACHED);

describe("the Portal's failed read", () => {
  it("keeps today's line with the lab off, and the three parts with it on", async () => {
    const retry = vi.fn();
    await show(h(ErrorState, { error: unreachable(), onRetry: retry, read: true }));
    expect(root.querySelector(".mini-error-card")).toBeNull();
    expect(text()).toContain(NOT_REACHED);

    await act(() => { setPremended(true); });
    const card = root.querySelector(".mini-error-card");
    expect(card).not.toBeNull();
    expect(card?.getAttribute("data-portal-failure")).toBe("unreachable");
    expect(text()).toContain("What happened");
    expect(text()).toContain("Mini can’t reach the portal right now.");
    expect(text()).toContain("What is safe");
    expect(text()).toContain("Nothing in your organisation was changed.");
    expect(text()).toContain("One thing to do");
    expect(retry).not.toHaveBeenCalled();
    await act(() => { (button("Try again") as HTMLButtonElement).click(); });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("a caller's own sentence stays a line even with the lab on", async () => {
    setPremended(true);
    await show(h(ErrorState, { error: "Revision 4 expired. No comparison is shown." }));
    expect(root.querySelector(".mini-error-card")).toBeNull();
    expect(text()).toContain("Revision 4 expired.");
  });

  it("STA-05: data still on the page stays, and the card says when it was loaded", async () => {
    setPremended(true);
    const at = Date.now() - 5 * 60_000;
    const res: Resource<string[]> = { data: ["Harbor"], error: unreachable(), loading: false, loadedAt: at, reload: async () => {}, set: () => {} };
    await show(h(Async<string[]>, { res, children: (d: string[]) => h("ul", null, d.map((x) => h("li", null, x))) }));
    expect(text()).toContain("Harbor");
    expect(text()).toMatch(/Showing what Mini last loaded at .+, which may be out of date\./);
    expect(root.querySelector(".mini-error-card")?.getAttribute("data-tone")).toBe("warn");
  });

  it("asks again once when this computer is back online, and not again", async () => {
    setPremended(true);
    const retry = vi.fn();
    await show(h(PremendedError, { error: unreachable(), onRetry: retry, read: true }));
    await act(() => { window.dispatchEvent(new Event("online")); });
    await act(() => { window.dispatchEvent(new Event("online")); });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("STA-18: counts the portal's wait down and asks once it is over, never sooner", async () => {
    vi.useFakeTimers();
    const retry = vi.fn();
    const e = new PortalError("rate_limited", "Too many requests", 429, { portalStatus: 429, retryAfterMs: 3000 });
    await show(h(PremendedError, { error: e, onRetry: retry, read: true }));
    expect(text()).toContain("The portal asked Mini to slow down for a moment.");
    expect(text()).toContain("Mini will try again in 3 seconds.");
    expect(button("Try again now")).toBeTruthy();
    await act(() => { vi.advanceTimersByTime(1000); });
    expect(text()).toContain("Mini will try again in 2 seconds.");
    // Coming back online is not a reason to ask before the wait is over.
    await act(() => { window.dispatchEvent(new Event("online")); });
    expect(retry).not.toHaveBeenCalled();
    await act(() => { vi.advanceTimersByTime(2000); });
    expect(retry).toHaveBeenCalledTimes(1);
    await act(() => { vi.advanceTimersByTime(10_000); });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("a 403 offers nothing to press; an ended sign-in only opens Accounts, on a press", async () => {
    setPremended(true);
    const retry = vi.fn();
    await show(h(PremendedError, { error: new PortalError("forbidden", "You do not have permission to do that. Ask an organisation admin.", 403), onRetry: retry, read: true }));
    // Only the Details toggle: nothing that acts.
    expect([...root.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["Details"]);
    expect(button("Try again")).toBeUndefined();
    expect(text()).toContain("Ask an organisation admin if you need it.");

    const open = vi.fn();
    await show(h(PremendedError, { error: new PortalError("unauthenticated", "Your sign-in to this portal has expired.", 401), onRetry: retry, read: true, onOpenAccounts: open }));
    expect(open).not.toHaveBeenCalled();
    await act(() => { (button("Open Accounts") as HTMLButtonElement).click(); });
    expect(open).toHaveBeenCalledTimes(1);
    expect(retry).not.toHaveBeenCalled();
  });
});
