// @vitest-environment happy-dom
// A theme frame's account control opens the account menu on the side that has room: a control in the window's top half (Tint's workspace
// row, 54px from the top) opens it downward, so it neither lands on macOS's window buttons (top-left 80x40) nor covers its own opener;
// a control in the bottom half (the sidebar's, the lamp rail's) keeps the menu rising from it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { closeAllPopups } from "@mini/kit";
import { AccountMenuButton } from "./actions";
import { must } from "../../testSupport";

let root: HTMLElement;
let tick = 0;
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(1_700_000_000_000 + ++tick * 5000); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { vi.useRealTimers(); act(() => { closeAllPopups(); render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.remove(); });

const menuStyle = (top: number, height: number) => {
  act(() => { render(h(AccountMenuButton, { class: "x", label: "Account", children: "You" }), root); });
  const btn = must(root.querySelector("button"));
  btn.getBoundingClientRect = () => ({ left: 20, top, right: 120, bottom: top + height, width: 100, height, x: 20, y: top, toJSON: () => ({}) }) as DOMRect;
  act(() => { btn.click(); });
  const menu = must(document.querySelector<HTMLElement>('[role="menu"]'));
  expect(menu).not.toBeNull();
  return menu;
};

it("a control near the window's top opens the menu below it", () => {
  const menu = menuStyle(48, 24);
  // below the control (its bottom is 72), not rising from 42 into the 40px-high window-button strip
  expect(menu.style.bottom).toBe("");
  expect(parseFloat(menu.style.top)).toBeGreaterThanOrEqual(72);
});

it("a control in the window's bottom half keeps the menu rising from it", () => {
  const menu = menuStyle(860, 24);
  expect(menu.style.top === "" || parseFloat(menu.style.top) < 860).toBe(true);
});
