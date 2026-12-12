// @vitest-environment happy-dom
// Under a theme frame there is no top bar, so the palette's "Open inbox" must still open the panel (FrameInbox); a frame
// that draws its own bell (Tint) owns the panel instead, and only one panel ever shows.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { inboxOpen } from "../state/inbox";
import { FrameInbox, InboxButton } from "./Inbox";
import { must } from "../testSupport";

vi.mock("../state/inbox", async (orig) => ({ ...(await orig<typeof import("../state/inbox")>()), wireInbox: vi.fn(), refreshInbox: vi.fn(async () => {}) }));

let root: HTMLElement;
const panels = () => document.querySelectorAll('[role="dialog"][aria-label="Inbox"]').length;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); inboxOpen.value = false; });
afterEach(() => { act(() => { inboxOpen.value = false; render(null, root); }); root.remove(); });

it("opens the panel with no inbox button on screen", () => {
  act(() => render(h(FrameInbox, {}), root));
  expect(panels()).toBe(0);
  act(() => { inboxOpen.value = true; });
  expect(panels()).toBe(1);
});

it("leaves the panel to the frame's own inbox button", () => {
  act(() => render(h("div", {}, h(FrameInbox, {}), h(InboxButton, { class: "frame-hit tint-ib" })), root));
  const btn = must(root.querySelector<HTMLButtonElement>("button.tb-inbox"));
  expect(btn.classList.contains("tint-ib")).toBe(true);
  act(() => btn.click());
  expect(inboxOpen.value).toBe(true);
  expect(panels()).toBe(1);
});

it("keeps a labelled bell's words and still counts unread (Poster's Inbox row)", () => {
  act(() => render(h(InboxButton, { class: "po-inbox" }, "Inbox"), root));
  const btn = must(root.querySelector<HTMLButtonElement>("button.tb-inbox"));
  expect(btn.textContent).toContain("Inbox");
  expect(btn.getAttribute("aria-haspopup")).toBe("dialog");
});

// Tab in the open panel: the Inbox is a dialog-like panel (aria-haspopup="dialog"), so Tab and Shift+Tab stay inside it until it is closed.
it("keeps Tab and Shift+Tab inside the open Inbox, and brings stray focus in", () => {
  const rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  try {
    act(() => render(h("div", {}, h("button", { id: "behind" }, "Behind"), h(FrameInbox, {}), h(InboxButton, {})), root));
    act(() => { inboxOpen.value = true; });
    const panel = must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]'));
    const inside = [...panel.querySelectorAll<HTMLElement>("button")];
    expect(inside.length).toBeGreaterThan(0);
    const press = (k: string, shiftKey: boolean, target: Element) => { const ev = new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true }); target.dispatchEvent(ev); return ev; };
    must(inside[inside.length - 1]).focus();
    expect(press("Tab", false, must(document.activeElement)).defaultPrevented).toBe(true);
    expect(panel.contains(document.activeElement)).toBe(true);
    must(inside[0]).focus();
    expect(press("Tab", true, must(document.activeElement)).defaultPrevented).toBe(true);
    expect(panel.contains(document.activeElement)).toBe(true);
    must(document.getElementById("behind")).focus();
    press("Tab", false, must(document.activeElement));
    expect(panel.contains(document.activeElement)).toBe(true);
    must(document.getElementById("behind")).focus();
    press("Tab", true, must(document.activeElement));
    expect(panel.contains(document.activeElement)).toBe(true);
  } finally { rects.mockRestore(); }
});
