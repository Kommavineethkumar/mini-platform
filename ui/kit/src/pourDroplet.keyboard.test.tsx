// @vitest-environment happy-dom
// The keyboard after the Add sheet closes and after a droplet's set of drops changes: never on nothing.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Droplet, PourMenu, type DropItem } from "./index";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });

const pill = () => must(root.querySelector<HTMLButtonElement>(".pour-pill"));
async function openSheet(run: () => null) {
  act(() => { render(<PourMenu label="Add to the board" tiles={[{ id: "note", label: "Note", icon: "plus", run }]} />, root); });
  act(() => { pill().focus(); pill().click(); });
  await settle();
  expect(document.activeElement?.getAttribute("role")).toBe("menuitem");
}

it("Alt+A from inside the sheet closes it and goes back to the pill", async () => {
  await openSheet(() => null);
  act(() => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", altKey: true, bubbles: true, cancelable: true })); });
  await settle();
  expect(root.querySelector(".pour-sheet")).toBeNull();
  expect(document.activeElement).toBe(pill());
});

it("a choice the app does not follow with focus leaves the keyboard on the pill", async () => {
  const run = vi.fn(() => null);
  await openSheet(run);
  act(() => { (document.activeElement as HTMLElement).click(); });
  await settle();
  expect(run).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(pill());
});

it("a drop that leaves with its set hands the keyboard to the drop in its place", async () => {
  const set = (id: string): DropItem[] => [{ id: "copy", label: "Copy", icon: "copy" }, { id, label: id, icon: "plus" }];
  const draw = (id: string) => act(() => { render(<Droplet label="Selection" at={{ x: 10, y: 10 }} items={set(id)} />, root); });
  draw("Group");
  await settle();
  act(() => must(root.querySelector<HTMLElement>('[aria-label="Group"]')).focus());
  draw("Ungroup");
  await settle();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Ungroup");
  act(() => (document.activeElement as HTMLElement).blur());
  await settle();
  draw("Group");
  await settle();
  expect(document.activeElement).toBe(document.body);
});
