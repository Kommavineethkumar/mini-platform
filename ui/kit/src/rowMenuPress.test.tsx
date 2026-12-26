// @vitest-environment happy-dom
// A right-click on a row opens the menu of its own "More" button, where the pointer is; what already answers one keeps it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { useState } from "preact/hooks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IconButton, MenuItem, Popover } from "./components";
import { ListRow } from "./parts/listRow";
import { rowMenuButton, takeMenuSpot } from "./rowMenuPress";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.remove(); takeMenuSpot(); getSelection()?.removeAllRanges(); });

function More({ name }: { name: string }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return <>
    <IconButton icon="more" label={`More for ${name}`} haspopup="menu" expanded={!!at} onClick={() => setAt({ x: 700, y: 500 })} />
    {at && <Popover x={at.x} y={at.y} up label={`More for ${name}`} onClose={() => setAt(null)}><MenuItem onClick={() => setAt(null)}>Rename</MenuItem></Popover>}
  </>;
}
const draw = (ui: preact.ComponentChildren) => act(() => { render(<>{ui}</>, root); });
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const el = (sel: string) => { const n = root.querySelector<HTMLElement>(sel); if (!n) throw new Error(sel); return n; };
const right = (at: Element, x = 120, y = 90) => { const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y }); act(() => { at.dispatchEvent(e); }); return e; };

it("opens the menu of a ListRow at the pointer, and the next one from its button at the button", () => {
  draw(<ul><li><ListRow title="Kitchen" onClick={() => {}} actions={<More name="Kitchen" />} /></li><li><ListRow title="Garden" onClick={() => {}} actions={<More name="Garden" />} /></li></ul>);
  const e = right(el(".mini-lr-title"));
  expect(e.defaultPrevented).toBe(true);
  expect(menu()?.getAttribute("aria-label")).toBe("More for Kitchen");
  expect([menu()?.style.left, menu()?.style.top]).toEqual(["120px", "90px"]);
  act(() => { document.querySelector<HTMLElement>('[role="menuitem"]')?.click(); });
  act(() => { el('[aria-label="More for Garden"]').click(); });
  expect(menu()?.style.left).not.toBe("120px");
});

it("opens at the button when there is no pointer", () => {
  draw(<ul><li><button type="button" id="a">Kitchen</button><More name="Kitchen" /></li></ul>);
  right(el("#a"), 0, 0);
  expect(menu()).not.toBeNull();
  expect(menu()?.style.left).not.toBe("0px");
});

it("takes the row's own button, not that of a row in it or around it, and only one that says More", () => {
  draw(<ul><li id="outer"><b id="head">Trips</b><More name="Trips" /><ul><li id="in"><i>Goa</i><More name="Goa" /></li><li id="none"><i>Pune</i></li></ul></li>
    <li id="choice"><i>Bins</i><button type="button" aria-haspopup="menu" aria-label="Not now">Not now</button></li></ul>);
  const at = (s: string) => rowMenuButton(el(s))?.getAttribute("aria-label");
  expect([at("#head"), at("#in i"), at("#none i"), at("#choice i")]).toEqual(["More for Trips", "More for Goa", undefined, undefined]);
  expect(right(el("#none i")).defaultPrevented).toBe(false);
  draw(<div><p id="page">A page<More name="this page" /></p><article data-row-menu=""><i id="card">A card</i><More name="card" /></article></div>);
  expect([at("#page"), at("#card")]).toEqual([undefined, "More for card"]);
});

it("leaves a right-click that something else took, also when the window prevents them all", () => {
  const own = vi.fn((e: MouseEvent) => e.preventDefault());
  draw(<ul><li onContextMenu={own}><i id="own">Kitchen</i><More name="Kitchen" /></li><li><i id="free">Garden</i><More name="Garden" /></li></ul>);
  right(el("#own"));
  expect(own).toHaveBeenCalledOnce();
  expect(menu()).toBeNull();
  const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 });
  e.preventDefault(); // as the desktop does, before the page
  act(() => { el("#free").dispatchEvent(e); });
  expect(menu()?.getAttribute("aria-label")).toBe("More for Garden");
});

it("leaves a field, a link in the words and selected words to the system's menu", () => {
  draw(<ul><li><input id="field" /><a id="link" href="https://example.com/">site</a><span id="words">Kitchen lights</span><More name="Kitchen" /></li></ul>);
  right(el("#field")); right(el("#link"));
  expect(menu()).toBeNull();
  getSelection()?.selectAllChildren(el("#words"));
  right(el("#words"));
  expect(menu()).toBeNull();
});

it("asks for the menu of what has the focus with Shift and F10, and lets the system's own right-click for it go by", () => {
  const own = vi.fn((e: MouseEvent) => e.preventDefault());
  draw(<ul><li><button type="button" id="kitchen">Kitchen</button><More name="Kitchen" /></li><li><button type="button" id="next">Garden</button><More name="Garden" /></li>
    <li><button type="button" id="own" onContextMenu={own}>Own</button></li><li><input id="field" /><More name="Field" /></li><li><button type="button" id="none">None</button></li></ul>);
  const press = (sel: string) => { const e = new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true }); act(() => { el(sel).dispatchEvent(e); }); return e.defaultPrevented; };
  const system = (sel: string) => { const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 9, clientY: 9 }); Object.defineProperty(e, "isTrusted", { value: true }); act(() => { el(sel).dispatchEvent(e); }); return e.defaultPrevented; };
  expect([press("#field"), press("#own"), own.mock.calls.length, menu()]).toEqual([false, true, 1, null]);
  expect(press("#none")).toBe(false);
  expect(system("#next")).toBe(false); // nobody's: the next row does not answer for it
  expect(menu()).toBeNull();
  expect(press("#kitchen")).toBe(true);
  expect(system("#next")).toBe(true);
  expect([...document.querySelectorAll('[role="menu"]')].map((m) => m.getAttribute("aria-label"))).toEqual(["More for Kitchen"]);
  act(() => { document.querySelector<HTMLElement>('[role="menuitem"]')?.click(); });
  expect(system("#next")).toBe(true); // a right-click of the pointer later
  expect(menu()?.getAttribute("aria-label")).toBe("More for Garden");
});
