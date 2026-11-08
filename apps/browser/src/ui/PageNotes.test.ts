// The card a person sees when a page did not open: the reason, "Try again", and (for an engine other than Built-in) "Open in Built-in".
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { FailedNote, StartingNote } from "./PageNotes";

let root: HTMLElement;
const mount = async (vnode: any) => {
  root = document.createElement("div"); document.body.appendChild(root);
  await act(() => { render(vnode, root); });
};
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });
const btn = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);

describe("a page whose engine could not start", () => {
  const why = "macOS stopped the engine as it started. Download the engine again; if it keeps happening, use Built-in.";

  it("shows the reason in the page area and offers Try again and Built-in for this tab", async () => {
    const retry = vi.fn(), builtIn = vi.fn();
    await mount(h(FailedNote, { failed: why, engineName: "Chromium", offerBuiltIn: true, onRetry: retry, onBuiltIn: builtIn }));
    const text = document.body.textContent ?? "";
    expect(text).toContain("Chromium could not open this page");
    expect(text).toContain("macOS stopped the engine as it started");
    expect(text).toContain("Settings › Browser engine");
    await act(async () => { btn("Try again")!.click(); });
    await act(async () => { btn("Open in Built-in")!.click(); });
    expect(retry).toHaveBeenCalledTimes(1);
    expect(builtIn).toHaveBeenCalledTimes(1);
  });

  it("does not offer Built-in for a page that failed in Built-in, and keeps the plain title for an ordinary failure", async () => {
    await mount(h(FailedNote, { failed: "Could not open https://x.test/: net::ERR_NAME_NOT_RESOLVED", offerBuiltIn: false, onRetry: () => {}, onBuiltIn: () => {} }));
    expect(document.body.textContent).toContain("This page didn't open");
    expect(btn("Try again")).toBeDefined();
    expect(btn("Open in Built-in")).toBeUndefined();
  });

  it("says that the first start is slow, instead of an empty page", async () => {
    await mount(h(StartingNote, { engineName: "Chromium" }));
    expect(document.body.textContent).toContain("Starting Chromium");
    expect(document.body.textContent).toContain("up to a minute");
  });
});
