// @vitest-environment happy-dom
// One rule for Tab in every shell pop-up, by its role (the kit's Popover, which the account, workspace, layout, controls and inbox panels all use):
//   a dialog-like panel (`modal`, the Inbox) keeps Tab and Shift+Tab inside until it is closed;
//   a plain menu closes on Tab or Shift+Tab, focus returns to its opener and carries on from there (never to a control hidden behind the menu, never to nothing).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { MenuItem, Popover, closeAllPopups } from "@mini/kit";
import { must } from "../testSupport";

let root: HTMLElement;
let tick = 0;
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(1_700_000_000_000 + ++tick * 5000); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { vi.useRealTimers(); act(() => { closeAllPopups(); render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.remove(); });

const press = (shiftKey: boolean, target: Element) => { const ev = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true }); target.dispatchEvent(ev); return ev; };
let isOpen = false;
function Page({ modal }: { modal: boolean }) {
  const [o, setO] = useState(false);
  isOpen = o;
  return h("div", {}, h("button", { id: "before" }, "Before"), h("button", { id: "opener", onClick: () => setO(true) }, "Open"), h("button", { id: "after" }, "After"),
    o && h(Popover, { x: 10, y: 10, modal, label: "Panel", onClose: () => setO(false) }, h(MenuItem, {}, "One"), h(MenuItem, {}, "Two")));
}
const opened = (modal: boolean) => {
  act(() => { render(h(Page, { modal }), root); });
  must(document.getElementById("opener")).focus();
  act(() => { must(document.getElementById("opener")).click(); });
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(items.length).toBe(2);
  return items;
};

it.each([[false, "after"], [true, "before"]])("a plain menu closes on Tab (Shift+Tab: %s) and focus carries on from its opener", async (shift, expected) => {
  const rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  try {
    const items = opened(false);
    must(items[0]).focus();
    expect(press(shift, must(items[0])).defaultPrevented).toBe(true);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(isOpen).toBe(false);
    expect(document.activeElement?.id).toBe(expected);
  } finally { rects.mockRestore(); }
});

it("a modal panel keeps Tab and Shift+Tab inside, wrapping at both ends", () => {
  const rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  try {
    const items = opened(true);
    must(items[1]).focus();
    press(false, must(items[1]));
    expect(document.activeElement).toBe(items[0]);
    press(true, must(items[0]));
    expect(document.activeElement).toBe(items[1]);
    expect(isOpen).toBe(true);
    must(document.getElementById("after")).focus();
    press(true, must(document.activeElement));
    expect(document.activeElement).toBe(items[1]);
  } finally { rects.mockRestore(); }
});
