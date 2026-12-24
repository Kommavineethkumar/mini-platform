// @vitest-environment happy-dom
// A named group of menu rows (menuGroup.tsx): it opens in place, one at a time, from the pointer and the keyboard, and the menu
// remembers the last one.
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import { MenuItem, MenuSep, Popover } from "./components";
import { MenuGroup, useMenuGroups } from "./menuGroup";

let root: HTMLElement, menu = 0;
beforeEach(() => { localStorage.clear(); menu++; root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.querySelectorAll("#mini-overlay-root").forEach((n) => { n.remove(); }); });

function Menu({ flat }: { flat?: boolean }) {
  const groups = useMenuGroups(`test${menu}`);
  return (
    <Popover x={0} y={0} label="Tools" onClose={() => {}}>
      <MenuItem>First</MenuItem>
      <MenuGroup id="a" label="Save" icon="folder" groups={groups} flat={flat}><MenuItem>Note</MenuItem><MenuItem>Picture</MenuItem></MenuGroup>
      <MenuGroup id="b" label="Share" icon="users" groups={groups}><MenuItem>Link</MenuItem></MenuGroup>
    </Popover>
  );
}
const draw = (flat?: boolean) => act(() => render(<Menu flat={flat} />, root));
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const names = () => rows().map((r) => r.textContent);
const row = (name: string) => { const r = rows().find((x) => x.textContent === name); if (!r) throw new Error(`no row ${name}`); return r; };
const key = (el: Element, k: string, more: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }); act(() => { el.dispatchEvent(e); }); return e; };

it("shows names until one is pressed, and one group's rows at a time", () => {
  draw();
  expect(names()).toEqual(["First", "Save", "Share"]);
  expect(row("Save").getAttribute("aria-expanded")).toBe("false");
  act(() => row("Save").click());
  expect(names()).toEqual(["First", "Save", "Note", "Picture", "Share"]);
  expect(row("Save").getAttribute("aria-expanded")).toBe("true");
  expect(document.querySelector('[role="group"][aria-label="Save"]')?.id).toBe(row("Save").getAttribute("aria-controls"));
  act(() => row("Share").click());
  expect(names()).toEqual(["First", "Save", "Share", "Link"]);
  act(() => row("Share").click());
  expect(names()).toEqual(["First", "Save", "Share"]);
});

it("opens the last one again next time, and nothing after it was closed", () => {
  draw();
  act(() => row("Share").click());
  act(() => render(null, root));
  draw();
  expect(names()).toContain("Link");
  act(() => row("Share").click());
  act(() => render(null, root));
  draw();
  expect(names()).toEqual(["First", "Save", "Share"]);
});

it("Right opens a group and steps in, Left goes back to its name and closes it, and Up and Down walk every row in sight", () => {
  draw();
  row("Save").focus();
  expect(key(row("Save"), "ArrowRight").defaultPrevented).toBe(true);
  expect(names()).toContain("Note");
  expect(document.activeElement).toBe(row("Save"));
  key(row("Save"), "ArrowRight");
  expect(document.activeElement).toBe(row("Note"));
  key(row("Note"), "ArrowDown");
  expect(document.activeElement).toBe(row("Picture"));
  key(row("Picture"), "ArrowDown");
  expect(document.activeElement).toBe(row("Share"));
  row("Picture").focus();
  key(row("Picture"), "ArrowLeft");
  expect(document.activeElement).toBe(row("Save"));
  expect(names()).not.toContain("Note");
});

it("takes a held Enter as one press, and draws a group of one as its row", () => {
  draw();
  row("Save").focus();
  expect(key(row("Save"), "Enter", { repeat: true }).defaultPrevented).toBe(true);
  expect(key(row("Save"), "Enter").defaultPrevented).toBe(false);
  draw(true);
  expect(names()).toEqual(["First", "Note", "Picture", "Share"]);
});

it("draws no line beside which the menu has no row", () => {
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = readFileSync("src/tokens.css", "utf8");
  try {
    act(() => render(<Popover x={0} y={0} label="Tools" onClose={() => {}}>
      <MenuSep /><MenuItem>First</MenuItem><MenuSep />{false}<MenuSep /><MenuItem>Second</MenuItem><MenuSep />
    </Popover>, root));
    expect([...document.querySelectorAll('[role="separator"]')].map((l) => getComputedStyle(l).display !== "none")).toEqual([false, true, false, false]);
  } finally { style.remove(); }
});
