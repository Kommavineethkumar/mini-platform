// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const kind = vi.hoisted(() => ({ now: "linux" }));
vi.mock("./platform", () => ({ platformKind: () => kind.now }));
import { watchTypingUndo } from "./typingUndo";

const run = vi.fn((_command: string) => true);
let stop = () => {};
const press = (el: HTMLElement, key: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(e);
  return e.defaultPrevented;
};
const add = <T extends HTMLElement>(tag: string): T => { const el = document.createElement(tag) as T; document.body.append(el); return el; };

beforeEach(() => { kind.now = "linux"; document.execCommand = run as unknown as typeof document.execCommand; });
afterEach(() => { stop(); stop = () => {}; run.mockClear(); document.body.replaceChildren(); });

it("undoes and redoes typing in a text box on Linux", () => {
  stop = watchTypingUndo();
  const box = add("textarea");
  expect(press(box, "z")).toBe(true);
  expect(press(box, "Z", { shiftKey: true })).toBe(true);
  expect(press(add("input"), "y")).toBe(true);
  expect(run.mock.calls).toEqual([["undo"], ["redo"], ["redo"]]);
});

it("leaves the key alone outside a text box, in one that is read only, with another key held, and once an app took it", () => {
  stop = watchTypingUndo();
  const box = add<HTMLTextAreaElement>("textarea"), fixed = add<HTMLTextAreaElement>("textarea"), own = add<HTMLTextAreaElement>("textarea");
  fixed.readOnly = true;
  own.addEventListener("keydown", (e) => e.preventDefault());
  expect(press(add("button"), "z")).toBe(false);
  expect(press(fixed, "z")).toBe(false);
  expect(press(box, "z", { altKey: true })).toBe(false);
  expect(press(box, "z", { ctrlKey: false })).toBe(false);
  press(own, "z");
  expect(run).not.toHaveBeenCalled();
});

it.each(["mac", "windows"])("does nothing on %s, which undoes by itself", (system) => {
  kind.now = system;
  stop = watchTypingUndo();
  expect(press(add("textarea"), "z")).toBe(false);
  expect(run).not.toHaveBeenCalled();
});
