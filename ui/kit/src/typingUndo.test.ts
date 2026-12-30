// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const at = vi.hoisted(() => ({ system: "linux", inApp: false }));
vi.mock("./platform", () => ({ platformKind: () => at.system, inShell: () => at.inApp }));
import { watchTypingUndo } from "./typingUndo";

const run = vi.fn((_command: string) => true);
let stop = () => {};
/** A key in `el`, with what has to wait for the end of the key done. */
const press = (el: HTMLElement, key: string, init: KeyboardEventInit = {}) => {
  el.focus();
  const e = new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true, composed: true, ...init });
  el.dispatchEvent(e);
  vi.runAllTimers();
  return run.mock.calls.splice(0).map(([command]) => command);
};
const add = <T extends HTMLElement>(tag: string): T => { const el = document.createElement(tag) as T; document.body.append(el); return el; };

beforeEach(() => { vi.useFakeTimers(); at.system = "linux"; at.inApp = false; document.execCommand = run as unknown as typeof document.execCommand; });
afterEach(() => { stop(); stop = () => {}; run.mockClear(); document.body.replaceChildren(); vi.useRealTimers(); });

it("undoes and redoes typing in a text box on Linux", () => {
  stop = watchTypingUndo();
  const box = add("textarea");
  expect(press(box, "z")).toEqual(["undo"]);
  expect(press(box, "Z", { shiftKey: true })).toEqual(["redo"]);
  expect(press(add("input"), "y")).toEqual(["redo"]);
});

it("leaves the key alone outside a text box, in one that is read only, and with another key held", () => {
  stop = watchTypingUndo();
  const box = add("textarea"), fixed = add<HTMLTextAreaElement>("textarea");
  fixed.readOnly = true;
  expect(press(add("button"), "z")).toEqual([]);
  expect(press(fixed, "z")).toEqual([]);
  expect(press(box, "z", { altKey: true })).toEqual([]);
  expect(press(box, "z", { ctrlKey: false })).toEqual([]);
  expect(press(box, "a")).toEqual([]);
});

it("goes after an app's own Undo, wherever that listens and whenever it began to", () => {
  stop = watchTypingUndo();
  const own = add("textarea"), box = add("textarea");
  own.addEventListener("keydown", (e) => e.preventDefault());
  expect(press(own, "z")).toEqual([]);
  const late = (e: Event) => e.preventDefault();
  window.addEventListener("keydown", late);
  expect(press(box, "z")).toEqual([]);
  window.removeEventListener("keydown", late);
  expect(press(box, "z")).toEqual(["undo"]);
});

it("leaves it at one step where the browser has undone it by itself, as Chrome does", () => {
  stop = watchTypingUndo();
  const box = add("textarea");
  // The key's own work in the browser comes after its event and before anything that waits.
  const byItself = (e: Event) => { if ((e as KeyboardEvent).key === "z") box.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "historyUndo" })); };
  window.addEventListener("keydown", byItself);
  expect(press(box, "z")).toEqual([]);
  window.removeEventListener("keydown", byItself);
  // The next press is looked at anew.
  expect(press(box, "z")).toEqual(["undo"]);
});

it("works in a field that keeps its keys to itself, and not in another one the key moved to", () => {
  stop = watchTypingUndo();
  const box = add("textarea"), other = add("textarea");
  box.addEventListener("keydown", (e) => e.stopPropagation());
  expect(press(box, "z")).toEqual(["undo"]);
  box.addEventListener("keydown", () => other.focus());
  expect(press(box, "z")).toEqual([]);
});

it.each(["mac", "windows"])("does nothing on %s, which undoes by itself", (system) => {
  at.system = system;
  stop = watchTypingUndo();
  expect(press(add("textarea"), "z")).toEqual([]);
});

it.each([[true, ["undo"]], [false, []]] as const)("starts by itself in an app and not in Mini's own page (in an app: %s)", async (inApp, done) => {
  at.inApp = inApp;
  vi.resetModules();
  const heard = vi.spyOn(window, "addEventListener");
  await import("./typingUndo");
  const mine = heard.mock.calls.filter(([type]) => type === "keydown");
  heard.mockRestore();
  expect(press(add("textarea"), "z")).toEqual(done);
  for (const [type, fn, how] of mine) window.removeEventListener(type, fn as EventListener, how);
});
