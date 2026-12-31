// @vitest-environment happy-dom
// More… with many rows behind it: they wait in named groups that open in place, each row still there with its shortcut.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { MoreMenu, under, type MoreRow } from "../src/MoreMenu";
import { menuItem, press } from "./menus";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => act(() => render(null, root)));
const row = (label: string, more: Partial<MoreRow> = {}): MoreRow => ({ key: label, label, onSelect: () => {}, ...more });
const many = (word: string, n: number) => Array.from({ length: n }, (_, i) => row(`${word} ${i + 1}`));
const names = () => [...document.querySelectorAll('[role="menuitem"]')].map((el) => (el.querySelector(".t")?.firstChild?.textContent ?? "").trim());
const show = async (extra: MoreRow[]) => {
  await act(() => render(<MoreMenu label="More" menuLabel="Folder actions" groups={[[row("New folder")]]} extra={extra} icons={{ "Tidy up": "layers" }} />, root));
  await press(root.querySelector<HTMLElement>('[aria-label="More"]'));
  await press(menuItem("More…"));
};

it("keeps ten rows as they are", async () => {
  await show([...under("Tidy up", many("Tidy", 6)), ...under("Make or keep", many("Make", 4))]);
  expect(names()).toEqual(["New folder", ...many("Tidy", 6).map((r) => r.label), ...many("Make", 4).map((r) => r.label)]);
});

it("puts more than that in their groups, with the ones of no group and a group of one as rows", async () => {
  const run = vi.fn();
  await show([row("Two folders"), ...under("Tidy up", many("Tidy", 6)), ...under("Alone", [row("Only one")]), ...under("Make or keep", [...many("Make", 6), row("Find it", { shortcut: "Ctrl+F", onSelect: run })]), row("Keyboard shortcuts")]);
  expect(names()).toEqual(["New folder", "Two folders", "Tidy up", "Only one", "Make or keep", "Keyboard shortcuts"]);
  await press(menuItem("Tidy up"));
  expect(names()).toContain("Tidy 6");
  await press(menuItem("Make or keep"));
  expect(names()).not.toContain("Tidy 6");
  expect(menuItem("Find it")?.textContent).toContain("Ctrl+F");
  await press(menuItem("Find it"));
  expect(run).toHaveBeenCalledOnce();
  expect(document.querySelector('[role="menu"]')).toBeNull();
});
