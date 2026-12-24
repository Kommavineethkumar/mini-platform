// @vitest-environment happy-dom
// "Add to project…" from an app: what the app says to Mini's window, and only while Mini said it may.
import { CARRY_MARK, PICK_LAB } from "@mini/types/projectPick";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addToProject, carryToProject, endCarry, setCanAddToProject, watchProjectPick } from "../src/projectPick";

const said = vi.fn();
const real = Object.getOwnPropertyDescriptor(window, "parent");
beforeEach(() => { said.mockClear(); Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: said } }); });
afterEach(() => { setCanAddToProject(false); endCarry(); document.body.innerHTML = ""; if (real) Object.defineProperty(window, "parent", real); });
const A = { id: "open:a.md", title: "a.md" }, LONG = { id: `open:${"x".repeat(200)}`, title: "Long one" };

it("asks only while Mini offers it, and stops when it is taken back", () => {
  let say: (c: { name: string; args?: unknown }) => void = () => {};
  watchProjectPick({ on: (_: "command", fn: typeof say) => { say = fn; return () => {}; } });
  expect(addToProject([A])).toBeNull();
  say({ name: "labs.projects", args: { on: true } });
  addToProject([A]);
  expect(said).not.toHaveBeenCalled();
  say({ name: PICK_LAB, args: { on: true } });
  expect(addToProject([A])).toBeNull();
  expect(said).toHaveBeenCalledExactlyOnceWith({ mini: 1, type: "project.pick", items: [A] }, "*");
  say({ name: PICK_LAB, args: { on: false } });
  addToProject([A]);
  expect(said).toHaveBeenCalledTimes(1);
});

it("says where the menu it was pressed in is, so the picker takes its place", () => {
  setCanAddToProject(true);
  const menu = document.body.appendChild(document.createElement("div"));
  menu.setAttribute("role", "menu");
  menu.getBoundingClientRect = () => ({ left: 40.4, top: 90, width: 220 }) as DOMRect;
  addToProject([A]);
  expect(said.mock.calls[0]?.[0]).toMatchObject({ at: { x: 40, y: 90 } });
});

it("leaves out what can't be named, in plain words", () => {
  setCanAddToProject(true);
  expect(addToProject([LONG])).toBe("Long one can't go in a project, because its path is too long.");
  expect(said).not.toHaveBeenCalled();
  expect(addToProject([A, LONG])).toBe("1 of 2 is left out, because its path is too long.");
  expect(said.mock.calls[0]?.[0]).toMatchObject({ items: [A] });
  expect(addToProject(Array.from({ length: 51 }, (_, i) => ({ id: `${i}`, title: "x" })))).toMatch(/^Only 50 can be added at a time/);
  expect(said).toHaveBeenCalledTimes(1);
});

it("names a page by its address, and never one with a sign-in in it", () => {
  setCanAddToProject(true);
  expect(addToProject([{ url: "https://a.test/x", title: "X" }])).toBeNull();
  expect(said).toHaveBeenCalledExactlyOnceWith({ mini: 1, type: "project.pick", items: [{ url: "https://a.test/x", title: "X" }] }, "*");
  said.mockClear();
  for (const url of ["https://a.test/?token=1", "file:///a", "mini://history"]) addToProject([{ url, title: "X" }]);
  expect(said).not.toHaveBeenCalled();
});

it("puts only a mark on a drag, and says when it is over", () => {
  const setData = vi.fn(), data = { setData } as unknown as DataTransfer;
  carryToProject(data, [A]);
  endCarry();
  expect(setData).not.toHaveBeenCalled();
  setCanAddToProject(true);
  carryToProject(data, [A]);
  expect(setData.mock.calls).toEqual([[CARRY_MARK, "1"]]);
  endCarry();
  endCarry();
  expect(said.mock.calls.map((c) => c[0])).toEqual([{ mini: 1, type: "project.carry", items: [A] }, { mini: 1, type: "project.carry", items: [] }]);
});
