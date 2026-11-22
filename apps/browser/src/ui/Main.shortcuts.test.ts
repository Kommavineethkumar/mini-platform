import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Main } from "./Main";
import { ready as init, mini } from "../mini";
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

it("offers the engine control on Built-in and handles browser.open.v1 as a personal tab", async () => {
  await init(); await boot({ wipePrivate: false });
  const handlers = new Map<string, (input: any) => any>();
  const handle = mini.handle.bind(mini);
  const spy = vi.spyOn(mini, "handle").mockImplementation((name: string, fn: any) => { handlers.set(name, fn); return handle(name, fn); });
  const root = document.createElement("div"); document.body.appendChild(root);
  try {
    await act(async () => { render(h(Main, {}), root); });
    expect(root.querySelector('button[aria-label="Built-in. Engine options"]')).not.toBeNull();
    let result: any;
    await act(async () => { result = await handlers.get("browser.open.v1")!({ url: "https://personal.example/" }); });
    expect(tabs.value.tabs.find((t) => t.id === result.tabId)).toMatchObject({ url: "https://personal.example/", agent: false, private: false });
    await expect(handlers.get("browser.open.v1")!({ url: "javascript:alert(1)" })).rejects.toMatchObject({ code: "invalid_input" });
  } finally { render(null, root); root.remove(); spy.mockRestore(); }
});

it("shows the new tab's profile before anything is typed, and Mod+Alt+P opens the profile panel (also when Option changes the key)", async () => {
  await init(); await boot({ wipePrivate: false });
  const root = document.createElement("div"); document.body.appendChild(root);
  try {
    await act(async () => { render(h(Main, {}), root); await new Promise((r) => setTimeout(r, 50)); });
    const chip = root.querySelector(".br-bar .id-chip")!;
    expect(chip.textContent).toContain("Personal");
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "π", code: "KeyP", altKey: true, metaKey: true })); await new Promise((r) => setTimeout(r, 50)); });
    expect(document.querySelector('[role="listbox"][aria-label="Profile for new tabs"]')).not.toBeNull();
  } finally { render(null, root); root.remove(); }
});
