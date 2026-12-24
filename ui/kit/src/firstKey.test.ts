// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { focusOrFirstKey } from "./firstKey";

const place = () => { const el = document.createElement("textarea"); document.body.append(el); return el; };
const key = (k: string, to: Element = document.body) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); to.dispatchEvent(e); return e; };
/** As the engine does in a view the person has not touched: `focus()` is ignored. */
const refuse = (el: HTMLElement) => vi.spyOn(el, "focus").mockImplementationOnce(() => {});
afterEach(() => { focusOrFirstKey(null); document.body.replaceChildren(); vi.restoreAllMocks(); });

it("takes the keyboard at once where it may, and leaves later keys alone", () => {
  const el = place(), heard = vi.fn(); el.addEventListener("keydown", heard);
  focusOrFirstKey(el);
  expect(document.activeElement).toBe(el);
  el.blur(); key("Home");
  expect(heard).not.toHaveBeenCalled();
});

it("refused: the first key goes to the place, and a key that moves is heard there once", () => {
  const el = place(), heard = vi.fn((e: Event) => { e.preventDefault(); }), app = vi.fn(); el.addEventListener("keydown", heard); window.addEventListener("keydown", app);
  refuse(el); focusOrFirstKey(el);
  expect(document.activeElement).toBe(document.body);
  key("Shift");
  expect(document.activeElement).toBe(document.body);
  app.mockClear();
  expect(key("Home").defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(el);
  expect(heard).toHaveBeenCalledTimes(1); expect(app).toHaveBeenCalledTimes(1);
  window.removeEventListener("keydown", app);
});

it("a letter lands by itself, and a shortcut stays the app's", () => {
  const el = place(), app = vi.fn(); window.addEventListener("keydown", app);
  refuse(el); focusOrFirstKey(el);
  expect(key("a").defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(el); expect(app).toHaveBeenCalledTimes(1);
  window.removeEventListener("keydown", app);
});

it("a press somewhere, or a place that is gone, ends it", () => {
  const el = place();
  refuse(el); focusOrFirstKey(el);
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); key("Home");
  expect(document.activeElement).toBe(document.body);
  refuse(el); focusOrFirstKey(el); el.remove(); key("Home");
  expect(document.activeElement).toBe(document.body);
});
