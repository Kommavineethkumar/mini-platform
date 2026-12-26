// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installHiddenFocus } from "../src/hiddenFocus";

const native = HTMLElement.prototype.focus;
let setShown: (shown: boolean) => void = () => {};
let has = false;
const field = () => { const el = document.createElement("input"); document.body.append(el); return el; };

beforeEach(() => { has = false; vi.spyOn(document, "hasFocus").mockImplementation(() => has); setShown = installHiddenFocus(document); });
afterEach(() => { HTMLElement.prototype.focus = native; vi.restoreAllMocks(); document.body.innerHTML = ""; });

it("leaves the keyboard where it is while the app is covered, and gives it to the last one asked for when the app shows", () => {
  const a = field(), b = field();
  setShown(false);
  a.focus(); b.focus();
  expect(document.activeElement).toBe(document.body);
  setShown(true);
  expect(document.activeElement).toBe(b);
});

it("changes nothing for an app that is shown, or one that has the keyboard already", () => {
  const a = field(), b = field();
  a.focus();
  expect(document.activeElement).toBe(a);
  setShown(false);
  has = true;
  b.focus();
  expect(document.activeElement).toBe(b);
});

it("passes over a field that has gone or was turned off by the time the app shows", () => {
  const gone = field(), off = field();
  setShown(false);
  gone.focus(); gone.remove();
  setShown(true);
  expect(document.activeElement).toBe(document.body);
  setShown(false);
  off.focus(); off.disabled = true;
  setShown(true);
  expect(document.activeElement).toBe(document.body);
});
