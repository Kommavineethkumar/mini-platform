// @vitest-environment happy-dom
// One of Mini's dialogs opens over an app and closes again: the control the person was on inside the app has the keyboard once more.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { focusOwed, keepFocusOver } from "./focusBack";

let stop: () => void;
const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
const tick = () => new Promise((r) => setTimeout(r, 5));
/** What a browser does to a frame's page when the page around it takes the keyboard: the control loses it, then the window does. */
const away = () => { (document.activeElement as HTMLElement).blur(); window.dispatchEvent(new Event("blur")); };
const back = async () => { window.dispatchEvent(new Event("focus")); await tick(); };

beforeEach(() => {
  document.body.innerHTML = `<button id="one">One</button><button id="two">Two</button>`;
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  stop = keepFocusOver();
});
afterEach(() => { stop(); vi.restoreAllMocks(); document.body.innerHTML = ""; });

it("gives the keyboard back to the control it left", async () => {
  button("two").focus();
  away(); await tick();
  expect(document.activeElement).toBe(document.body);
  expect(focusOwed()).toBe(true);
  await back();
  expect(document.activeElement).toBe(button("two"));
  expect(focusOwed()).toBe(false);
});

it("leaves it where the app, a Tab or a press put it meanwhile", async () => {
  button("two").focus();
  away(); await tick();
  window.dispatchEvent(new Event("focus"));
  button("one").focus();
  await tick();
  expect(document.activeElement).toBe(button("one"));
  // A press on empty ground is where the person went.
  away(); await tick();
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  await back();
  expect(document.activeElement).toBe(document.body);
});

it("asks nothing of a control that is gone or off, or that was left inside the app", async () => {
  button("two").focus();
  away(); await tick();
  button("two").disabled = true;
  expect(focusOwed()).toBe(false);
  await back();
  expect(document.activeElement).toBe(document.body);
  button("one").focus();
  button("one").blur(); await tick();
  window.dispatchEvent(new Event("blur"));
  await back();
  expect(document.activeElement).toBe(document.body);
});

it("loads where a stand-in for the window has no page, and watches a frame that has one", async () => {
  const load = async (win: object) => { vi.resetModules(); vi.stubGlobal("window", win); await import("./focusBack"); };
  try {
    await expect(load({ addEventListener: () => {} })).resolves.toBeUndefined();
    const heard = vi.fn(), page = { document: { addEventListener: heard }, addEventListener: heard, parent: {} };
    await load(page);
    expect(heard.mock.calls.map(([type]) => type)).toContain("focusout");
  } finally { vi.unstubAllGlobals(); }
});
