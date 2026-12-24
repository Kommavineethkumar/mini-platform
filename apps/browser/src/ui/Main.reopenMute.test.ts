import { expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("../pages", async (orig) => ({ ...(await orig<typeof import("../pages")>()), startPageEffects: () => [] }));

import { Main } from "./Main";
import { mini, ready } from "../mini";
import { setTabMuted } from "../pages";
import { boot, dispatch, tabs } from "../state";
import { KV, type TabsState } from "../core/types";
import { toasts } from "../live";

it.each(["Reopen closed tab", "Undo"] as const)("retains the chosen mute when using %s", async (action) => {
  localStorage.clear();
  await ready();
  await boot({ wipePrivate: false });
  const now = Date.now(), id = "t_fixture_quiet", neighbor = "t_fixture_unmuted";
  const url = "https://quiet.fixture.invalid/";
  const root = document.body.appendChild(document.createElement("div"));
  const button = (id: string, name: string) => root.querySelector<HTMLButtonElement>(
    `.br-chip:has([data-tab-id="${id}"]) button[aria-label="${name}"]`,
  );
  const get = (id: string) => tabs.peek().tabs.find(t => t.id === id);
  try {
    await act(async () => {
      render(h(Main, {}), root);
      await dispatch({ type: "open", id: neighbor, url, title: "Fixture neighbor", now },
        { type: "open", id, url, title: "Quiet fixture", now });
      await setTabMuted(id, true);
    });
    expect(button(id, "Unmute Tab")).not.toBeNull();
    expect(button(neighbor, "Unmute Tab")).toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "w", ctrlKey: true, cancelable: true }));
      await vi.waitFor(() => expect(get(id)).toBeUndefined());
    });
    await vi.waitFor(() => expect(toasts.peek().some(t => t.text === "Closed “Quiet fixture”.")).toBe(true));
    if (action === "Reopen closed tab") {
      await act(() => root.querySelector<HTMLButtonElement>('button[aria-label="More"]')?.click());
      // Reopen closed tab waits behind "More…" in the menu.
      await act(() => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="More"] [role="menuitem"]')].find(b => b.textContent?.includes("More…"))?.click());
    }
    const selector = action === "Undo" ? ".quiet-toast button" : '[role="menuitem"]';
    const restore = [...document.querySelectorAll<HTMLButtonElement>(selector)].find(b => b.textContent?.includes(action));
    if (!restore) throw new Error(`Missing ${action} control`);
    await act(async () => {
      restore.click();
      await vi.waitFor(() => expect(tabs.peek().activeId).toBe(id));
    });
    expect(get(id)?.muted, "reopen should seed the tab's original mute intent").toBe(true);
    expect(button(id, "Unmute Tab")?.getAttribute("aria-pressed")).toBe("true");
    expect(get(neighbor)?.muted).toBeUndefined();
    expect(button(neighbor, "Unmute Tab")).toBeNull();
    await vi.waitFor(async () => {
      const stored = await mini.kv.get<TabsState>(KV.tabs);
      expect(stored?.tabs.find(t => t.id === id)).toMatchObject({ muted: true });
    });
  } finally {
    await act(() => render(null, root));
    root.remove();
    toasts.value = [];
  }
});
