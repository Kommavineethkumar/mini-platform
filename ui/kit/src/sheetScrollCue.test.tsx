// @vitest-environment happy-dom
// Sheet's scrolling body marks `data-more-top` / `data-more-bottom` only while real content is hidden past that edge (the CSS fades on it):
// nothing when everything fits, nothing when only the body's own padding is out of view, and the bottom mark clears at the end so the
// last row is never under the fade.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Sheet } from "./components";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

async function body(scrollHeight: number, clientHeight: number) {
  await act(() => { render(h(Sheet, { title: "App", onClose: () => {} }, h("p", null, "row")), root); });
  const db = present(root.querySelector<HTMLElement>(".mini-sheet .db"));
  db.style.padding = "14px 18px";
  Object.defineProperty(db, "scrollHeight", { configurable: true, value: scrollHeight });
  Object.defineProperty(db, "clientHeight", { configurable: true, value: clientHeight });
  const at = async (top: number) => { db.scrollTop = top; await act(() => { db.dispatchEvent(new Event("scroll")); }); return { top: db.hasAttribute("data-more-top"), bottom: db.hasAttribute("data-more-bottom") }; };
  return { at };
}

describe("Sheet scroll cue", () => {
  it("marks nothing when the content fits", async () => {
    const { at } = await body(300, 300);
    expect(await at(0)).toEqual({ top: false, bottom: false });
  });
  it("marks nothing when only the padding is out of view", async () => {
    const { at } = await body(312, 300);
    expect(await at(0)).toEqual({ top: false, bottom: false });
    expect(await at(12)).toEqual({ top: false, bottom: false });
  });
  it("marks the bottom while content is hidden below and clears it at the end", async () => {
    const { at } = await body(900, 300);
    expect(await at(0)).toEqual({ top: false, bottom: true });
    expect(await at(300)).toEqual({ top: true, bottom: true });
    expect(await at(600)).toEqual({ top: true, bottom: false });
  });
});
