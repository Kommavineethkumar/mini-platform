// @vitest-environment happy-dom
// With hundreds of tabs open, dragging one, lifting one with the keyboard or picking one draws again only the rows that show it: a row
// that read the whole signal was drawn again with every other row each time the drop line moved (rows.tsx, useRowMarks).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { SbEntry } from "../../state/sidebarModel";
import { keyOf } from "../../state/sidebarModel";
import { pickedRows } from "../../state/makeStack";
import { must } from "../../testSupport";
import { endDrag, sbDrag, sbDragAll, sbDrop, sbKeyLift } from "./dnd";
import { EntryRow } from "./rows";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

let drawn: string[] = [];
/** A tab that notes each time its row is drawn: a row reads its icon once a drawing. */
const tab = (id: string): SbEntry => {
  const e = { appId: "browser", id, kind: "tab", title: id, lastActiveAt: 1 } as SbEntry;
  Object.defineProperty(e, "redacted", { enumerable: true, get: () => { if (drawn[drawn.length - 1] !== id) drawn.push(id); return undefined; } });
  return e;
};
const tabs = ["a", "b", "c", "d", "e"].map(tab);
const [a, b, c, d] = tabs as [SbEntry, SbEntry, SbEntry, SbEntry];

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h("div", null, tabs.map((e) => h(EntryRow, { key: keyOf(e), node: { entry: e, children: [] }, onMenu: () => {} }))), root));
});
afterEach(() => { act(() => { endDrag(); sbKeyLift.value = null; pickedRows.value = new Set(); }); act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); });

const during = (f: () => void) => { drawn = []; act(f); return [...new Set(drawn)].sort(); };
const row = (id: string) => must(root.querySelector(`[data-entry$="${id}"]`), id);

it("a drag draws the dragged row, then only the rows the drop line leaves and reaches", () => {
  expect(during(() => { sbDrag.value = a; sbDragAll.value = [a]; })).toEqual(["a"]);
  expect(row("a").classList.contains("lifting")).toBe(true);
  expect(during(() => { sbDrop.value = { key: keyOf(b), pos: "after" }; })).toEqual(["b"]);
  expect(row("b").getAttribute("data-drop")).toBe("after");
  expect(during(() => { sbDrop.value = { key: keyOf(c), pos: "before" }; })).toEqual(["b", "c"]);
  expect(row("b").hasAttribute("data-drop")).toBe(false);
  expect(row("c").getAttribute("data-drop")).toBe("before");
  expect(during(endDrag)).toEqual(["a", "c"]);
  expect(row("a").classList.contains("lifting")).toBe(false);
});

it("a row lifted with the keyboard draws itself and the row its line stands by", () => {
  const list = tabs.map(keyOf);
  const lift = { key: keyOf(a), list, from: 0, at: 0 } as never as NonNullable<typeof sbKeyLift.value>;
  expect(during(() => { sbKeyLift.value = lift; })).toEqual(["a"]);
  expect(row("a").classList.contains("kb-lifted")).toBe(true);
  expect(during(() => { sbKeyLift.value = { ...lift, at: 3 }; })).toEqual(["d"]);
  expect(row("d").getAttribute("data-drop")).toBe("after");
});

it("picking a tab draws that row alone", () => {
  expect(during(() => { pickedRows.value = new Set([keyOf(d)]); })).toEqual(["d"]);
  expect(row("d").classList.contains("picked")).toBe(true);
});
