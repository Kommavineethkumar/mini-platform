import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { isApplePlatform } from "@mini/kit";
import { activeTab, bm, bookmarks, boot, dispatch, mutateBookmarks, tabs } from "../state";

// A missing element should fail the test with a clear message.
function must<T>(value: T | null | undefined, what = "value"): T {
  if (value == null) throw new Error(`expected ${what} to be present`);
  return value;
}

it("closes the currently selected tab after tabs change", async () => {
  await init();
  await boot({ wipePrivate: false });
  const root = document.createElement("div");
  document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await new Promise((r) => setTimeout(r, 100)); });
  const add = must(root.querySelector<HTMLButtonElement>('button[aria-label="New tab"]'), "New tab button");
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

it("⌘Y on a Mac, Ctrl+H elsewhere, opens History (BRW-18)", async () => {
  await init(); await boot({ wipePrivate: false });
  const root = document.createElement("div"); document.body.appendChild(root);
  try {
    await act(async () => { render(h(Main, {}), root); await new Promise((r) => setTimeout(r, 50)); });
    const apple = isApplePlatform();
    const press = apple ? { key: "y", code: "KeyY", metaKey: true } : { key: "h", code: "KeyH", ctrlKey: true };
    const ev = new KeyboardEvent("keydown", { ...press, cancelable: true });
    await act(async () => { window.dispatchEvent(ev); await new Promise((r) => setTimeout(r, 100)); });
    expect(ev.defaultPrevented).toBe(true);
    expect(activeTab.value?.url).toBe("mini://history");
    const count = tabs.value.tabs.filter((t) => t.url === "mini://history").length;
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { ...press, cancelable: true })); await new Promise((r) => setTimeout(r, 50)); });
    expect(tabs.value.tabs.filter((t) => t.url === "mini://history").length).toBe(count);
  } finally { render(null, root); root.remove(); }
});

it.each([
  { page: "History", surface: "keyboard", visible: true },
  { page: "History", surface: "keyboard", visible: false },
  { page: "Bookmarks", surface: "More", visible: true },
  { page: "Bookmarks", surface: "More", visible: false },
])("opens $page from $surface without waking a snoozed match (visible match: $visible)", async ({ page, surface, visible }) => {
  await init(); await boot({ wipePrivate: false });
  const before = tabs.peek();
  const now = Date.now();
  const due = now + 3_600_000;
  const url = `mini://${page.toLowerCase()}`;
  const old = "t-snoozed-internal", ready = "t-visible-internal", priv = "t-private-internal", start = "t-internal-start";
  await dispatch(
    { type: "replace", state: { tabs: [], groups: [], activeId: null, rev: before.rev } },
    { type: "open", id: old, url, now },
    { type: "snooze", id: old, until: due, now },
    { type: "open", id: priv, url, private: true, now },
    ...(visible ? [{ type: "open", id: ready, url, now } as const] : []),
    { type: "open", id: start, url: "mini://newtab", now },
  );
  const root = document.body.appendChild(document.createElement("div"));
  const openMore = () => act(() => root.querySelector<HTMLButtonElement>('button[aria-label="More"]')!.click());
  const reminder = () => tabs.peek().tabs.find(t => t.id === old)?.snoozedUntil;
  try {
    await act(() => render(h(Main, {}), root));
    expect(reminder()).toBe(due);
    if (surface === "keyboard") {
      const press = isApplePlatform() ? { key: "y", code: "KeyY", metaKey: true } : { key: "h", code: "KeyH", ctrlKey: true };
      const event = new KeyboardEvent("keydown", { ...press, cancelable: true });
      await act(() => { window.dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(true);
    } else {
      await openMore();
      const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(button => button.textContent?.trim() === page);
      if (!item) throw new Error("Missing internal page menu item");
      await act(() => item.click());
    }

    expect(activeTab.peek()).toMatchObject({ url, private: false });
    expect(reminder()).toBe(due);
    expect(activeTab.peek()?.id).not.toBe(old);
    if (visible) expect(activeTab.peek()?.id).toBe(ready);
    expect(tabs.peek().tabs.filter(t => t.url === url && !t.private)).toHaveLength(2);
    expect(tabs.peek().tabs.find(t => t.id === priv)?.private).toBe(true);

    if (visible && surface === "keyboard") {
      await openMore();
      const wake = document.querySelector<HTMLElement>(`[data-snoozed-tab="${old}"]`)?.closest("button");
      if (!wake) throw new Error("Missing explicit Snoozed-tab row");
      await act(() => wake.click());
      await vi.waitFor(() => expect(reminder()).toBeNull());
      expect(activeTab.peek()?.id).toBe(ready);
    }
  } finally {
    act(() => render(null, root));
    root.remove();
    await dispatch({ type: "replace", state: before });
  }
});

it("⌘D on a bookmarked page opens the sheet to edit it, with Remove (BRW-16)", async () => {
  await init(); await boot({ wipePrivate: false });
  const root = document.createElement("div"); document.body.appendChild(root);
  try {
    await act(async () => { render(h(Main, {}), root); await new Promise((r) => setTimeout(r, 50)); });
    const id = activeTab.value?.id ?? "";
    await act(async () => { await dispatch({ type: "update", id, patch: { url: "https://saved-fixture.example/", title: "Saved page" } }); });
    await act(async () => { await mutateBookmarks((s) => bm.add(s, { id: "bk1", url: "https://saved-fixture.example/", title: "My saved page", at: 1 })); });
    expect(root.querySelector('button[aria-label="Edit bookmark"]')).not.toBeNull();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, cancelable: true })); await new Promise((r) => setTimeout(r, 50)); });
    const dialog = document.querySelector('[role="dialog"][aria-label="Edit bookmark"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.querySelector("input")?.value).toBe("My saved page");
    const remove = [...(dialog?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Remove");
    expect(remove).toBeDefined();
    await act(async () => { remove?.click(); await new Promise((r) => setTimeout(r, 50)); });
    expect(bookmarks.value.items.some((b) => b.id === "bk1")).toBe(false);
    expect(document.querySelector('[role="dialog"][aria-label="Edit bookmark"]')).toBeNull();
  } finally { render(null, root); root.remove(); }
});
