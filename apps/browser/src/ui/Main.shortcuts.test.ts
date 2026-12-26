import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { openMenuGroup } from "../test-support/moreMenu";
import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { isApplePlatform } from "@mini/kit";
import { activeTab, bm, bookmarks, boot, dispatch, mutateBookmarks, tabs, uid } from "../state";
import { toasts, type QuietToast } from "../live";
import { KV, type TabsState } from "../core/types";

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

it("keeps the engine chip off a calm bar on Built-in and handles browser.open.v1 as a personal tab", async () => {
  await init(); await boot({ wipePrivate: false });
  const handlers = new Map<string, (input: unknown) => unknown>();
  const handle = mini.handle.bind(mini);
  const spy = vi.spyOn(mini, "handle").mockImplementation((name: string, fn: any) => { handlers.set(name, fn); return handle(name, fn); });
  const root = document.createElement("div"); document.body.appendChild(root);
  try {
    await act(async () => { render(h(Main, {}), root); });
    // One engine, idle and healthy: nothing to choose, so the chip stays off the bar and More stays the last control.
    expect(root.querySelector('button[aria-label="Built-in. How Mini browses"]')).toBeNull();
    expect(root.querySelector('.br-bar button[aria-label="More"]')).not.toBeNull();
    let result: any;
    await act(async () => { result = await handlers.get("browser.open.v1")!({ url: "https://personal.example/" }); });
    expect(tabs.value.tabs.find((t) => t.id === result.tabId)).toMatchObject({ url: "https://personal.example/", agent: false, private: false });
    await expect(handlers.get("browser.open.v1")!({ url: "javascript:alert(1)" })).rejects.toMatchObject({ code: "invalid_input" });
  } finally { render(null, root); root.remove(); spy.mockRestore(); }
});

it("keeps the Personal profile off a calm bar, and Mod+Alt+P opens the profile panel (also when Option changes the key)", async () => {
  await init(); await boot({ wipePrivate: false });
  const root = document.createElement("div"); document.body.appendChild(root);
  try {
    await act(async () => { render(h(Main, {}), root); await new Promise((r) => setTimeout(r, 50)); });
    // Personal is the usual profile, so the chip only shows for another one; More and the shortcut still reach the panel.
    expect(root.querySelector(".br-bar .id-chip")).toBeNull();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "π", code: "KeyP", altKey: true, metaKey: true })); });
    // The panel is held back until the page has made way for it, which takes longer on a busy computer.
    await vi.waitFor(() => expect(document.querySelector('[role="listbox"][aria-label="Profile for new tabs"]')).not.toBeNull(), { timeout: 4000 });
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
      await act(() => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="More"] [role="menuitem"]')].find((el) => el.textContent?.includes("More…"))?.click());
      await openMenuGroup("Comes back by itself (1)");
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
    // With Shift it is not the Browser's key: nothing opens and the press is left for the shell (Zoom out to the desk, a lab).
    const shifted = new KeyboardEvent("keydown", { key: "D", code: "KeyD", ctrlKey: true, shiftKey: true, cancelable: true });
    await act(async () => { window.dispatchEvent(shifted); await new Promise((r) => setTimeout(r, 50)); });
    expect(shifted.defaultPrevented).toBe(false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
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

// Mod+Shift+P pins or unpins the current tab through the same sidebar plan the menu uses.
async function withPinRig(run: (rig: { press: (init?: KeyboardEventInit) => Promise<KeyboardEvent>; open: (url: string, extra?: { private?: boolean; agent?: boolean; peek?: true; group?: string }) => Promise<string>; send: (name: string) => Promise<void>; text: () => string | undefined; toast: () => QuietToast | undefined }) => Promise<void>) {
  await init(); await boot({ wipePrivate: false });
  const before = tabs.peek();
  const commands: Array<(c: { name: string }) => void> = [];
  const on = mini.on.bind(mini);
  const spy = vi.spyOn(mini, "on").mockImplementation(((...args: unknown[]) => {
    if (args[0] === "command") commands.push(args[1] as (c: { name: string }) => void);
    return (on as (...a: unknown[]) => unknown)(...args);
  }) as typeof mini.on);
  const root = document.createElement("div"); document.body.appendChild(root);
  const settle = () => new Promise((r) => setTimeout(r, 40));
  try {
    await act(async () => { render(h(Main, {}), root); await settle(); });
    await act(async () => { await dispatch({ type: "replace", state: { tabs: [], groups: [], activeId: null, rev: before.rev + 1 } satisfies TabsState }); await settle(); });
    toasts.value = [];
    await run({
      press: async (init = {}) => {
        const ev = new KeyboardEvent("keydown", { key: "P", code: "KeyP", ctrlKey: true, shiftKey: true, cancelable: true, ...init });
        await act(async () => { window.dispatchEvent(ev); await settle(); });
        return ev;
      },
      open: async (url, extra = {}) => {
        const id = uid("tab");
        await act(async () => {
          await dispatch({ type: "open", id, url, private: !!extra.private, agent: !!extra.agent, ...(extra.peek ? { peek: true as const } : {}), activate: true, now: Date.now() });
          if (extra.group) await dispatch({ type: "createGroup", id: "g1", name: "Work", tabId: id });
          await settle();
        });
        return id;
      },
      send: async (name) => { await act(async () => { for (const fn of commands) fn({ name }); await settle(); }); },
      text: () => toasts.value.at(-1)?.text,
      toast: () => toasts.value.at(-1),
    });
  } finally {
    await dispatch({ type: "replace", state: before });
    toasts.value = [];
    render(null, root); root.remove(); spy.mockRestore();
  }
}

it("Mod+Shift+P pins the current tab and pressing it again unpins it", async () => {
  await withPinRig(async ({ press, open, text }) => {
    await open("https://pin.example/one");
    const ev = await press();
    expect(ev.defaultPrevented).toBe(true);
    expect(activeTab.peek()?.pinned).toBe(true);
    expect(text()).toBe("Pinned");
    await press();
    expect(activeTab.peek()?.pinned).toBe(false);
    expect(text()).toBe("Unpinned");
  });
});

it("unpinning a pinned place offers Undo, and Undo pins it again", async () => {
  await withPinRig(async ({ press, open, toast }) => {
    await open("https://pin.example/place");
    await press();
    await press();
    const t = toast();
    expect(t?.text).toBe("Unpinned");
    expect(t?.action?.label).toBe("Undo");
    await act(async () => { t?.action?.run(); await new Promise((r) => setTimeout(r, 60)); });
    expect(activeTab.peek()?.pinned).toBe(true);
  });
});

it("the browser.pinTab command does what the chord does", async () => {
  await withPinRig(async ({ open, send, text }) => {
    await open("https://pin.example/command");
    await send("browser.pinTab");
    expect(activeTab.peek()?.pinned).toBe(true);
    expect(text()).toBe("Pinned");
    await send("browser.pinTab");
    expect(activeTab.peek()?.pinned).toBe(false);
  });
});

it("a tab in a group is not pinned: the person is told to take it out first", async () => {
  await withPinRig(async ({ press, open, text }) => {
    await open("https://pin.example/grouped", { group: "g1" });
    expect(activeTab.peek()?.group).toBe("g1");
    await press();
    expect(activeTab.peek()?.pinned).toBe(false);
    expect(activeTab.peek()?.group).toBe("g1");
    expect(text()).toBe("Take it out of its group first.");
  });
});

it.each([["refresh", 1], ["save", 2]] as const)("keeps a group confirmed during shortcut Pin %s", async (_, readNumber) => {
  await withPinRig(async ({ press, open, text }) => {
    const id = await open("https://pin.example/shared-work");
    const current = tabs.peek();
    const peer = {
      ...current, rev: current.rev + 1,
      groups: [{ id: "shared", name: "Shared work", color: "#123456", collapsed: false }],
      tabs: current.tabs.map(t => t.id === id ? { ...t, group: "shared" } : t),
    };
    expect(current.tabs.find(t => t.id === id)?.group).toBeNull();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const get = mini.kv.get.bind(mini.kv);
    let reads = 0;
    const read = vi.spyOn(mini.kv, "get").mockImplementation(async (key, workspace) => {
      if (key === KV.tabs && ++reads === readNumber) await held;
      return get(key, workspace);
    });
    const pending = press();
    try {
      await vi.waitFor(() => expect(reads).toBe(readNumber));
      await mini.kv.set(KV.tabs, peer);
      release();
      await pending;
      await act(async () => { await vi.waitFor(() => expect(text()).toBeDefined()); });
      expect(tabs.peek().tabs.find(t => t.id === id)).toMatchObject({ group: "shared", pinned: false });
      expect(text()).toBe("Take it out of its group first.");
    } finally { release(); await pending; read.mockRestore(); }
    // The deliberate sidebar-menu command still pins the very same grouped tab in the established way.
    const { handleSidebarCommand } = await import("../sidebar");
    await act(async () => { await handleSidebarCommand("sidebar.action", { id, action: "pin" }); });
    expect(tabs.peek().tabs.find(t => t.id === id)).toMatchObject({ group: null, pinned: true });
  });
});

it("an agent tab is not pinned", async () => {
  await withPinRig(async ({ press, open, text }) => {
    await open("https://pin.example/agent", { agent: true });
    await press();
    expect(activeTab.peek()?.pinned).toBeFalsy();
    expect(text()).toBe("Agent tabs can't be pinned.");
  });
});

it("holding the key does not flip the pin again", async () => {
  await withPinRig(async ({ press, open, toast }) => {
    await open("https://pin.example/repeat");
    await press({ repeat: true });
    expect(activeTab.peek()?.pinned).toBeFalsy();
    expect(toast()).toBeUndefined();
  });
});

it("Mod+Alt+P still opens the profile panel and does not pin", async () => {
  await withPinRig(async ({ press, open }) => {
    await open("https://pin.example/profile");
    await press({ key: "π", metaKey: true, ctrlKey: false, altKey: true, shiftKey: false });
    expect(activeTab.peek()?.pinned).toBeFalsy();
    expect(document.querySelector('[role="listbox"][aria-label="Profile for new tabs"]')).not.toBeNull();
  });
});

it("a peek tab is left alone by the command", async () => {
  await withPinRig(async ({ open, send, toast }) => {
    const id = await open("https://pin.example/peek", { peek: true });
    expect(activeTab.peek()?.peek).toBe(true);
    await send("browser.pinTab");
    expect(tabs.peek().tabs.find((t) => t.id === id)?.pinned).toBeFalsy();
    expect(toast()).toBeUndefined();
  });
});

it("only the toast with an Undo stays longer than the usual quiet time", async () => {
  await withPinRig(async ({ press, open, toast }) => {
    await open("https://pin.example/timing");
    const spy = vi.spyOn(globalThis, "setTimeout");
    try {
      const lastToastDelay = () => {
        const last = spy.mock.calls.filter((c) => c[1] === 4200 || c[1] === 10_000).at(-1);
        return last?.[1];
      };
      await press();
      expect(toast()?.text).toBe("Pinned");
      expect(toast()?.action).toBeUndefined();
      expect(lastToastDelay()).toBe(4200);
      spy.mockClear();
      await press();
      expect(toast()?.text).toBe("Unpinned");
      expect(toast()?.action?.label).toBe("Undo");
      expect(lastToastDelay()).toBe(10_000);
    } finally { spy.mockRestore(); }
  });
});

it("a private tab pins with a plain toast and no Undo", async () => {
  await withPinRig(async ({ press, open, toast }) => {
    await open("https://pin.example/private", { private: true });
    await press();
    expect(activeTab.peek()?.pinned).toBe(true);
    expect(toast()?.text).toBe("Pinned");
    await press();
    expect(toast()?.text).toBe("Unpinned");
    expect(toast()?.action).toBeUndefined();
  });
});

it("steps tabs with Ctrl+PageUp/PageDown and leaves Ctrl+Shift+[ to the shell", async () => {
  await init();
  await boot({ wipePrivate: false });
  const root = document.createElement("div");
  document.body.appendChild(root);
  try {
    await act(async () => { render(h(Main, {}), root); await new Promise((r) => setTimeout(r, 100)); });
    const add = must(root.querySelector<HTMLButtonElement>('button[aria-label="New tab"]'), "New tab button");
    await act(async () => { add.click(); await new Promise((r) => setTimeout(r, 100)); });
    const press = async (init: KeyboardEventInit) => {
      await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { ctrlKey: true, bubbles: true, cancelable: true, ...init })); await new Promise((r) => setTimeout(r, 100)); });
    };
    const start = activeTab.peek()?.id;
    await press({ key: "PageUp" });
    expect(activeTab.peek()?.id).not.toBe(start);
    await press({ key: "PageDown" });
    expect(activeTab.peek()?.id).toBe(start);
    // Ctrl+Shift+[ is the shell's workspace chord, so the Browser must not step tabs on it.
    await press({ key: "{", code: "BracketLeft", shiftKey: true });
    expect(activeTab.peek()?.id).toBe(start);
  } finally { render(null, root); root.remove(); }
});
