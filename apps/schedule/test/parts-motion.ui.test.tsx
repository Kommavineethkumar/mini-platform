// @vitest-environment happy-dom
// What a press shows in a form comes in, only what is new does, and nothing moves for a change that comes by itself.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { applyMotion, markActed } from "@mini/kit";
import { newParts, useParts } from "../src/partsMotion";

const proto = HTMLElement.prototype as unknown as { animate?: unknown };
let root: HTMLElement;
let moved: string[] = [];

beforeEach(() => {
  moved = [];
  proto.animate = function (this: HTMLElement) { moved.push(this.id); return { cancel() {}, finish() {} }; };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const y = [...document.querySelectorAll("[data-line]")].indexOf(this) * 20;
    return { left: 0, top: y, right: 100, bottom: y + 20, width: 100, height: 20, x: 0, y, toJSON: () => ({}) } as DOMRect;
  });
  root = document.body.appendChild(document.createElement("div"));
  applyMotion("full");
  // Typing is no press.
  const box = root.appendChild(document.createElement("input"));
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
  box.remove();
});
afterEach(() => { act(() => render(null, root)); root.remove(); delete proto.animate; vi.restoreAllMocks(); });

function Form({ note, field, ready }: { note?: boolean; field?: boolean; ready?: boolean }) {
  const ref = useRef<HTMLFormElement>(null);
  useParts(ref, { note: !!note && ".note", field: !!field && ".field" }, ready);
  return <form ref={ref}>{note && <p id="note" class="note" data-line="" />}{field && <p id="field" class="field" data-line="" />}<p id="end" data-line="" /></form>;
}
const show = (p: { note?: boolean; field?: boolean; ready?: boolean }) => act(() => render(<Form {...p} />, root));

it("names only the parts that were not there before", () => {
  expect(newParts(["note"], { note: ".note", field: ".field", gone: false })).toBe(".field");
  expect(newParts(["note"], { note: ".note" })).toBe(":not(*)");
});

it("brings in what a press added and slides the rest, and leaves the part that was there alone", () => {
  show({ field: true });
  markActed();
  show({ field: true, note: true });
  expect(moved.sort()).toEqual(["end", "field", "note"]);
  moved = [];
  show({ note: true });
  expect(moved).toEqual(["end"]);
});

it("moves nothing without a press, or for the parts a page is read with", () => {
  show({});
  show({ note: true });
  expect(moved).toEqual([]);
  act(() => render(null, root));
  markActed();
  show({ ready: false });
  show({ note: true, ready: true });
  expect(moved).toEqual([]);
  show({ note: true, field: true, ready: true });
  expect(moved.sort()).toEqual(["end", "field"]);
});
