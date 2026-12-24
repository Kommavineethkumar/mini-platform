// @vitest-environment happy-dom
// What Tab and the arrow keys come to is all in view, and not behind a bar that floats over the list (focusInView.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import kit from "../package.json";
import { bringIntoView, keepFocusInView } from "./focusInView";

const $ = (id: string) => document.getElementById(id) as HTMLElement;
let moved: { top?: number; left?: number }[];
/** Boxes, by id: left, top, width, height. */
let boxes: Record<string, [number, number, number, number]>;
let hit: string | null;

beforeEach(() => {
  moved = []; hit = null;
  document.body.innerHTML = '<div id="page"><div id="list" style="overflow-y: auto"><button id="row">Row</button><span id="stick" style="position: sticky">2 chosen</span></div><div id="bar"><button id="undo">Undo</button></div></div>';
  boxes = { list: [0, 100, 300, 400], row: [0, 200, 300, 40], stick: [0, 460, 300, 40], bar: [50, 440, 200, 44], undo: [200, 445, 40, 30] };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) { const [x, y, w, h] = boxes[this.id] ?? [0, 0, 0, 0]; return new DOMRect(x, y, w, h); });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: Element) { return boxes[this.id]?.[3] ?? 0; });
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) { return this.id === "list" ? 2000 : boxes[this.id]?.[3] ?? 0; });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: Element) { return boxes[this.id]?.[2] ?? 0; });
  Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });
  $("list").scrollBy = ((o: { top?: number; left?: number }) => { moved.push(o); }) as never;
  document.elementFromPoint = () => (hit ? $(hit) : null);
});
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ""; });

const by = (top: number) => [{ top, behavior: "instant" }];

describe("a control the keyboard came to", () => {
  it("stays where it is when all of it can be seen", () => { bringIntoView($("row")); expect(moved).toEqual([]); });
  it("is brought in when the edge of the list cuts it", () => {
    boxes.row = [0, 80, 300, 40]; bringIntoView($("row"));
    boxes.row = [0, 480, 300, 40]; bringIntoView($("row"));
    expect(moved).toEqual([{ top: -24, behavior: "instant" }, { top: 24, behavior: "instant" }]);
  });
  it("brings along the name that stands right above a field", () => {
    $("list").innerHTML = '<label id="name" for="field">Name</label><input id="field">';
    boxes.name = [0, 85, 300, 20]; boxes.field = [0, 110, 300, 40]; bringIntoView($("field"));
    expect(moved).toEqual(by(-19));
  });
  it("comes out from behind a bar over the list", () => {
    boxes.row = [0, 445, 300, 30]; hit = "undo"; bringIntoView($("row"));
    expect(moved).toEqual(by(39));
  });
  it("comes out from behind what sticks to the foot of the list", () => {
    boxes.row = [0, 455, 300, 40]; hit = "stick"; bringIntoView($("row"));
    expect(moved).toEqual(by(39));
  });
  it("does not move for what goes along with it, or for a window over it all", () => {
    $("stick").style.position = "absolute";
    boxes.row = [0, 455, 300, 40]; hit = "stick"; bringIntoView($("row"));
    boxes.bar = [0, 0, 300, 600]; hit = "undo"; bringIntoView($("row"));
    expect(moved).toEqual([]);
  });
  it("stays when it is taller than the room there is, or outside what scrolls", () => {
    boxes.row = [0, 80, 300, 700]; bringIntoView($("row")); bringIntoView($("undo"));
    expect(moved).toEqual([]);
  });
});

describe("the page", () => {
  const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  it("does it for Tab and the arrow keys, and not for a press or what the app does by itself", async () => {
    const stop = keepFocusInView();
    boxes.row = [0, 480, 300, 40];
    $("row").focus(); await frame();
    expect(moved).toEqual([]);
    $("undo").focus();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
    $("row").focus(); await frame();
    expect(moved).toEqual(by(24));
    stop();
  });
  it("is in every app's own build", () => { expect(kit.sideEffects).toContain("src/focusInView.ts"); });
});
