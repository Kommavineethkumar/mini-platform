// Shift+Cmd+T in the Browser's own view (and the More menu's "Reopen closed tab", the same command): the tab closed last comes
// back in front with its own id and what it was opened from (Kin), so its relatives find it again. A private tab is never kept.
import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { openMenuGroup } from "../test-support/moreMenu";
import { Main } from "./Main";
import { mini, ready as init } from "../mini";
import { boot, dispatch, flushTabs, tabs } from "../state";
import { closeTab, closedCount, reopenClosedTab, undoCloseTab } from "../tabActions";

import { KV, type TabsState } from "../core/types";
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
    // Reopen closed tab waits behind "More…" in the menu.
    await act(async () => { [...document.querySelectorAll<HTMLElement>('[aria-label="More"] [role="menuitem"]')].find((b) => b.textContent?.includes("More…"))?.click(); await wait(); });
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], button')].find((b) => b.textContent?.includes("Reopen closed tab"));
    expect(item).toBeTruthy();
    await act(async () => { item?.click(); await wait(150); });
    expect(tabs.value.activeId).toBe("t_ui_doc");
    expect(tabs.value.tabs.filter((t) => t.id === "t_ui_doc")).toHaveLength(1);
  } finally { render(null, root); root.remove(); }
});

it.each(["Ctrl", "Cmd"] as const)("held %s+Shift+T restores only one tab until a fresh keydown", async (modifier) => {
  await init(); await boot({ wipePrivate: false });
  const root = document.createElement("div"); document.body.appendChild(root);
  const now = Date.now();
  const rows = ["newest", "older"].map((name, i) => ({
    tabId: `t_reopen_held_${modifier.toLowerCase()}_${name}`,
    title: `Fixture ${name}`,
    url: `https://reopen.fixture.invalid/${name}`,
    closedAt: now - i * 1000,
  }));
  const [newest, older] = rows;
  const previous = await mini.kv.get(KV.closed);
  await mini.kv.set(KV.closed, rows);
  const shortcut = (repeat: boolean) => {
    const event = new KeyboardEvent("keydown", {
      key: "T", shiftKey: true, ctrlKey: modifier === "Ctrl", metaKey: modifier === "Cmd", repeat, cancelable: true,
    });
    window.dispatchEvent(event);
    return event;
  };
  try {
    await act(async () => { render(h(Main, {}), root); await wait(); });
    const reader = vi.spyOn(mini.kv, "get");
    const writer = vi.spyOn(mini.kv, "set");
    try {
      await act(async () => {
        for (const repeat of [false, true, true]) expect(shortcut(repeat).defaultPrevented).toBe(true);
        await wait();
      });
      await vi.waitFor(() => expect(tabs.peek().tabs.some(t => t.id === newest.tabId)).toBe(true));
      expect(tabs.peek().tabs.some(t => t.id === older.tabId), "a held shortcut must not restore the older tab").toBe(false);
      expect(tabs.peek().activeId).toBe(newest.tabId);
      expect(reader.mock.calls.filter(([key]) => key === KV.closed)).toHaveLength(1);
      expect(writer.mock.calls.filter(([key]) => key === KV.closed).map(([, value]) => value)).toEqual([[older]]);

      await act(() => { expect(shortcut(false).defaultPrevented).toBe(true); });
      await vi.waitFor(() => expect(tabs.peek().activeId).toBe(older.tabId));
      expect(tabs.peek().tabs.filter(t => t.id === newest.tabId)).toHaveLength(1);
      expect(tabs.peek().tabs.filter(t => t.id === older.tabId)).toHaveLength(1);
      expect(reader.mock.calls.filter(([key]) => key === KV.closed)).toHaveLength(2);
      expect(writer.mock.calls.filter(([key]) => key === KV.closed).map(([, value]) => value)).toEqual([[older], []]);
    } finally { reader.mockRestore(); writer.mockRestore(); }
  } finally {
    render(null, root); root.remove();
    for (const { tabId } of rows) {
      if (tabs.peek().tabs.some(t => t.id === tabId)) await dispatch({ type: "close", id: tabId });
    }
    await mini.kv.set(KV.closed, previous ?? []);
  }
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

it("restores the custom tab name separately from the navigated page title", async () => {
  await init(); await boot({ wipePrivate: false });
  const id = "t_renamed_close";
  const url = "https://fixture.example/updated";
  await dispatch({ type: "open", id, url: "https://fixture.example/original", title: "Original title", now: Date.now() });
  await dispatch({ type: "rename", id, name: "Team checklist" });
  await dispatch({ type: "update", id, patch: { url, title: "Updated page title" } });
  expect(await closeTab(id)).toBe(true);
  expect(tabs.peek().tabs.find(t => t.id === id)).toBeUndefined();
  const reopened = await reopenClosedTab();
  expect(tabs.peek().tabs.find(t => t.id === id)).toMatchObject({ url, title: "Updated page title", name: "Team checklist" });
  expect(reopened).toMatchObject({ url, title: "Updated page title", name: "Team checklist" });
});

it("says the name the person gave the tab when it comes back", async () => {
  await init(); await boot({ wipePrivate: false });
  const root = document.createElement("div"); document.body.appendChild(root);
  const id = "t_named_reopen";
  try {
    await act(async () => { render(h(Main, {}), root); await wait(); });
    await act(async () => {
      await dispatch({ type: "open", id, url: "https://named.example/", title: "Page title", now: Date.now() });
      await dispatch({ type: "rename", id, name: "Team checklist" });
      await closeTab(id); await wait();
    });
    await key({ key: "T", shiftKey: true, ctrlKey: true });
    await vi.waitFor(() => expect(tabs.peek().activeId).toBe(id));
    await vi.waitFor(() => expect(toasts.peek().map((t) => t.text)).toContain("Reopened Team checklist"));
  } finally { render(null, root); root.remove(); if (tabs.peek().tabs.some((t) => t.id === id)) await dispatch({ type: "close", id }); }
});

it.each([["Reopen", "system"], ["Undo", "cef"], ["Reopen", null]] as const)(
  "%s keeps the saved tab engine preference %s without inventing a default", async (method, engine) => {
    await init(); await boot({ wipePrivate: false });
    const id = "t_reopen_engine_preference";
    const url = "https://fixture.example/isolated";
    await dispatch({ type: "open", id, url, title: "Fixture page", now: Date.now() });
    await dispatch({ type: "update", id, patch: { engine } });
    expect(await closeTab(id)).toBe(true);
    const ring = await mini.kv.get(KV.closed) as Array<{ tabId?: string; engine?: string }>;
    const entry = ring.find(row => row.tabId === id);
    expect(entry).toBeDefined();
    if (method === "Undo") expect(await undoCloseTab(id)).toBe(id);
    else expect(await reopenClosedTab()).toMatchObject({ tabId: id });
    const restored = tabs.peek().tabs.find(t => t.id === id);
    expect(restored?.url).toBe(url);
    expect(restored?.engine).toBe(engine ?? undefined);
    expect(entry?.engine).toBe(engine ?? undefined);
  },
);

it.each(["read", "write", "envelope", "partial"] as const)("keeps the last closed tab recoverable after an unconfirmed %s", async (failure) => {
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
      if (key === KV.closed) {
        if (failure === "read") throw new Error("Fixture storage unavailable");
        if (failure === "envelope") return { entries: previous };
        if (failure === "partial") return [{ title: "Incomplete newest fixture entry" }, ...previous];
      }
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
      if (failure !== "write") expect(writer.mock.calls.some(([key]) => key === KV.closed)).toBe(false);
    } finally { reader.mockRestore(); writer.mockRestore(); }

    await key({ key: "T", shiftKey: true, ctrlKey: true });
    await vi.waitFor(() => expect(toast()).toContain("Reopened Fixture outline"));
    expect(tabs.value.tabs.filter(t => t.id === id)).toHaveLength(1);
    await key({ key: "T", shiftKey: true, ctrlKey: true });
    await vi.waitFor(() => expect(toast()).toContain("No closed tabs to reopen"));
    expect(tabs.value.tabs.filter(t => t.id === id)).toHaveLength(1);
  } finally { render(null, root); root.remove(); }
});

it.each(["reveal and select", "newer focus", "rescheduled row", "stored reschedule", "dismissed menu", "unconfirmed refresh", "unconfirmed wake save", "unconfirmed wake readback"] as const)("keeps More’s snoozed overflow bounded and exact: %s", async (caseName) => {
  await init(); await boot({ wipePrivate: false });
  const root = document.createElement("div");
  document.body.append(root);
  const now = Date.now();
  const fixture = Array.from({ length: 8 }, (_, i) => ({
    id: `snoozed-fixture-${i + 1}`, title: `Fixture snoozed ${i + 1}`, url: `https://tabs.fixture.invalid/fixture-${i + 1}`, snoozedUntil: now + (60 + i) * 60_000,
  }));
  const menuItems = () => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="More"] [role="menuitem"]')];
  const item = (label: string) => menuItems().find(b => b.querySelector(".t")?.textContent?.startsWith(label));
  const need = (button: HTMLButtonElement | undefined | null) => {
    if (!button) throw new Error("expected a More menu button");
    return button;
  };
  const deadlines = () => fixture.map(t => tabs.peek().tabs.find(row => row.id === t.id)?.snoozedUntil);
  const more = () => need(root.querySelector<HTMLButtonElement>('button[aria-label="More"]'));
  try {
    await act(async () => {
      render(h(Main, {}), root);
      // Reverse insertion order to verify that reveal still uses the menu’s due-time ordering.
      for (const t of [...fixture].reverse()) await dispatch(
        { type: "open", id: t.id, url: t.url, title: t.title, activate: false, now },
        { type: "snooze", id: t.id, until: t.snoozedUntil, now },
      );
    });
    expect(deadlines()).toEqual(fixture.map(t => t.snoozedUntil));
    await act(() => more().click());
    // Snoozed tabs wait behind "More…" in the menu, in a group of their own.
    await act(() => need(item("More…")).click());
    await openMenuGroup("Comes back by itself (8)");
    expect(menuItems().filter(b => b.textContent?.startsWith("Fixture snoozed "))).toHaveLength(6);
    expect(item("Fixture snoozed 8")).toBeUndefined();
    const reveal = item("Show more snoozed tabs");
    expect(reveal, "the eight-tab count must offer an overflow control").toBeDefined();
    const showMore = need(reveal);
    const different = need(item("Fixture snoozed 1"));
    showMore.focus();
    await act(() => {
      showMore.click();
      if (caseName === "newer focus") different.focus();
    });
    expect(deadlines()).toEqual(fixture.map(t => t.snoozedUntil));
    expect(menuItems().filter(b => b.textContent?.startsWith("Fixture snoozed "))
      .map(b => b.querySelector(".t")?.firstChild?.textContent)).toEqual(fixture.map(t => t.title));
    expect(document.activeElement).toBe(caseName === "newer focus" ? different : item("Fixture snoozed 7"));
    if (caseName === "newer focus") return;
    const eighth = need(item("Fixture snoozed 8"));
    if (caseName === "rescheduled row") {
      const newer = now + 86_400_000;
      // Change the live receipt before a retained button can repaint.
      await act(() => {
        const s = tabs.peek();
        tabs.value = { ...s, tabs: s.tabs.map(t => t.id === fixture[7].id ? { ...t, snoozedUntil: newer } : t) };
        eighth.click();
      });
      expect(deadlines()).toEqual([...fixture.slice(0, 7).map(t => t.snoozedUntil), newer]);
    } else if (caseName === "stored reschedule") {
      const newer = now + 86_400_000;
      const stored = await mini.kv.get<TabsState>(KV.tabs);
      if (!stored) throw new Error("expected fixture tab state");
      await mini.kv.set(KV.tabs, { ...stored, tabs: stored.tabs.map(t => t.id === fixture[7].id ? { ...t, snoozedUntil: newer } : t) });
      expect(deadlines()[7]).toBe(fixture[7].snoozedUntil);
      await act(() => eighth.click());
      await vi.waitFor(() => expect(deadlines()[7]).toBe(newer));
      expect(deadlines().slice(0, 7)).toEqual(fixture.slice(0, 7).map(t => t.snoozedUntil));
    } else if (caseName === "unconfirmed refresh") {
      const get = mini.kv.get.bind(mini.kv);
      let failed = false;
      const read = vi.spyOn(mini.kv, "get").mockImplementation(async (key, ...args) => {
        if (key === KV.tabs) { failed = true; throw new Error("fixture read unavailable"); }
        return get(key, ...args);
      });
      try {
        eighth.focus();
        await act(async () => { eighth.click(); await wait(0); });
        expect(failed).toBe(true);
        expect(deadlines()).toEqual(fixture.map(t => t.snoozedUntil));
        expect(document.activeElement).toBe(eighth);
        expect(document.querySelector('[aria-label="More"] [role="alert"]')?.textContent ?? "").toContain("Try again");
      } finally { read.mockRestore(); }
      await act(() => eighth.click());
      await vi.waitFor(() => expect(deadlines()[7]).toBeNull());
      expect(deadlines().slice(0, 7)).toEqual(fixture.slice(0, 7).map(t => t.snoozedUntil));
      expect(document.querySelector('[aria-label="More"] [role="alert"]')).toBeNull();
    } else if (caseName === "unconfirmed wake save" || caseName === "unconfirmed wake readback") {
      await flushTabs();
      const get = mini.kv.get.bind(mini.kv), set = mini.kv.set.bind(mini.kv);
      let writes = 0, savedWake = false;
      const write = vi.spyOn(mini.kv, "set").mockImplementation(async (key, value, ...args) => {
        const waking = key === KV.tabs && (value as TabsState).tabs.some(row => row.id === fixture[7].id && row.snoozedUntil === null);
        if (waking) {
          writes++;
          if (caseName === "unconfirmed wake save") throw new Error("Fixture could not save the waking tab");
        }
        const result = await set(key, value, ...args);
        if (waking) savedWake = true;
        return result;
      });
      let failedReadback = 0;
      const read = vi.spyOn(mini.kv, "get").mockImplementation(async (key, ...args) => {
        if (key === KV.tabs && savedWake && caseName === "unconfirmed wake readback") {
          failedReadback++;
          throw new Error("Fixture could not confirm the saved wake");
        }
        return get(key, ...args);
      });
      try {
        await act(() => eighth.click());
        await vi.waitFor(() => expect(caseName === "unconfirmed wake save" ? writes > 0 : savedWake).toBe(true));
        const confirmed = await get<TabsState>(KV.tabs);
        const persisted = confirmed?.tabs.find(row => row.id === fixture[7].id)?.snoozedUntil;
        expect(persisted).toBe(caseName === "unconfirmed wake save" ? fixture[7].snoozedUntil : null);
        await vi.waitFor(() => expect(root.textContent).toContain("Browser couldn’t confirm this tab was brought back. Check Snoozed tabs before trying again."));
        expect(failedReadback).toBe(caseName === "unconfirmed wake readback" ? 1 : 0);
        expect(writes).toBe(1);
        expect(confirmed?.tabs.filter(row => fixture.slice(0, 7).some(t => t.id === row.id)))
          .toHaveLength(7);
        for (const row of fixture.slice(0, 7)) {
          expect(confirmed?.tabs.find(saved => saved.id === row.id)?.snoozedUntil).toBe(row.snoozedUntil);
        }
      } finally { read.mockRestore(); write.mockRestore(); }
    } else if (caseName === "dismissed menu") {
      await act(() => { more().click(); eighth.click(); });
      expect(deadlines()).toEqual(fixture.map(t => t.snoozedUntil));
      await act(() => more().click());
      await act(() => need(item("More…")).click());
      await openMenuGroup("Comes back by itself (8)");
      expect(item("Fixture snoozed 8")).toBeUndefined();
    } else {
      const next = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
      await act(() => { need(item("Fixture snoozed 7")).dispatchEvent(next); });
      expect(document.activeElement).toBe(eighth);
      await act(() => eighth.click());
      await vi.waitFor(() => expect(deadlines()[7]).toBeNull());
      expect(deadlines().slice(0, 7)).toEqual(fixture.slice(0, 7).map(t => t.snoozedUntil));
    }
  } finally {
    render(null, root);
    root.remove();
    const ids = new Set(fixture.map(t => t.id));
    for (const t of tabs.peek().tabs) if (ids.has(t.id)) await dispatch({ type: "close", id: t.id });
  }
});
