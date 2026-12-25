// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const at = vi.hoisted(() => ({ system: "mac" }));
vi.mock("./platform", () => ({ platformKind: () => at.system }));
import { watchDropTaken } from "./dropTaken";

/** happy-dom's own has neither the pointer's place nor the held thing. */
class Drag extends MouseEvent {
  readonly dataTransfer: DataTransfer | null;
  constructor(type: string, init: DragEventInit = {}) { super(type, init); this.dataTransfer = init.dataTransfer ?? null; }
}

let stop = () => {};
let place: HTMLElement;
/** A held thing comes over `el`: whether the page took it, as the web view reads it. */
const comesOver = (el: EventTarget, init: DragEventInit = {}) => {
  const e = new DragEvent("dragenter", { bubbles: true, cancelable: true, composed: true, ...init });
  el.dispatchEvent(e);
  return e.defaultPrevented;
};

beforeEach(() => { vi.stubGlobal("DragEvent", Drag); at.system = "linux"; place = document.createElement("div"); document.body.append(place); });
afterEach(() => { vi.unstubAllGlobals(); stop(); stop = () => {}; document.body.replaceChildren(); });

it("takes a held thing from the moment it comes over a place that takes it", () => {
  stop = watchDropTaken();
  const row = document.createElement("span");
  place.append(row);
  const seen: [number, number, boolean][] = [];
  place.addEventListener("dragover", (e) => { e.preventDefault(); seen.push([e.clientX, e.clientY, e.altKey]); });
  expect(comesOver(row, { clientX: 12, clientY: 34, altKey: true })).toBe(true);
  expect(seen).toEqual([[12, 34, true]]);
});

it("hands on the thing that is held, and what the place says it will do with it", () => {
  stop = watchDropTaken();
  const held = new DataTransfer();
  place.addEventListener("dragover", (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "move"; });
  comesOver(place, { dataTransfer: held });
  expect(held.dropEffect).toBe("move");
});

it("takes nothing where the page takes nothing", () => {
  stop = watchDropTaken();
  expect(comesOver(place)).toBe(false);
  place.addEventListener("dragover", () => {});
  expect(comesOver(place)).toBe(false);
});

it("leaves a page that answers by itself alone", () => {
  stop = watchDropTaken();
  const over = vi.fn();
  place.addEventListener("dragenter", (e) => e.preventDefault());
  place.addEventListener("dragover", over);
  expect(comesOver(place)).toBe(true);
  expect(over).not.toHaveBeenCalled();
});

it("does nothing on a Mac or on Windows, and nothing once stopped", () => {
  place.addEventListener("dragover", (e) => e.preventDefault());
  for (const system of ["mac", "windows"]) { at.system = system; stop = watchDropTaken(); expect(comesOver(place)).toBe(false); }
  at.system = "linux";
  watchDropTaken()();
  expect(comesOver(place)).toBe(false);
});

it("starts with the kit, also in a built app", () => {
  const file = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
  expect(file("./index.ts")).toContain('import "./dropTaken"');
  expect((JSON.parse(file("../package.json")) as { sideEffects: string[] }).sideEffects).toContain("src/dropTaken.ts");
});
