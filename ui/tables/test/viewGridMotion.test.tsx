// @vitest-environment happy-dom
// What the grid does when a press changes its rows: followed one by one when it is a few, dimmed when it is another table, and
// nothing at all for what came by itself or while somebody types.
import { applyMotion, markActed } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RowSort, Sheet } from "../src/types";
import { Grid } from "../src/view/Grid";
import { spliceOf } from "../src/view/gridMotion";

describe("spliceOf", () => {
  const w = (s: string) => [...s];
  it("finds where rows came and where they went", () => {
    expect(spliceOf(w("abcde"), w("abXcd"), 1)).toEqual({ at: 2, by: 1 });
    expect(spliceOf(w("abcde"), w("abeQR"), -2)).toEqual({ at: 2, by: -2 });
    expect(spliceOf(w("abc"), w("abcX"), 1)).toEqual({ at: 3, by: 1 });
  });
  it("one put in above what is in sight pushes all of it", () => { expect(spliceOf(w("cdef"), w("bcde"), 1)).toEqual({ at: 0, by: 1 }); });
  it("one that came below what is in sight moves nothing there", () => { expect(spliceOf(w("abcd"), w("abcd"), 1)).toEqual({ at: 4, by: 1 }); });
  it("is not taken in by another order that is a row longer", () => { expect(spliceOf(w("abcde"), w("edcba"), 1)).toBeNull(); });
});

interface Played { el: Element; frames: Keyframe[] }
let played: Played[] = [], root: HTMLDivElement;
const proto = Element.prototype as unknown as { animate?: unknown };
beforeEach(() => {
  played = [];
  proto.animate = function (this: Element, frames: Keyframe[]) { played.push({ el: this, frames }); return { cancel() {}, onfinish: null, oncancel: null }; };
  root = document.createElement("div"); document.body.append(root);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
  applyMotion("full");
  const box = document.createElement("input"); root.append(box);
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true })); box.remove();
});
afterEach(() => { act(() => render(null, root)); root.remove(); delete proto.animate; applyMotion("system"); vi.restoreAllMocks(); });

const sheet = (names: string[]): Sheet => ({ columns: [{ name: "Item", kind: "text" }], rows: names.length, text: (r: number) => names[r] ?? "", key: (r: number) => names[r] ?? null }) as unknown as Sheet;
const show = (names: string[], sort: RowSort | null = null) => act(() => render(<Grid sheet={sheet(names)} rows={names.map((_, i) => i)} sort={sort} onSort={() => {}} onAddRow={() => {}} name="List" />, root));
const row = (v: number) => root.querySelector(`[data-v="${v}"]`);
const on = (el: Element | null) => played.filter((p) => p.el === el).map((p) => p.frames[0]);

it("a row put in fades in, and the ones under it and the way to add one slide the height of a row", () => {
  show(["a", "b", "c"]); markActed(); show(["a", "new", "b", "c"]);
  expect(on(row(0))).toEqual([]);
  expect(on(row(1))).toEqual([{ opacity: 0 }]);
  expect(on(row(3))).toEqual([{ transform: "translateY(-28px)" }]);
  expect(on(root.querySelector(".tb-add"))).toEqual([{ transform: "translateY(-28px)" }]);
});

it("a row taken out leaves a picture that nothing can reach, and the ones under it close up", () => {
  show(["a", "b", "c"]); markActed(); show(["a", "c"]);
  const ghost = root.querySelector("[data-exit]") as HTMLElement;
  expect([ghost.textContent?.includes("b"), ghost.getAttribute("aria-hidden"), ghost.hasAttribute("inert"), ghost.querySelectorAll("[id], [role]").length]).toEqual([true, "true", true, 0]);
  expect(on(row(1))).toEqual([{ transform: "translateY(28px)" }]);
  act(() => render(null, root));
  expect(document.querySelector("[data-exit]")).toBeNull();
});

it("another order dims the rows once and turns the arrow; the rows do not travel", () => {
  show(["a", "b", "c"], { column: 0, down: false }); markActed(); show(["c", "b", "a"], { column: 0, down: true });
  expect(played.map((p) => p.el.className.toString())).toHaveLength(2);
  expect(on(root.querySelector(".tb-body"))).toEqual([{ opacity: 0.35 }]);
});

it("stays still for a change nobody pressed for, on the first draw and when no row came or went", () => {
  show(["a", "b"]); show(["a", "new", "b"]); markActed(); show(["a", "new", "b"]);
  expect(played).toEqual([]);
});

it("less motion fades and slides nothing, and off does nothing", () => {
  applyMotion("reduced"); show(["a", "b", "c"]); markActed(); show(["a", "new", "b", "c"]);
  expect(played.map((p) => p.frames[0])).toEqual([{ opacity: 0 }]);
  played = []; applyMotion("off"); markActed(); show(["a", "b", "c"]);
  expect([played, root.querySelector("[data-exit]")]).toEqual([[], null]);
});
