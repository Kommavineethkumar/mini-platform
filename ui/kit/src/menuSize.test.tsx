// @vitest-environment happy-dom
// A menu that takes another size after a press: an empty copy draws its ground from the old size to the new, and goes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyMotion, markActed, MenuItem, Popover } from "./index";

interface Played { el: HTMLElement; frames: Keyframe[]; onfinish: (() => void) | null; oncancel: (() => void) | null; cancel: () => void }
let played: Played[] = [];
let resized: (() => void)[] = [];
let root: HTMLElement;
const proto = HTMLElement.prototype as unknown as { animate?: unknown };
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const ground = () => document.querySelector<HTMLElement>("[data-menu-ground]");
const show = (rows: string[] | null, y = 20) => act(() => render(rows && <Popover x={10} y={y} onClose={() => {}}>{rows.map((r) => <MenuItem key={r}>{r}</MenuItem>)}</Popover>, root));
const resize = () => act(() => { for (const f of resized) f(); });

beforeEach(() => {
  played = []; resized = [];
  proto.animate = function (this: HTMLElement, frames: Keyframe[]) {
    const a: Played = { el: this, frames, onfinish: null, oncancel: null, cancel: () => a.oncancel?.() };
    played.push(a);
    return a;
  };
  vi.stubGlobal("ResizeObserver", class { constructor(private f: () => void) {} observe(el: Element) { if (el.classList.contains("mini-menu")) resized.push(this.f); } disconnect() {} });
  // A row is 30 px tall.
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) { return this.querySelectorAll('[role="menuitem"]').length * 30; });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(200);
  root = document.body.appendChild(document.createElement("div"));
  applyMotion("full");
  const box = root.appendChild(document.createElement("input"));
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
  box.remove();
});
afterEach(() => { act(() => render(null, root)); root.remove(); delete proto.animate; applyMotion("system"); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("grows from the size it had, under rows that stay as they are, and takes its ground back", () => {
  show(["a", "b"]); resize();
  expect(played).toEqual([]);
  markActed(); show(["a", "b", "c", "d"]); resize();
  expect(played.map((p) => [p.el === ground(), p.frames])).toEqual([[true, [{ transform: "translateY(0px) scaleY(0.5)" }, { transform: "none" }]]]);
  expect(ground()?.style.height).toBe("120px");
  expect([ground()?.childElementCount, ground()?.getAttribute("role"), ground()?.getAttribute("aria-hidden")]).toEqual([0, null, "true"]);
  expect(menu()?.hasAttribute("data-ground-lent")).toBe(true);
  played[0]?.onfinish?.();
  expect([ground(), menu()?.hasAttribute("data-ground-lent")]).toEqual([null, false]);
});

it("low in the window it goes up as it grows, and its rows go up with their ground", () => {
  const low = window.innerHeight - 10;
  show(["a", "b"], low); resize();
  markActed(); show(["a", "b", "c", "d"], low); resize();
  const rows = played.filter((p) => p.el !== ground());
  expect(played.find((p) => p.el === ground())?.frames[0]).toEqual({ transform: "translateY(60px) scaleY(0.5)" });
  expect(new Set(rows.map((p) => p.el.parentElement))).toEqual(new Set([menu()]));
  expect(rows.map((p) => p.frames[0])).toEqual(rows.map(() => ({ transform: "translate(0px, 60px)" })));
  expect(rows).toHaveLength(menu()?.childElementCount ?? -1);
});

it("only resizes when nobody pressed, and with less motion", () => {
  show(["a"]); show(["a", "b"]); resize();
  applyMotion("reduced"); markActed(); show(["a"]); resize();
  expect(played).toEqual([]);
  expect(ground()).toBeNull();
});

it("closed on its way, it leaves nothing", () => {
  show(["a"]); markActed(); show(["a", "b"]); resize();
  expect(ground()).not.toBeNull();
  show(null);
  expect(ground()).toBeNull();
});
