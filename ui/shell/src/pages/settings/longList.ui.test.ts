// @vitest-environment happy-dom
// The motion of a long list in Settings: "Show all" brings the rest in under the first rows, a chip is another list, and typing moves nothing.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LongList } from "./LongList";

const proto = HTMLElement.prototype as unknown as { animate?: unknown };
const ids = Array.from({ length: 12 }, (_, i) => `row ${i + 1}`);
let root: HTMLElement, played: HTMLElement[];
const names = () => played.map((el) => (el.matches(".set-long-rows") ? "list" : el.textContent));
const press = (words: string) => act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent?.includes(words))?.click(); });

beforeEach(() => {
  played = [];
  proto.animate = function (this: HTMLElement) { played.push(this); return { cancel() {}, finish() {} }; };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 10, right: 100, bottom: 50, width: 100, height: 40, x: 0, y: 10, toJSON: () => ({}) } as DOMRect);
  root = document.body.appendChild(document.createElement("div"));
  act(() => {
    render(h(LongList<string>, { rows: ids, idOf: (r) => r, words: (r) => r, noun: ["app", "apps"], filters: [{ id: "even", label: "Even", keep: (r) => Number(r.slice(4)) % 2 === 0 }], children: (r) => h("div", { class: "set-row" }, r) }), root);
  });
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); delete proto.animate; vi.restoreAllMocks(); });

it("Show all fades in the rows it brought, and none of those that were there", () => {
  press("Show all 12");
  expect(names()).toEqual(ids.slice(6));
});

it("a chip settles the list, and a search moves nothing", () => {
  press("Even");
  expect(names()).toEqual(["list"]);
  played = [];
  const field = root.querySelector("input") as HTMLInputElement;
  act(() => { field.value = "row 1"; field.dispatchEvent(new InputEvent("input", { bubbles: true })); });
  expect(names()).toEqual([]);
});
