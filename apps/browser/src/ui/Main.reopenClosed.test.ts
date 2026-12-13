// Shift+Cmd+T in the Browser's own view (and the More menu's "Reopen closed tab", the same command): the tab closed last comes
// back in front with its own id and what it was opened from (Kin), so its relatives find it again. A private tab is never kept.
import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Main } from "./Main";
import { mini, ready as init } from "../mini";
import { boot, dispatch, tabs } from "../state";
import { closeTab, closedCount, reopenClosedTab } from "../tabActions";

import { KV } from "../core/types";
import { toasts } from "../live";

const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const key = (init: KeyboardEventInit) => act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", init)); await wait(); });

afterEach(() => { document.body.innerHTML = ""; toasts.value = []; });

it("Cmd+W then Shift+Cmd+T brings the tab back in front with the same id and opener; the More menu does the same", async () => {
  await init(); await boot({ wipePrivate: false });
  const root = document.createElement("div"); document.body.appendChild(root);
  try {
    await act(async () => { render(h(Main, {}), root); await wait(); });
    await act(async () => {
      await dispatch({ type: "open", id: "t_ui_parent", url: "https://parent.example/", now: Date.now() });
      await dispatch({ type: "open", id: "t_ui_doc", url: "https://doc.example/", title: "Doc", parentId: "t_ui_parent", now: Date.now() });
      await wait();
    });
    const before = tabs.value.tabs.map((t) => t.id);
    expect(tabs.value.activeId).toBe("t_ui_doc");

    await key({ key: "w", ctrlKey: true });
    await act(async () => { await wait(150); });
    expect(tabs.value.tabs.some((t) => t.id === "t_ui_doc")).toBe(false);
    expect(closedCount.value).toBeGreaterThan(0);

    await key({ key: "T", shiftKey: true, ctrlKey: true });
    await act(async () => { await wait(150); });
    expect(tabs.value.tabs.map((t) => t.id)).toEqual(before);
    expect(tabs.value.activeId).toBe("t_ui_doc");
    expect(tabs.value.tabs.find((t) => t.id === "t_ui_doc")).toMatchObject({ url: "https://doc.example/", parentId: "t_ui_parent" });

    // Again, through the More menu's "Reopen closed tab".
    await key({ key: "w", ctrlKey: true });
    await act(async () => { await wait(150); });
    expect(tabs.value.tabs.some((t) => t.id === "t_ui_doc")).toBe(false);
    await act(async () => { root.querySelector<HTMLButtonElement>('button[aria-label="More"]')?.click(); await wait(); });
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], button')].find((b) => b.textContent?.includes("Reopen closed tab"));
    expect(item).toBeTruthy();
    await act(async () => { item?.click(); await wait(150); });
    expect(tabs.value.activeId).toBe("t_ui_doc");
    expect(tabs.value.tabs.filter((t) => t.id === "t_ui_doc")).toHaveLength(1);
  } finally { render(null, root); root.remove(); }
});

it("a private tab closed with Cmd+W is not what Shift+Cmd+T brings back", async () => {
  await init(); await boot({ wipePrivate: false });
  const root = document.createElement("div"); document.body.appendChild(root);
  try {
    await act(async () => { render(h(Main, {}), root); await wait(); });
    await act(async () => {
      await dispatch({ type: "open", id: "t_ui_kept", url: "https://kept.example/", now: Date.now() });
      await wait();
    });
    await key({ key: "w", ctrlKey: true });
    await act(async () => { await wait(150); });
    await act(async () => { await dispatch({ type: "open", id: "t_ui_priv", url: "https://priv.example/", private: true, now: Date.now() }); await wait(); });
    expect(tabs.value.activeId).toBe("t_ui_priv");
    await key({ key: "w", ctrlKey: true });
    await act(async () => { await wait(150); });

    await key({ key: "T", shiftKey: true, ctrlKey: true });
    await act(async () => { await wait(150); });
    expect(tabs.value.tabs.some((t) => t.id === "t_ui_priv" || t.url === "https://priv.example/")).toBe(false);
    expect(tabs.value.activeId).toBe("t_ui_kept");
  } finally { render(null, root); root.remove(); }
});

it("restores the original pin and remembered spot after closing a pinned tab while away", async () => {
  await init(); await boot({ wipePrivate: false });
  const now = Date.now();
  const id = "t_pin_away";
  const spot = { x: 0, y: 280, sel: "Fixture saved passage", at: now };
  const original = "https://fixture.example/original";
  const away = "https://fixture.example/away";
  await dispatch({ type: "open", id, url: original, title: "Original", pinned: true, now });
  await dispatch({ type: "placeSpot", id, spot });
  await dispatch({ type: "update", id, patch: { url: away, title: "Away" } });
  expect(tabs.value.tabs.find(t => t.id === id)?.home).toMatchObject({ url: original, spot });
  expect(await closeTab(id)).toBe(true);
  await reopenClosedTab();
  expect(tabs.value.tabs.find(t => t.id === id)).toMatchObject({ url: away, pinned: true, home: { url: original, spot } });
});

it.each(["read", "write"] as const)("does not say recently closed tabs are empty after a failed %s", async (failure) => {
  await init(); await boot({ wipePrivate: false });
  const root = document.createElement("div"); document.body.appendChild(root);
  const id = `t_reopen_failed_${failure}`;
  const previous = [{ tabId: id, title: "Fixture outline", url: "https://outline.invalid/", closedAt: Date.now() }];
  await mini.kv.set(KV.closed, previous);
  const toast = () => root.querySelector(".quiet-toasts")?.textContent;
  try {
    await act(async () => { render(h(Main, {}), root); await wait(); });
    const get = mini.kv.get.bind(mini.kv);
    const set = mini.kv.set.bind(mini.kv);
    const reader = vi.spyOn(mini.kv, "get").mockImplementation(async (key, ...rest) => {
      if (failure === "read" && key === KV.closed) throw new Error("Fixture storage unavailable");
      return get(key, ...rest);
    });
    const writer = vi.spyOn(mini.kv, "set").mockImplementation(async (key, value, ...rest) => {
      if (failure === "write" && key === KV.closed) throw new Error("Fixture storage unavailable");
      return set(key, value, ...rest);
    });
    try {
      await key({ key: "T", shiftKey: true, ctrlKey: true });
      await vi.waitFor(() => expect(toast()).toContain("Couldn’t confirm a closed tab reopened."));
      expect(toast()).not.toContain("No closed tabs to reopen");
      expect(tabs.value.tabs.some(t => t.id === id)).toBe(false);
      expect(await get(KV.closed)).toEqual(previous);
      if (failure === "read") expect(writer.mock.calls.some(([key]) => key === KV.closed)).toBe(false);
    } finally { reader.mockRestore(); writer.mockRestore(); }

    await key({ key: "T", shiftKey: true, ctrlKey: true });
    await vi.waitFor(() => expect(toast()).toContain("Reopened Fixture outline"));
    expect(tabs.value.tabs.filter(t => t.id === id)).toHaveLength(1);
    await key({ key: "T", shiftKey: true, ctrlKey: true });
    await vi.waitFor(() => expect(toast()).toContain("No closed tabs to reopen"));
    expect(tabs.value.tabs.filter(t => t.id === id)).toHaveLength(1);
  } finally { render(null, root); root.remove(); }
});
