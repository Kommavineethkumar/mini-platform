// Pre-mended in the Browser (settings.html#premended; STA-02, STA-03): with the shell's word that the lab is on, a page that did
// not open is the three-part card, its buttons are the two the card always had, and each runs only on a press. Off, today's card.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ComponentChild, h, render } from "preact";
import { act } from "preact/test-utils";
import { FailedNote } from "./PageNotes";
import { PREMENDED_COMMAND, premendedOn, watchPremended } from "../premended";

let root: HTMLElement | undefined;
const mount = async (vnode: ComponentChild) => {
  const el = document.createElement("div"); document.body.appendChild(el); root = el;
  await act(() => { render(vnode, el); });
};
afterEach(() => { if (root) { render(null, root); root.remove(); root = undefined; } document.body.innerHTML = ""; premendedOn.value = false; });
const btn = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const URL_ = "https://docs.example/guide";

describe("the shell's word", () => {
  it("turns the card on and off, and ignores other commands", () => {
    let fn: ((c: { name: string; args?: unknown }) => void) | undefined;
    const off = watchPremended({ on: (_ev, f) => { fn = f; return () => { fn = undefined; }; } });
    fn?.({ name: "browser.reload" });
    expect(premendedOn.value).toBe(false);
    fn?.({ name: PREMENDED_COMMAND, args: { on: true } });
    expect(premendedOn.value).toBe(true);
    fn?.({ name: PREMENDED_COMMAND, args: { on: false } });
    expect(premendedOn.value).toBe(false);
    off();
  });
});

describe("a page that did not open, with Pre-mended on", () => {
  it("draws what happened, what is safe and the one thing to do, with the engine's words behind Details", async () => {
    premendedOn.value = true;
    const retry = vi.fn(), builtIn = vi.fn();
    await mount(h(FailedNote, { failed: `Could not open ${URL_}: net::ERR_NAME_NOT_RESOLVED`, url: URL_, offerBuiltIn: false, onRetry: retry, onBuiltIn: builtIn }));
    const card = document.querySelector(".page-note.premended") as Element;
    expect(card.getAttribute("data-failure")).toBe("dns");
    const text = card.textContent ?? "";
    expect(text).toContain("docs.example can’t be found");
    expect(text).toContain("What happened");
    expect(text).toContain("What is safe");
    expect(text).toContain("Nothing was sent to docs.example");
    expect(text).toContain("One thing to do");
    expect(text).not.toContain("ERR_NAME_NOT_RESOLVED"); // behind Details until opened
    expect(btn("Open in Built-in")).toBeUndefined();
    expect(retry).not.toHaveBeenCalled(); // nothing runs by itself
    await act(async () => { btn("Try again")?.click(); });
    expect(retry).toHaveBeenCalledTimes(1);
    expect(builtIn).not.toHaveBeenCalled();
    await act(async () => { btn("Details")?.click(); });
    expect(card.textContent).toContain("net::ERR_NAME_NOT_RESOLVED");
  });

  it.each([
    `Could not open ${URL_}: net::ERR_NETWORK_CHANGED`,
    "ERR_NETWORK_IO_SUSPENDED",
  ])("explains a network interruption without claiming the computer is offline (%s)", async (failed) => {
    premendedOn.value = true;
    const retry = vi.fn(), builtIn = vi.fn();
    await mount(h(FailedNote, { failed, url: URL_, offerBuiltIn: true, onRetry: retry, onBuiltIn: builtIn }));
    const card = document.querySelector(".page-note.premended");
    expect(card?.getAttribute("data-failure")).toBe("interrupted");
    expect(card?.textContent).toContain("The page load was interrupted");
    expect(card?.textContent).not.toMatch(/This computer is offline|What is safe|Nothing was sent|ERR_NETWORK_/);
    expect(btn("Open in Built-in")).toBeUndefined();

    await act(async () => { btn("Details")?.click(); });
    expect(card?.textContent).toContain(failed);
    expect(retry).not.toHaveBeenCalled();
    await act(async () => { btn("Try again")?.click(); });
    expect(retry).toHaveBeenCalledTimes(1);
    expect(builtIn).not.toHaveBeenCalled();
  });

  it("an engine that could not open the page: Open in Built-in, then Try again, each only on its own press", async () => {
    premendedOn.value = true;
    const retry = vi.fn(), builtIn = vi.fn();
    await mount(h(FailedNote, { failed: "macOS stopped the engine as it started. You can try again, or open this tab in Built-in.", url: URL_, engineName: "Chromium", offerBuiltIn: true, onRetry: retry, onBuiltIn: builtIn }));
    expect(document.body.textContent).toContain("Chromium could not open this page");
    await act(async () => { btn("Open in Built-in")?.click(); });
    expect(builtIn).toHaveBeenCalledTimes(1);
    expect(retry).not.toHaveBeenCalled();
    await act(async () => { btn("Try again")?.click(); });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("a crash offers Reload, and a second crash says so", async () => {
    premendedOn.value = true;
    const retry = vi.fn();
    await mount(h(FailedNote, { failed: "crashed", url: "https://maps.example/", engineName: "Chromium", offerBuiltIn: true, crashedAgain: true, onRetry: retry, onBuiltIn: () => {} }));
    expect(document.body.textContent).toContain("This page crashed twice");
    expect(document.body.textContent).toContain("Mini and your other apps keep running.");
    await act(async () => { btn("Reload")?.click(); });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("with the lab off, keeps today's card", async () => {
    await mount(h(FailedNote, { failed: "Could not open https://x.test/: net::ERR_NAME_NOT_RESOLVED", url: "https://x.test/", offerBuiltIn: false, onRetry: () => {}, onBuiltIn: () => {} }));
    expect(document.querySelector(".premended")).toBeNull();
    expect(document.body.textContent).toContain("x.test can’t be found");
    expect(document.querySelector("details code")?.textContent).toContain("net::ERR_NAME_NOT_RESOLVED");
  });
});

it("updates an open connection failure card when the computer reconnects, without retrying by itself", async () => {
  premendedOn.value = true;
  const status = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const retry = vi.fn();
  try {
    await mount(h(FailedNote, { failed: "net::ERR_NAME_NOT_RESOLVED", url: URL_, offerBuiltIn: false, onRetry: retry, onBuiltIn: vi.fn() }));
    expect(document.querySelector(".page-note")?.getAttribute("data-failure")).toBe("offline");
    status.mockReturnValue(true);
    await act(() => { window.dispatchEvent(new Event("online")); });
    expect(document.querySelector(".page-note")?.getAttribute("data-failure")).toBe("dns");
    status.mockReturnValue(false);
    await act(() => { window.dispatchEvent(new Event("offline")); });
    expect(document.querySelector(".page-note")?.getAttribute("data-failure")).toBe("offline");
    expect(retry).not.toHaveBeenCalled();
  } finally { status.mockRestore(); }
});
