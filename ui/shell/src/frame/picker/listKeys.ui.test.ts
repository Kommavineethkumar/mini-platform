// @vitest-environment happy-dom
// Going further than one row by keyboard, in the launcher and in its Actions menu, as a person presses the keys.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { NO_LAUNCHER_SETTINGS } from "@mini/types/launcherSettings";
import { apps, paletteOpen, paletteSeed } from "../../state/store";
import { launcherSettings } from "../../state/launcherSettings";
import { must } from "../../testSupport";
import { Palette } from "../Palette";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], iconUrl: () => "", coreSettings: async () => ({}), saveCoreSettings: async () => {} } };
});

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => document.activeElement as HTMLInputElement;
const list = () => must(root.querySelector<HTMLElement>(`#${field().getAttribute("aria-controls")}`));
const rows = () => [...list().querySelectorAll<HTMLElement>('[role="option"]')];
/** The row told to a screen reader, as its place in the list. */
const told = () => rows().findIndex((r) => r.id === field().getAttribute("aria-activedescendant"));
async function key(k: string, o: KeyboardEventInit = {}) {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
  await act(async () => { field().dispatchEvent(e); }); await flush();
  return e;
}
async function type(text: string) { const el = field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  launcherSettings.value = NO_LAUNCHER_SETTINGS;
  root = document.createElement("div"); document.body.appendChild(root);
  paletteOpen.value = true;
  act(() => render(h(Palette, {}), root)); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSeed.value = ""; apps.value = []; vi.unstubAllGlobals(); });

describe("the launcher's list", () => {
  it("End and Home go to the last and first row with nothing typed, and the row is told", async () => {
    expect(rows().length).toBeGreaterThan(3);
    await key("End"); expect(told()).toBe(rows().length - 1);
    await key("Home"); expect(told()).toBe(0);
  });

  it("with words typed they stay the caret's until it is at that end", async () => {
    await type("o"); await flush(50);
    const last = rows().length - 1;
    expect(last).toBeGreaterThan(0);
    field().setSelectionRange(0, 0);
    expect((await key("End")).defaultPrevented).toBe(false); expect(told()).toBe(0);
    field().setSelectionRange(1, 1);
    await key("End"); expect(told()).toBe(last);
    expect((await key("Home")).defaultPrevented).toBe(false); expect(told()).toBe(last);
    field().setSelectionRange(0, 0);
    await key("Home"); expect(told()).toBe(0);
    await key("End", { shiftKey: true }); expect(told(), "Shift selects text").toBe(0);
  });

  it("Mod+Down and Mod+Up go from group to group", async () => {
    await type("s"); await flush(50);
    const firsts = [...list().querySelectorAll('[role="group"]')].map((g) => rows().indexOf(must(g.querySelector<HTMLElement>('[role="option"]'))));
    expect(firsts.length).toBeGreaterThan(1);
    await key("ArrowDown", { ctrlKey: true }); expect(told()).toBe(firsts[1]);
    await key("ArrowUp", { ctrlKey: true }); expect(told()).toBe(0);
  });

  it("does nothing while an input method is choosing text", async () => {
    for (const k of ["End", "PageDown", "ArrowDown"]) { await key(k, { isComposing: true }); expect(told()).toBe(0); }
    await key("ArrowDown", { ctrlKey: true, isComposing: true }); expect(told()).toBe(0);
  });
});

it("the Actions menu takes the same keys, and gives the keyboard back to the field it opened over", async () => {
  await type("settings"); await flush(50);
  const main = field();
  await key("k", { ctrlKey: true });
  expect(field()).not.toBe(main);
  const last = rows().length - 1;
  expect(last).toBeGreaterThan(1);
  await key("End"); expect(told()).toBe(last);
  await key("Home"); expect(told()).toBe(0);
  await key("End", { isComposing: true }); expect(told()).toBe(0);
  await key("ArrowDown", { ctrlKey: true }); expect(told()).toBeGreaterThan(0);
  await key("Escape");
  expect(field()).toBe(main);
});
