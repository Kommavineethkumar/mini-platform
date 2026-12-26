// @vitest-environment happy-dom
// Who has the keyboard when a menu or dialog of the Browser's closes (shell.ts, "the keyboard goes back to the page").
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("./mini", () => ({ standalone: false, mini: { cap: vi.fn(async () => ({})), ui: { occlude: vi.fn(), overlayRects: vi.fn(), liveOverlays: () => false, onLiveOverlays: vi.fn() } } }));
const { PAGE_BACK_MS, bandPressed, keyOnControl, occlude, setPageBack } = await import("./shell");

const back = vi.fn(), posted: unknown[] = [];
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const key = (k = "Enter") => window.dispatchEvent(new KeyboardEvent("keydown", { key: k }));
const click = () => window.dispatchEvent(new Event("pointerdown"));
beforeEach(() => {
  vi.useFakeTimers(); back.mockClear(); posted.length = 0; setPageBack(back); click();
  Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: (m: { type: string }) => { if (m.type === "toolbar.page") posted.push(m); } } });
});
afterEach(() => { vi.runAllTimers(); vi.useRealTimers(); setPageBack(null); if (realParent) Object.defineProperty(window, "parent", realParent); });

it("gives the page the keyboard after a menu opened with the pointer, also when the press that closed it is counted late", () => {
  const close = occlude("menu"); key("Escape"); close();
  expect(back).not.toHaveBeenCalled();
  vi.advanceTimersByTime(PAGE_BACK_MS + 10);
  expect(back).toHaveBeenCalledTimes(1);
  click(); occlude("menu")(); click(); vi.runAllTimers();
  expect(back).toHaveBeenCalledTimes(2);
});

it("leaves it with the control that was pressed by key, and with the band's button in the shell", () => {
  key(); occlude("menu")(); vi.runAllTimers();
  expect(back).not.toHaveBeenCalled();
  bandPressed(true); const close = occlude("menu"); key("Escape"); close(); vi.runAllTimers();
  expect(posted).toEqual([{ mini: 1, type: "toolbar.page", op: "button" }]);
  bandPressed(false); occlude("menu")(); vi.runAllTimers();
  expect(back).toHaveBeenCalledTimes(1);
});

it("after a key here, what the page itself opens gives it back to the page", () => {
  key(); window.dispatchEvent(new Event("blur")); occlude("menu")(); vi.runAllTimers();
  expect(back).toHaveBeenCalledTimes(1);
});

it("counts a dialog that a menu's row opens as that menu's, and stays out of the way of a later press", () => {
  const menu = occlude("menu"); key(); menu();
  const dialog = occlude("dialog"); vi.advanceTimersByTime(PAGE_BACK_MS * 2);
  expect(back).not.toHaveBeenCalled();
  dialog(); vi.runAllTimers();
  expect(back).toHaveBeenCalledTimes(1);
  click(); occlude("menu")(); vi.advanceTimersByTime(PAGE_BACK_MS / 2); key("a"); vi.runAllTimers();
  expect(back).toHaveBeenCalledTimes(1);
});

it("knows a control that is used by key", () => {
  const b = document.body.appendChild(document.createElement("button")); b.focus();
  key(); expect(keyOnControl()).toBe(true);
  click(); expect(keyOnControl()).toBe(false);
  b.remove();
});
