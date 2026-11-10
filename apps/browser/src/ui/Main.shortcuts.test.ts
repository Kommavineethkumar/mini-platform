import { afterEach, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Main } from "./Main";
import { ready as init } from "../mini";
import { boot, tabs } from "../state";

it("closes the currently selected tab after tabs change", async () => {
  await init();
  await boot({ wipePrivate: false });
  const root = document.createElement("div");
  document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await new Promise((r) => setTimeout(r, 100)); });
  const add = root.querySelector<HTMLButtonElement>('button[aria-label="New tab"]')!;
  await act(async () => { add.click(); await new Promise((r) => setTimeout(r, 100)); });
  const before = tabs.value.tabs.length;
  expect(before).toBeGreaterThan(1);
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "w", ctrlKey: true })); await new Promise((r) => setTimeout(r, 100)); });
  expect(tabs.value.tabs.length).toBe(before - 1);
  render(null, root);
  root.remove();
});
afterEach(() => { document.body.innerHTML = ""; });
