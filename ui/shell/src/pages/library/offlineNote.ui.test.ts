// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { OfflineNote } from "./OfflineNote";
import { installedOffLine } from "./logic";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const setOnline = (v: boolean) => Object.defineProperty(navigator, "onLine", { value: v, configurable: true });

it("says nothing while online, and says it is offline, with what still works, when the network drops", async () => {
  setOnline(true);
  act(() => render(h(OfflineNote, {}), root));
  expect(root.textContent).toBe("");
  await act(async () => { setOnline(false); window.dispatchEvent(new Event("offline")); });
  expect(root.textContent).toContain("You’re offline.");
  expect(root.textContent).toContain("Built-in apps still list and install");
  await act(async () => { setOnline(true); window.dispatchEvent(new Event("online")); });
  expect(root.textContent).toBe("");
});

it("starts offline when the browser already is", () => {
  setOnline(false);
  act(() => render(h(OfflineNote, {}), root));
  expect(root.textContent).toContain("You’re offline.");
  setOnline(true);
});

it("says a turned-off app is stopped with its widgets paused, only when the user turned it off", () => {
  const base = { id: "a", enabled: false, required: false, source: "local", notices: [] };
  expect(installedOffLine(base as never)).toBe("Off · stopped, widgets paused");
  expect(installedOffLine({ ...base, enabled: true } as never)).toBeUndefined();
  expect(installedOffLine({ ...base, required: true } as never)).toBeUndefined();
  expect(installedOffLine({ ...base, source: "dev" } as never)).toBeUndefined();
});
