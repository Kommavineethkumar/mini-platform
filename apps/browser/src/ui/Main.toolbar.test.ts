// The Browser's side of the top band's toolbar (docs/design/browser-chrome-in-topbar.md): its own bar and tab strip step aside when the
// shell says it carries them, the band's presses and address field reach the same code as the in-pane ones, and ⌘L goes to the band.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { menuGroupNames, openMenuGroup } from "../test-support/moreMenu";

const posted: Record<string, unknown>[] = [];
const findIn = vi.hoisted(() => vi.fn(async () => ({ count: 2, index: 1 })));
const retryPage = vi.hoisted(() => vi.fn<(id: string) => Promise<void>>(async () => {}));
const useBuiltIn = vi.hoisted(() => vi.fn<(id: string) => Promise<void>>(async () => {}));
vi.mock("../pages", async (orig) => ({ ...(await orig<typeof import("../pages")>()), findIn, retryPage, useBuiltIn }));
// Look again (Labs): what the page has kept and what a Look again found are set by each test; the real reload path is spied on.
const look = vi.hoisted(() => ({ kept: false, found: undefined as undefined | { tabId: string; url: string; since: number; state: string; seq: number } }));
const reloadOrLookAgain = vi.hoisted(() => vi.fn(async (_tabId: string, _reload: unknown, _plain?: boolean) => {}));
vi.mock("../lookAgain", async (orig) => ({ ...(await orig<typeof import("../lookAgain")>()), hasKeptReading: (t: unknown) => look.kept && !!t, lookingAgainFor: (t: unknown) => (t ? look.found : undefined) }));
vi.mock("../lookAgainReload", async (orig) => ({ ...(await orig<typeof import("../lookAgainReload")>()), reloadOrLookAgain }));
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: (m: Record<string, unknown>) => { posted.push(m); } }));

import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { bookmarks, boot, history, searchChoice, tabs } from "../state";
import { searchUrl } from "../core/url";
import { toasts } from "../live";
import { PASTE_MAX } from "../core/omnibox";

const handlers = new Map<string, (input: any) => any>();
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
let root: HTMLElement;
let spy: { mockRestore(): void };

beforeEach(async () => {
  posted.length = 0; handlers.clear(); look.kept = false; look.found = undefined; reloadOrLookAgain.mockClear();
  await init(); await boot({ wipePrivate: false });
  const handle = mini.handle.bind(mini);
  spy = vi.spyOn(mini, "handle").mockImplementation((name: string, fn: any) => { handlers.set(name, fn); return handle(name, fn); });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await new Promise((r) => setTimeout(r, 60)); });
});
afterEach(() => { render(null, root); root.remove(); spy.mockRestore(); document.body.innerHTML = ""; });

const call = async (name: string, args: unknown) => { let r: any; await act(async () => { r = await must(handlers.get(name))(args); await new Promise((x) => setTimeout(x, 30)); }); return r; };

it.each(["More menu", "keyboard", "hosted toolbar"] as const)("counts rapid page-zoom steps from the %s", async (surface) => {
  const { openTab } = await import("../tabActions");
  const url = "https://zoom-steps.invalid/page";
  let id = "";
  await act(async () => { id = await openTab(url); });
  const currentZoom = () => tabs.value.tabs.find(t => t.id === id)?.zoom ?? 1;
  const shortcut = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, cancelable: true }));
  let press: (kind: "in" | "out" | "reset") => void;
  try {
    if (surface === "More menu") {
      await act(() => must(root.querySelector<HTMLButtonElement>('button[aria-label="More"]')).click());
      press = (kind) => {
        const label = kind === "reset" ? "Reset zoom" : `Zoom ${kind}`;
        must(document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)).click();
      };
    } else if (surface === "keyboard") {
      press = (kind) => { shortcut(kind === "in" ? "+" : kind === "out" ? "-" : "0"); };
    } else {
      await call("toolbar.hosted", { on: true, tabs: false });
      press = (kind) => { void must(handlers.get("toolbar.item"))({ id: `zoom:${kind}`, tabId: id }); };
    }
    await act(() => { press("in"); press("in"); });
    expect(currentZoom()).toBe(1.2);
    await act(() => { press("out"); press("out"); });
    expect(currentZoom()).toBe(1);
    await act(() => { press("in"); press("reset"); press("out"); });
    expect(currentZoom()).toBe(0.9);
  } finally {
    await call("toolbar.hosted", { on: false, tabs: false });
    const { zoomTab } = await import("../siteZoom");
    await zoomTab(id, 1);
  }
});

it("reaches the compact Zoom controls with menu arrows without changing the current tab", async () => {
  const { closeTab, openTab } = await import("../tabActions");
  const { zoomTab } = await import("../siteZoom");
  const url = "https://menu-zoom-keys.invalid/page";
  let id = "";
  await act(async () => { id = await openTab(url); });
  const current = () => must(tabs.peek().tabs.find(t => t.id === id));
  const press = (key: string) => act(() => {
    must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
  const activate = (label: string) => act(() => {
    const row = must(document.activeElement as HTMLButtonElement | null);
    expect(row.getAttribute("role")).toBe("menuitem");
    expect(row.getAttribute("aria-label")).toBe(label);
    expect(row.disabled).toBe(false);
    row.click();
  });
  const menu = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="More"]');
  try {
    await act(() => must(root.querySelector<HTMLButtonElement>('button[aria-label="More"]')).click());
    const downloads = must([...must(menu()).querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
      .find(row => row.textContent?.trim().startsWith("Downloads")));
    downloads.focus();
    press("ArrowDown"); activate("Zoom out");
    expect(current().zoom).toBe(0.9);
    press("ArrowDown"); activate("Reset zoom");
    expect(current().zoom).toBe(1);
    press("ArrowDown"); activate("Zoom in");
    expect(current().zoom).toBe(1.1);

    await act(async () => { await zoomTab(id, 3); });
    activate("Zoom in");
    expect(current().zoom).toBe(3);
    await act(async () => { await zoomTab(id, 0.3); });
    press("ArrowUp"); press("ArrowUp"); activate("Zoom out");
    expect(current().zoom).toBe(0.3);
    press("ArrowDown"); activate("Reset zoom");
    expect(current().zoom).toBe(1);
    expect(tabs.peek().activeId).toBe(id);
    expect(current().url).toBe(url);
    expect(menu()).not.toBeNull();
  } finally {
    await act(async () => { await zoomTab(id, 1); await closeTab(id); });
  }
});

const openSystemItem = () => must([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
  .find(action => action.textContent?.trim() === "Open in system browser"));
// Opens More and its "More…" fold, and one of the groups in it, so every row that is wanted is in reach.
const openInPaneMore = async (group?: string) => {
  await act(() => must(root.querySelector<HTMLButtonElement>('button[aria-label="More"]')).click());
  await act(() => must([...document.querySelectorAll<HTMLButtonElement>('[aria-label="More"] [role="menuitem"]')].find((row) => row.textContent?.includes("More…"))).click());
  if (group) await openMenuGroup(group);
};

it.each([
  ["MacIntel", "⌘T", "⇧⌘N", "⇧⌘T", "⌘W", "⌘Y"],
  ["Win32", "Ctrl+T", "Ctrl+Shift+N", "Ctrl+Shift+T", "Ctrl+W", "Ctrl+H"],
  ["Linux x86_64", "Ctrl+T", "Ctrl+Shift+N", "Ctrl+Shift+T", "Ctrl+W", "Ctrl+H"],
] as const)("shows platform shortcuts for tab controls in Browser More on %s", async (platform, newTab, privateTab, reopen, close, history) => {
  const nav = vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  try {
    await call("toolbar.hosted", { on: false, tabs: false });
    const before = tabs.peek();
    await openInPaneMore();
    const items = [...document.querySelectorAll('[aria-label="More"] [role="menuitem"]')];
    const hint = (name: string) => must(items.find(row => row.querySelector(".t")?.textContent === name)).querySelector(".mi-k")?.textContent;
    expect(tabs.peek()).toBe(before);
    expect(hint("Close tab")).toBe(close);
    expect(hint("History")).toBe(history);
    expect([hint("New tab"), hint("New private tab"), hint("Reopen closed tab")]).toEqual([newTab, privateTab, reopen]);
  } finally { nav.mockRestore(); }
});

it.each(["Ctrl", "Cmd"] as const)("opens one private tab per deliberate in-pane %s+Shift+N press", async modifier => {
  await call("toolbar.hosted", { on: false, tabs: false });
  const { dispatch, flushTabs } = await import("../state");
  const existing = new Set(tabs.peek().tabs.map(t => t.id));
  const opened = () => tabs.peek().tabs.filter(t => !existing.has(t.id));
  const press = (repeat: boolean) => {
    const event = new KeyboardEvent("keydown", {
      key: "N", code: "KeyN", shiftKey: true, ctrlKey: modifier === "Ctrl", metaKey: modifier === "Cmd", repeat, cancelable: true,
    });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  };
  try {
    await act(async () => {
      press(false);
      expect(opened()).toHaveLength(1);
      press(true);
      press(true);
      await flushTabs();
    });
    expect(opened(), "a held private-tab shortcut must not open more tabs").toHaveLength(1);
    const first = must(opened()[0]);
    expect(first).toMatchObject({ url: "mini://newtab", private: true });
    expect(tabs.peek().activeId).toBe(first.id);

    await act(async () => { press(false); await flushTabs(); });
    expect(opened()).toHaveLength(2);
    const second = must(opened().find(t => t.id !== first.id));
    expect(second).toMatchObject({ url: "mini://newtab", private: true });
    expect(tabs.peek().activeId).toBe(second.id);
  } finally {
    await act(async () => {
      for (const tab of opened()) await dispatch({ type: "close", id: tab.id });
    });
  }
});

it("offers an exit in the banner only for a page nobody could tell about, without declaring a refusal", async () => {
  const { openTab } = await import("../tabActions");
  const { settings, dispatch } = await import("../state");
  const { pages, iframeSrc } = await import("../pages");
  const { blockedTabs, orgPolicy } = await import("../orgPolicy");
  const { frameWords } = await import("../frameRefused");
  const url = "http://127.0.0.1:1/preview";
  const outside = vi.spyOn(window, "open").mockReturnValue(null);
  const button = () => [...root.querySelectorAll<HTMLButtonElement>(".br-note button")].find(b => b.textContent === "Open in a new tab");
  const before = settings.peek(), policy = orgPolicy.peek();
  vi.stubGlobal("origin", "null");
  const opened: string[] = [];
  const load = async (isPrivate: boolean) => {
    let id = "";
    await act(async () => { id = await openTab(url, { private: isPrivate }); });
    opened.push(id);
    act(() => {
      iframeSrc.value = { ...iframeSrc.peek(), [id]: url };
      pages.value = { ...pages.peek(), [id]: { loading: false, loadCompletion: 1 } };
    });
    return id;
  };
  try {
    const id = await load(false);
    const unsure = { ...frameWords.peek(), [id]: { src: url, says: "unsure" as const } };
    act(() => { frameWords.value = {}; });
    expect(button()).toBeUndefined();
    act(() => { frameWords.value = unsure; });
    expect(root.textContent).not.toContain("This site can't be shown here");
    expect([...root.querySelectorAll("iframe")].find(f => f.style.display === "block")?.src).toBe(url);
    expect(outside).not.toHaveBeenCalled();
    act(() => must(button()).click());
    expect(outside).toHaveBeenCalledExactlyOnceWith(url, "_blank", "noopener");
    // The site itself said no: the note stands where the page would, with the way out, and the banner steps aside.
    act(() => { frameWords.value = { ...frameWords.peek(), [id]: { src: url, says: "refused" } }; });
    expect(root.querySelector('.page-note[data-failure="frameRefused"]')?.textContent).toContain("This site can't be shown here");
    expect(button()).toBeUndefined();
    act(() => { frameWords.value = unsure; });
    expect(root.querySelector('.page-note[data-failure="frameRefused"]')).toBeNull();
    act(() => { settings.value = { ...before, labsFrameRefused: false }; });
    expect(button()).toBeUndefined();
    act(() => { settings.value = before; });
    const previous = must(button());
    act(() => {
      orgPolicy.value = { ...policy, blockedDomains: ["127.0.0.1"] };
      previous.click();
    });
    expect(blockedTabs.peek()[id]?.why).toBe("blocked_domain");
    expect(button()).toBeUndefined();
    expect(outside).toHaveBeenCalledTimes(1);
    act(() => { orgPolicy.value = policy; });
    const privateId = await load(true);
    act(() => { frameWords.value = { ...frameWords.peek(), [privateId]: { src: url, says: "unsure" } }; });
    expect(blockedTabs.peek()[privateId]).toBeUndefined();
    expect(outside).toHaveBeenCalledTimes(1);
    expect(button()).toBeUndefined();
  } finally {
    act(() => { settings.value = before; orgPolicy.value = policy; frameWords.value = {}; });
    await act(async () => { for (const id of opened) await dispatch({ type: "close", id }); });
    outside.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("leaves Open in system browser out on the internal New Tab page, where no other browser could open anything", async () => {
  await call("toolbar.hosted", { on: false, tabs: false });
  const { newTab } = await import("../tabActions");
  await act(async () => { await newTab(); });
  const outside = vi.spyOn(window, "open").mockReturnValue(null);
  try {
    await openInPaneMore();
    expect(menuGroupNames()).not.toContain("More for this page");
    expect([...document.querySelectorAll('[role="menuitem"]')].some((row) => row.textContent?.includes("Open in system browser"))).toBe(false);
    await call("toolbar.item", { id: "menu:openSystem" });
    expect(outside).not.toHaveBeenCalled();
  } finally { outside.mockRestore(); }
});

it("greys Back and Forward only where the page's engine says there is nowhere to go (EUX2)", async () => {
  await call("toolbar.hosted", { on: false, tabs: false });
  const { openTab } = await import("../tabActions");
  const { pages } = await import("../pages");
  let id = "";
  await act(async () => { id = await openTab("https://history-buttons.invalid/two"); });
  const button = (label: string) => must(root.querySelector<HTMLButtonElement>(`.br-bar button[aria-label="${label}"]`));
  const report = async (canBack: boolean | undefined, canForward: boolean | undefined) => {
    // What `navigated {canGoBack, canGoForward}` leaves on the page (pages.engines.test.ts covers the event itself).
    await act(async () => { pages.value = { ...pages.value, [id]: { ...pages.value[id], canBack, canForward } }; await new Promise((r) => setTimeout(r, 0)); });
    return [button("Back").disabled, button("Forward").disabled];
  };
  expect(await report(true, false)).toEqual([false, true]);
  expect(await report(false, true)).toEqual([true, false]);
  // An engine that does not know (the built-in one today) leaves both usable, as before.
  expect(await report(undefined, undefined)).toEqual([false, false]);
});

it.each(["same tab navigated", "selected another tab"] as const)("does not open an unreviewed address in the system browser (%s)", async change => {
  await call("toolbar.hosted", { on: false, tabs: false });
  const { openTab } = await import("../tabActions");
  const from = "https://old-system-fixture.invalid/article";
  const next = "https://new-system-fixture.invalid/article";
  let source = "", other = "";
  await act(async () => {
    source = await openTab(from);
    other = await openTab(next, { activate: false });
  });
  const outside = vi.spyOn(window, "open").mockReturnValue(null);
  try {
    await openInPaneMore("More for this page");
    const previous = openSystemItem();
    await act(() => {
      const before = tabs.peek();
      tabs.value = change === "same tab navigated"
        ? { ...before, tabs: before.tabs.map(t => t.id === source ? { ...t, url: next } : t) }
        : { ...before, activeId: other };
      previous.click();
    });
    expect(outside).not.toHaveBeenCalled();
    await openInPaneMore("More for this page");
    act(() => { openSystemItem().click(); });
    expect(outside).toHaveBeenCalledExactlyOnceWith(next, "_blank", "noopener");
  } finally { outside.mockRestore(); }
});

it.each(["before clicking Copy link", "after a pending clipboard write"] as const)("keeps More Copy link on the reviewed address when the tab changes %s", async (when) => {
  await call("toolbar.hosted", { on: false, tabs: false });
  const { openTab } = await import("../tabActions");
  const from = "https://old-copy.fixture.invalid/article";
  const to = "https://new-copy.fixture.invalid/article";
  let oldId = "", newId = "";
  await act(async () => {
    oldId = await openTab(from);
    newId = await openTab(to, { activate: false });
  });
  const copy = () => must([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(action => action.textContent?.trim() === "Copy link"));
  const before = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const previousFallback = Object.getOwnPropertyDescriptor(document, "execCommand");
  const write = vi.fn(async (_: string) => {});
  const fallback = vi.fn(() => true);
  let refuse!: (reason: Error) => void;
  const pending = new Promise<void>((_, reject) => { refuse = reject; });
  void pending.catch(() => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
  Object.defineProperty(document, "execCommand", { value: fallback, configurable: true });
  try {
    expect(tabs.peek().activeId).toBe(oldId);
    await openInPaneMore();
    const stale = copy();
    if (when === "after a pending clipboard write") {
      write.mockReturnValueOnce(pending);
      await act(() => { stale.click(); });
      expect(write).toHaveBeenCalledExactlyOnceWith(from);
    }
    await act(() => {
      tabs.value = { ...tabs.peek(), activeId: newId };
      if (when === "before clicking Copy link") stale.click();
    });
    if (when === "before clicking Copy link") expect(write).not.toHaveBeenCalled();
    else {
      await act(async () => { refuse(new Error("Fixture platform refused write")); await pending.catch(() => {}); });
      expect(fallback).not.toHaveBeenCalled();
    }
    await openInPaneMore();
    await act(async () => { copy().click(); });
    expect(write).toHaveBeenCalledTimes(when === "before clicking Copy link" ? 1 : 2);
    expect(write).toHaveBeenLastCalledWith(to);
  } finally {
    refuse(new Error("Fixture cleanup"));
    if (before) Object.defineProperty(navigator, "clipboard", before); else Reflect.deleteProperty(navigator, "clipboard");
    if (previousFallback) Object.defineProperty(document, "execCommand", previousFallback); else Reflect.deleteProperty(document, "execCommand");
  }
});

it("answers the band's commands", () => {
  for (const n of ["toolbar.hosted", "toolbar.item", "toolbar.suggest", "toolbar.commit", "toolbar.paste"]) expect(handlers.has(n), n).toBe(true);
});

it("steps its own bar and tab strip aside while the shell carries them, and takes them back after", async () => {
  expect(root.querySelector(".br-bar")).not.toBeNull();
  await call("toolbar.hosted", { on: true, tabs: true });
  expect(root.querySelector(".br-bar")).toBeNull();
  expect(root.querySelector(".br-strip")).toBeNull();
  await call("toolbar.hosted", { on: false, tabs: false });
  expect(root.querySelector(".br-tabs-row + .br-bar")).not.toBeNull();
});

it("a press from the band does what the same button in the pane does", async () => {
  const before = tabs.value.tabs.length;
  await call("toolbar.item", { id: "menu:newTab" });
  expect(tabs.value.tabs.length).toBe(before + 1);
  await call("toolbar.item", { id: "menu:newPrivate" });
  expect(tabs.value.tabs.some((t) => t.private)).toBe(true);
});

it.each(["menu:newTab", "menu:newPrivate"] as const)("does not carry a Start search draft into a separate blank tab (%s)", async (command) => {
  await call("toolbar.item", { id: "menu:newTab" });
  const origin = tabs.peek().activeId;
  const field = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search or enter address"]'));
  const provider = () => must(root.querySelector<HTMLButtonElement>(".start-scope-chip"));
  const value = "unfinished fixture query";
  await act(() => {
    field().value = value;
    field().dispatchEvent(new Event("input", { bubbles: true }));
    provider().click();
  });
  const github = must([...root.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(row => row.textContent === "GitHub"));
  await act(() => { github.click(); });
  expect(field().value).toBe(value);
  expect(provider().getAttribute("aria-label")).toBe("Search with: GitHub");
  await call("toolbar.item", { id: command });
  expect(tabs.peek().activeId).not.toBe(origin);
  expect(tabs.peek().tabs.find(tab => tab.id === tabs.peek().activeId)).toMatchObject({ url: "mini://newtab", private: command === "menu:newPrivate" });
  expect(field().value).toBe("");
  expect(provider().getAttribute("aria-label")).toBe("Search with: Web");
  expect(root.querySelector('[role="radiogroup"][aria-label="Search with"]')).toBeNull();
});

it.each(["same visit", "IME draft", "private", "Agent", "left Start", "profile changed", "moved pane", "switched project and back"] as const)(
  "restores only eligible completed Start drafts without taking newer focus (%s)", async scenario => {
    const { openTab, activate } = await import("../tabActions");
    const { owners } = await import("../pages");
    const original = tabs.peek(), originalOwners = owners.peek();
    const laterFocus = document.body.appendChild(document.createElement("input"));
    const field = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search or enter address"]'));
    const provider = () => must(root.querySelector<HTMLButtonElement>(".start-scope-chip"));
    const completed = "keep the exact fixture query ";
    const input = (text: string) => { const el = field(); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); };
    const context = mini.context;
    const contextCallbacks: (() => void)[] = [];
    const readScope = vi.spyOn(mini, "context", "get").mockReturnValue(context);
    const subscribe = mini.on.bind(mini);
    const watch = vi.spyOn(mini, "on").mockImplementation((name, listener) => {
      if (name === "context") contextCallbacks.push(listener as () => void);
      return subscribe(name, listener);
    });
    try {
      if (scenario === "switched project and back") {
        await act(() => { render(null, root); render(h(Main, {}), root); });
        expect(contextCallbacks.length).toBeGreaterThan(0);
      }
      let source = "", other = "";
      await act(async () => {
        if (scenario === "Agent") {
          source = "fixture-agent-start";
          const { dispatch } = await import("../state");
          await dispatch({ type: "open", id: source, url: "mini://newtab", agent: true, now: Date.now() });
        } else source = await openTab("mini://newtab", { private: scenario === "private" });
        other = await openTab("mini://newtab", { activate: false });
      });
      await act(() => { input(completed); provider().click(); });
      const github = must([...root.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(row => row.textContent === "GitHub"));
      await act(() => github.click());
      if (scenario === "IME draft") await act(() => {
        field().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        input("unfinished characters");
      });
      await act(async () => { await activate(other); });
      expect(field().value).toBe("");
      expect(provider().getAttribute("aria-label")).toBe("Search with: Web");
      if (scenario === "left Start") {
        await act(() => { tabs.value = { ...tabs.peek(), tabs: tabs.peek().tabs.map(t => t.id === source ? { ...t, url: "mini://history" } : t) }; });
        await act(() => { tabs.value = { ...tabs.peek(), tabs: tabs.peek().tabs.map(t => t.id === source ? { ...t, url: "mini://newtab" } : t) }; });
      } else if (scenario === "profile changed") {
        await act(() => { tabs.value = { ...tabs.peek(), tabs: tabs.peek().tabs.map(t => t.id === source ? { ...t, profile: "fixture-different-project" } : t) }; });
      } else if (scenario === "moved pane") {
        await act(() => { owners.value = { ...originalOwners, [source]: { instance: "another-fixture-pane", at: Date.now() } }; });
        await act(() => { owners.value = originalOwners; });
      } else if (scenario === "switched project and back") {
        await act(() => { readScope.mockReturnValue({ ...context, project: "other-start-fixture-project" }); contextCallbacks.forEach(update => { update(); }); });
        await act(() => { readScope.mockReturnValue(context); contextCallbacks.forEach(update => { update(); }); });
      }
      laterFocus.focus();
      await act(async () => { await activate(source); });
      const retained = scenario === "same visit" || scenario === "IME draft";
      expect(tabs.peek().activeId).toBe(source);
      expect(field().value).toBe(retained ? completed : "");
      expect(provider().getAttribute("aria-label")).toBe(retained ? "Search with: GitHub" : "Search with: Web");
      if (retained) expect(document.activeElement === laterFocus).toBe(true);
      expect(tabs.peek().tabs.find(t => t.id === source)?.url).toBe("mini://newtab");
      expect(tabs.peek().tabs.find(t => t.id === other)?.url).toBe("mini://newtab");
    } finally {
      watch.mockRestore();
      readScope.mockRestore();
      laterFocus.remove();
      await act(() => { owners.value = originalOwners; tabs.value = original; });
    }
  },
);

it.each(["another tab selected", "same tab already left Start"] as const)("ignores a submit from the outgoing Start page (%s)", async (change) => {
  const { openTab } = await import("../tabActions");
  let source = "", other = "";
  await act(async () => {
    source = await openTab("mini://newtab");
    other = await openTab("mini://newtab", { activate: false });
  });
  const start = () => must(root.querySelector<HTMLFormElement>("form.start-search"));
  const prepare = (form: HTMLFormElement, address: string) => {
    const field = must(form.querySelector<HTMLInputElement>("input"));
    field.value = address;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const submit = (form: HTMLFormElement) => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  const urlOf = (id: string) => tabs.peek().tabs.find(tab => tab.id === id)?.url;
  const outgoing = start();
  await act(() => { prepare(outgoing, "mini://bookmarks"); });
  await act(() => {
    const before = tabs.peek();
    tabs.value = change === "another tab selected"
      ? { ...before, activeId: other }
      : { ...before, tabs: before.tabs.map(tab => tab.id === source ? { ...tab, url: "mini://history" } : tab) };
    submit(outgoing);
  });
  expect(urlOf(source)).toBe(change === "another tab selected" ? "mini://newtab" : "mini://history");
  expect(urlOf(other)).toBe("mini://newtab");

  if (change === "same tab already left Start") await act(() => { tabs.value = { ...tabs.peek(), activeId: other }; });
  const fresh = start();
  await act(() => { prepare(fresh, "mini://bookmarks"); submit(fresh); });
  expect(urlOf(other)).toBe("mini://bookmarks");
});

it.each(["untouched", "edited", "other pane"])("checks an %s background blank before Cmd+T", async kind => {
  const { activate, openTab } = await import("../tabActions");
  const { owners } = await import("../pages");
  const before = owners.peek();
  await call("toolbar.hosted", { on: true, tabs: false });
  try {
    await act(async () => { await openTab("https://fixture.example/page"); });
    const page = must(tabs.value.activeId);
    await call("browser.tab.new.v1", {});
    const blank = must(tabs.value.activeId);
    const ids = tabs.value.tabs.map(t => t.id);
    if (kind === "edited") await call("toolbar.item", { id: "addressEdited", tabId: blank });
    await act(async () => { await activate(page); });
    if (kind === "other pane") owners.value = { ...before, [blank]: { instance: "other", at: Date.now() } };
    posted.length = 0;
    await call("browser.tab.new.v1", {});
    if (kind === "untouched") {
      expect(tabs.value.activeId).toBe(blank);
      expect(tabs.value.tabs.map(t => t.id)).toEqual(ids);
    } else {
      expect(tabs.value.activeId).not.toBe(blank);
      expect(tabs.value.tabs).toHaveLength(ids.length + 1);
    }
    expect(posted).toContainEqual({ type: "toolbar.omnibox", op: "focus" });
  } finally { owners.value = before; await call("toolbar.hosted", { on: false, tabs: false }); }
});

it.each(["closing", "owned by another pane"])("skips an active blank that is %s on Cmd+T", async kind => {
  const { openTab } = await import("../tabActions");
  const { owners } = await import("../pages");
  const before = owners.peek();
  await call("toolbar.hosted", { on: true, tabs: false });
  try {
    await act(async () => { await openTab("https://fixture.example/page"); });
    const page = must(tabs.value.activeId);
    await call("browser.tab.new.v1", {});
    const blank = must(tabs.value.activeId);
    posted.length = 0;
    const key = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key, metaKey: true, cancelable: true }));
    await act(async () => {
      if (kind === "closing") key("w");
      else owners.value = { ...before, [blank]: { instance: "other", at: Date.now() } };
      key("t");
    });
    if (kind === "closing") await vi.waitFor(() => expect(tabs.value.tabs.some(t => t.id === blank)).toBe(false));
    else expect(tabs.value.tabs.some(t => t.id === blank)).toBe(true);
    expect(tabs.value.tabs.some(t => t.id === page)).toBe(true);
    expect(tabs.value.activeId).not.toBe(blank);
    expect(tabs.value.tabs.find(t => t.id === tabs.value.activeId)?.url).toBe("mini://newtab");
    expect(posted).toContainEqual({ type: "toolbar.omnibox", op: "focus" });
  } finally { owners.value = before; await call("toolbar.hosted", { on: false, tabs: false }); }
});

it("reuses the active untouched new tab on repeated Cmd+T without reusing private tabs", async () => {
  await call("toolbar.hosted", { on: true, tabs: false });
  try {
    await call("toolbar.item", { id: "menu:newTab" });
    const blank = tabs.value.activeId;
    const count = tabs.value.tabs.length;
    posted.length = 0;
    const shortcut = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", metaKey: true, cancelable: true }));
    act(() => { shortcut(); shortcut(); });
    expect(tabs.value.tabs.length).toBe(count);
    expect(tabs.value.activeId).toBe(blank);
    expect(posted.some(m => m.type === "toolbar.omnibox")).toBe(true);
    await call("toolbar.item", { id: "menu:newPrivate" });
    const privateId = tabs.value.activeId;
    act(() => { shortcut(); });
    expect(tabs.value.activeId).not.toBe(privateId);
    expect(tabs.value.tabs.find(t => t.id === tabs.value.activeId)?.private).toBe(false);
  } finally { await call("toolbar.hosted", { on: false, tabs: false }); }
});

it.each(["active", "remembered background"] as const)("keeps the %s named Start tab when New Tab is pressed", async place => {
  const { activate, openTab } = await import("../tabActions");
  const { dispatch } = await import("../state");
  await call("toolbar.hosted", { on: true, tabs: false });
  try {
    const other = await openTab("https://current-tab.fixture.invalid/", { activate: false });
    await call("toolbar.item", { id: "menu:newTab" });
    const named = must(tabs.peek().activeId);
    await act(async () => {
      await dispatch({ type: "rename", id: named, name: "Review staging" });
      if (place === "remembered background") await activate(other);
    });
    const before = tabs.peek().tabs.length;
    posted.length = 0;
    const shortcut = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", metaKey: true, cancelable: true }));
    await act(() => { shortcut(); });
    const fresh = must(tabs.peek().activeId);
    expect(fresh).not.toBe(named);
    expect(tabs.peek().tabs.length).toBe(before + 1);
    expect(tabs.peek().tabs.find(t => t.id === named)).toMatchObject({ name: "Review staging", url: "mini://newtab" });
    expect(tabs.peek().tabs.find(t => t.id === fresh)).toMatchObject({ url: "mini://newtab" });
    expect(tabs.peek().tabs.find(t => t.id === fresh)?.name).toBeUndefined();
    expect(posted.filter(m => m.type === "toolbar.omnibox")).toEqual([{ type: "toolbar.omnibox", op: "focus" }]);
    await act(() => { shortcut(); });
    expect(tabs.peek().activeId).toBe(fresh);
    expect(tabs.peek().tabs.length).toBe(before + 1);
  } finally { await call("toolbar.hosted", { on: false, tabs: false }); }
});

it("focuses only a new tab that is still in front when the hosted bar renders", async () => {
  await call("toolbar.hosted", { on: true, tabs: true });
  try {
    const key = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true }));
    act(() => { key("t"); key("1"); });
    expect(posted.some(m => m.type === "toolbar.omnibox")).toBe(false);
    act(() => { key("t"); });
    expect(posted.filter(m => m.type === "toolbar.omnibox")).toEqual([{ type: "toolbar.omnibox", op: "focus" }]);
  } finally { await call("toolbar.hosted", { on: false, tabs: false }); }
});

it("takes Ctrl+Tab to your last tab and respects a chord already claimed by the shell", async () => {
  // Ctrl+Tab goes by recent use now, not strip order (ui/Main.recentTabs.test.ts covers the list itself).
  await call("toolbar.item", { id: "menu:newTab" });
  const last = tabs.value.activeId;
  const before = tabs.value.tabs.filter(t => !t.agent && !t.private && !t.snoozedUntil && t.id !== last).sort((a, b) => b.lastActive - a.lastActive)[0];
  const press = (init: KeyboardEventInit) => new KeyboardEvent("keydown", { key: "Tab", ctrlKey: true, cancelable: true, ...init });
  const claimed = press({});
  claimed.preventDefault();
  act(() => { window.dispatchEvent(claimed); });
  act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" })); });
  expect(tabs.value.activeId).toBe(last);
  act(() => { window.dispatchEvent(press({})); });
  act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  expect(tabs.value.activeId).toBe(before?.id);
});

it("leaves word navigation and text selection in the address field alone", () => {
  const input = must(root.querySelector(".br-bar input"));
  for (const modifiers of [{ metaKey: true }, { altKey: true }, { metaKey: true, shiftKey: true }]) {
    const event = new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true, ...modifiers });
    expect(input.dispatchEvent(event)).toBe(true);
  }
});

it.each([["MacIntel", { metaKey: true, shiftKey: true }], ["Win32", { ctrlKey: true }]] as const)(
  "opens downloads with the platform chord only on %s", async (platform, modifiers) => {
    const nav = vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    try {
      const key = (altKey: boolean) => new KeyboardEvent("keydown", { key: "j", cancelable: true, altKey, ...modifiers });
      expect(window.dispatchEvent(key(true))).toBe(true);
      act(() => { expect(window.dispatchEvent(key(false))).toBe(false); });
      await vi.waitFor(() => expect(document.querySelector('[aria-label="Downloads"]:not(button)')).toBeTruthy());
    } finally { nav.mockRestore(); }
  },
);

it("answers the address field with the same rows the in-pane field would show", async () => {
  const { rows } = await call("toolbar.suggest", { text: "" });
  expect(rows.every((r: { kind: string }) => ["history", "tab", "bookmark"].includes(r.kind))).toBe(true);
  const out = await call("toolbar.suggest", { text: "example.com" });
  expect(Array.isArray(out.rows)).toBe(true);
  expect(out.rows.some((r: any) => r.kind === "url" || r.kind === "search")).toBe(true);
  expect(out.rows.every((r: any) => !("score" in r))).toBe(true);
});

it("offers profile-local recent pages, tabs and bookmarks before typing on an existing page", async () => {
  const before = { tabs: tabs.value, history: history.value, bookmarks: bookmarks.value };
  const tab = (id: string, profile?: string) => ({
    id, title: id, url: `https://${id}.example/`, pinned: false, agent: false, private: false, profile, lastActive: 1,
  });
  const current = tab("current", "project-one"), other = tab("other", "project-one");
  try {
    act(() => {
      tabs.value = { ...tabs.value, activeId: current.id, tabs: [current, other, tab("personal"), tab("another", "project-two")] };
      history.value = ["personal", "recent", "other", "current"].map((id, i) => ({
        by: "you", title: id, url: `https://${id}.example/`, visitedAt: i, profile: i ? "project-one" : undefined,
      }));
      bookmarks.value = { folders: [], items: [{ id: "b", title: "saved", url: "https://saved.example/", folder: null, addedAt: 1 }] };
    });
    const { rows } = await call("toolbar.suggest", { text: "", tabId: current.id });
    expect(rows.map((r: { title: string }) => r.title)).toEqual(["other", "recent", "saved"]);
    expect(rows[0]).toMatchObject({ kind: "tab", tabId: other.id });
    expect(rows[1]).toMatchObject({ kind: "history" });
    expect(rows[2]).toMatchObject({ kind: "bookmark" });
    expect(await call("toolbar.suggest", { text: "", tabId: "obsolete" })).toEqual({ rows: [] });
    act(() => { tabs.value = { ...tabs.value, tabs: [{ ...current, private: true, profile: undefined }, other] }; });
    expect(await call("toolbar.suggest", { text: "", tabId: current.id })).toEqual({ rows: [] });
  } finally {
    act(() => { history.value = before.history; bookmarks.value = before.bookmarks; tabs.value = before.tabs; });
  }
});

it.each(["unchanged", "navigated", "different profile", "private", "snoozed"])("checks a picked tab at palette commit (%s)", async change => {
  const { openTab } = await import("../tabActions");
  await act(async () => {
    await openTab("https://palette-target.example/");
    await openTab("https://palette-start.example/");
  });
  const start = tabs.peek();
  const text = "@tabs palette-target";
  const row = must((await call("toolbar.suggest", { text })).rows[0]);
  expect(row.kind).toBe("tab");
  const patch = change === "navigated" ? { url: "https://elsewhere.example/" }
    : change === "different profile" ? { profile: "other" }
    : change === "private" ? { private: true }
    : change === "snoozed" ? { snoozedUntil: Date.now() + 60_000 } : {};
  try {
    act(() => { tabs.value = { ...start, tabs: start.tabs.map(t => t.id === row.tabId ? { ...t, ...patch } : t) }; });
    await call("toolbar.commit", { text, row, tabId: start.activeId });
    expect(tabs.peek().activeId).toBe(change === "unchanged" ? row.tabId : start.activeId);
  } finally { act(() => { tabs.value = start; }); }
});

it.each(["Enter", "suggestion click"] as const)("does not commit an older in-pane address after another tab becomes active (%s)", async action => {
  const { openTab, activate } = await import("../tabActions");
  const nav = vi.spyOn(await import("../pages"), "navigate").mockResolvedValue();
  const original = tabs.peek();
  const currentURL = "https://two-tabs.fixture.invalid/same";
  const oldDraft = "https://typed.fixture.invalid/old";
  const newDraft = "https://typed.fixture.invalid/new";
  const address = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Address and search"]'));
  const type = async (value: string) => act(() => {
    const field = address();
    field.focus();
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const sendEnter = (field: HTMLInputElement) => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  try {
    await call("toolbar.hosted", { on: false, tabs: false });
    let earlier = "", newer = "";
    await act(async () => { earlier = await openTab(currentURL); newer = await openTab(currentURL, { activate: false }); });
    expect(tabs.peek().activeId).toBe(earlier);
    await type(oldDraft);
    const oldField = address();
    const oldRow = must(root.querySelector<HTMLElement>('[role="option"]'));
    await act(async () => {
      const activation = activate(newer);
      expect(tabs.peek().activeId).toBe(newer);
      expect(document.activeElement === oldField).toBe(true);
      if (action === "Enter") sendEnter(oldField); else oldRow.click();
      await activation;
    });
    expect(nav).not.toHaveBeenCalled();
    expect(tabs.peek().tabs.find(tab => tab.id === newer)?.url).toBe(currentURL);

    await type(newDraft);
    await act(() => { sendEnter(address()); });
    expect(nav).toHaveBeenCalledExactlyOnceWith(newer, newDraft);
  } finally {
    nav.mockRestore();
    await act(() => { tabs.value = original; });
  }
});

it.each([
  ["reload", { key: "r", ctrlKey: true }],
  ["back", { key: "ArrowLeft", altKey: true }],
  ["forward", { key: "ArrowRight", altKey: true }],
  ["back", { key: "[", ctrlKey: true }],
  ["forward", { key: "]", ctrlKey: true }],
] as const)("sends the %s keyboard shortcut to the newly selected tab before repaint (%j)", async (action, keys) => {
  const { openTab, activate } = await import("../tabActions");
  const control = vi.spyOn(await import("../pages"), "control").mockResolvedValue();
  const original = tabs.peek();
  const send = () => {
    const event = new KeyboardEvent("keydown", { ...keys, bubbles: true, cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  };
  try {
    let earlier = "", newer = "";
    await act(async () => {
      earlier = await openTab("https://navigation.fixture.invalid/original");
      newer = await openTab("https://navigation.fixture.invalid/next", { activate: false });
    });
    expect(tabs.peek().activeId).toBe(earlier);
    await act(async () => {
      const selection = activate(newer);
      expect(tabs.peek().activeId).toBe(newer);
      send();
      await selection;
    });
    if (action === "reload") expect(reloadOrLookAgain).toHaveBeenCalledExactlyOnceWith(newer, expect.any(Function));
    else expect(control).toHaveBeenCalledExactlyOnceWith(newer, action);
  } finally {
    control.mockRestore();
    await act(() => { tabs.value = original; });
  }
});

it("Return in the band's field opens what was typed in the current tab", async () => {
  await call("toolbar.commit", { text: "https://typed.example/", row: null, alt: false, meta: false });
  expect(tabs.value.tabs.some((t) => t.url.startsWith("https://typed.example"))).toBe(true);
});

it("Shift+Return in the band's field searches what was typed even when it looks like an address", async () => {
  await call("toolbar.commit", { text: "typed-shift.example", row: null, alt: false, meta: false, shift: true });
  expect(tabs.value.tabs.some((t) => t.url === searchUrl("typed-shift.example", searchChoice.value))).toBe(true);
  expect(tabs.value.tabs.some((t) => t.url.startsWith("https://typed-shift.example"))).toBe(false);
});

it("Paste and go from the band opens a pasted address, and searches pasted words, in the current tab", async () => {
  const { openTab } = await import("../tabActions");
  let id = "";
  await act(async () => { id = await openTab("https://paste-start.invalid/"); });
  expect(await call("toolbar.paste", { text: "  https://pasted.example/page \n", tabId: id })).toEqual({ ok: true });
  expect(tabs.value.tabs.find((t) => t.id === id)?.url).toBe("https://pasted.example/page");
  expect(await call("toolbar.paste", { text: "mini roadmap notes", tabId: id })).toEqual({ ok: true });
  expect(tabs.value.tabs.find((t) => t.id === id)?.url).toBe(searchUrl("mini roadmap notes", searchChoice.value));
});

it.each([
  ["has nothing but spaces", "  \n ", "The clipboard has no text to open."],
  ["is huge", "x".repeat(PASTE_MAX + 1), "The clipboard has too much text to open or search."],
])("Paste and go from the band opens nothing and says so when the clipboard %s", async (_what, text, words) => {
  const before = tabs.value.tabs.map((t) => t.url);
  expect(await call("toolbar.paste", { text })).toEqual({ ok: false });
  expect(tabs.value.tabs.map((t) => t.url)).toEqual(before);
  expect(toasts.value.some((t) => t.text === words)).toBe(true);
});

it("Paste and go from the band does nothing when the tab it was pressed on is no longer current, or the text is not a string", async () => {
  const before = tabs.value.tabs.map((t) => t.url);
  expect(await call("toolbar.paste", { text: "https://stale.example/", tabId: "gone" })).toEqual({ ok: false });
  expect(await call("toolbar.paste", { text: 42 })).toEqual({ ok: false });
  expect(await call("toolbar.paste", {})).toEqual({ ok: false });
  expect(tabs.value.tabs.map((t) => t.url)).toEqual(before);
});

it("⌘L opens the band's field while it carries the bar, the pane's own otherwise", async () => {
  const cmd = () => act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", ctrlKey: true })); await new Promise((r) => setTimeout(r, 30)); });
  await cmd();
  expect(posted.some((m) => m.type === "toolbar.omnibox")).toBe(false);
  await call("toolbar.hosted", { on: true, tabs: false });
  await cmd();
  expect(posted.filter((m) => m.type === "toolbar.omnibox")).toEqual([{ type: "toolbar.omnibox", op: "focus" }]);
});

it("Ctrl/⌘+Shift+L is the shell's Look panel, not the address field", async () => {
  await call("toolbar.hosted", { on: true, tabs: false });
  for (const init of [{ ctrlKey: true }, { metaKey: true }]) {
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "L", code: "KeyL", shiftKey: true, ...init })); await new Promise((r) => setTimeout(r, 30)); });
  }
  expect(posted.some((m) => m.type === "toolbar.omnibox")).toBe(false);
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", ctrlKey: true })); await new Promise((r) => setTimeout(r, 30)); });
  expect(posted.filter((m) => m.type === "toolbar.omnibox")).toHaveLength(1); // plain Ctrl+L still focuses it
});

it("publishes its state for the band once it is ready, and takes it back when it goes", async () => {
  // (Outside the shell the app is standalone and publishes nothing; the message shape is covered by core/toolbar.test.ts.)
  render(null, root);
  expect(posted.some((m) => m.type === "toolbar.state" && m.state === null)).toBe(true);
});

it.each([
  ["capability_not_granted", "Browser can’t access saved logins."],
  ["temporary_failure", "Couldn’t check saved logins. Reopen Site information to try again."],
] as const)("does not call the Site information login list empty on %s", async (code, notice) => {
  const { pages } = await import("../pages");
  await call("toolbar.commit", { text: "https://login-fixture.invalid/", row: null, alt: false, meta: false });
  const id = must(tabs.value.activeId);
  const previous = pages.peek();
  const list = vi.spyOn(mini.vault, "list")
    .mockRejectedValueOnce(Object.assign(new Error("Fixture read problem"), { code }))
    .mockResolvedValueOnce([]);
  const fill = vi.spyOn(mini.vault, "fill").mockResolvedValue(undefined);
  const popup = () => document.querySelector('[role="menu"][aria-label="Site information"]');
  const dismiss = () => act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  try {
    await act(() => { pages.value = { ...previous, [id]: { ...previous[id], wvId: "fixture-only" } }; });
    await call("toolbar.item", { id: "site" });
    await vi.waitFor(() => expect(list).toHaveBeenCalledExactlyOnceWith({ site: "login-fixture.invalid" }));
    await vi.waitFor(() => expect(popup()?.querySelector('[role="alert"]')?.textContent).toBe(notice));
    expect(must(popup()).textContent).not.toContain("No saved login");
    expect(fill).not.toHaveBeenCalled();

    // A fresh panel is a fresh list check; a confirmed empty reply adds no Saved logins section at all.
    await dismiss();
    expect(popup()).toBeNull();
    await call("toolbar.item", { id: "site" });
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(must(popup()).textContent).not.toContain("Saved logins");
    expect(popup()?.querySelector('[role="alert"]')).toBeNull();
    expect(fill).not.toHaveBeenCalled();
  } finally { await dismiss(); list.mockRestore(); fill.mockRestore(); pages.value = previous; }
});

it("says at once in Site information why a saved login was not filled", async () => {
  const { pages } = await import("../pages");
  await call("toolbar.commit", { text: "https://login-fixture.invalid/", row: null, alt: false, meta: false });
  const id = must(tabs.value.activeId);
  const previous = pages.peek();
  const list = vi.spyOn(mini.vault, "list").mockResolvedValue([{ id: "7", title: "Fixture login" }] as never);
  const fill = vi.spyOn(mini.vault, "fill").mockRejectedValue(new Error("The sign-in form is gone."));
  const popup = () => document.querySelector('[role="menu"][aria-label="Site information"]');
  try {
    await act(() => { pages.value = { ...previous, [id]: { ...previous[id], wvId: "fixture-only" } }; });
    await call("toolbar.item", { id: "site" });
    const row = () => [...(popup()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])].find((r) => r.textContent?.includes("Fixture login"));
    await vi.waitFor(() => expect(row()).toBeTruthy());
    await act(async () => { must(row()).click(); });
    await vi.waitFor(() => expect(popup()?.querySelector('[role="alert"]')?.textContent).toBe("The sign-in form is gone."));
  } finally {
    await act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    list.mockRestore(); fill.mockRestore(); pages.value = previous;
  }
});

it("Site information says it waits while Vault asks to list (CR SEC2), and asks nothing when Vault's status says it is empty", async () => {
  const { pages } = await import("../pages");
  await call("toolbar.commit", { text: "https://login-fixture.invalid/", row: null, alt: false, meta: false });
  const id = must(tabs.value.activeId);
  const previous = pages.peek();
  let listed: (v: { id: string; title: string }[]) => void = () => {};
  const status = vi.spyOn(mini.vault, "status").mockResolvedValue({ locked: false, count: 1 });
  const list = vi.spyOn(mini.vault, "list").mockReturnValueOnce(new Promise((r) => { listed = r; }));
  const popup = () => document.querySelector('[role="menu"][aria-label="Site information"]');
  const waiting = () => popup()?.querySelector('[role="status"][aria-live="polite"]')?.textContent;
  const dismiss = () => act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  try {
    await act(() => { pages.value = { ...previous, [id]: { ...previous[id], wvId: "fixture-only" } }; });
    await call("toolbar.item", { id: "site" });
    await vi.waitFor(() => expect(waiting()).toBe("Looking in Vault. Waiting for your approval…"));
    await act(async () => { listed([]); await new Promise((r) => setTimeout(r, 30)); });
    expect(must(popup()).textContent).not.toContain("Saved logins");

    // A denied list is said plainly.
    await dismiss();
    list.mockRejectedValueOnce(Object.assign(new Error("The request was denied."), { code: "request_denied" }));
    await call("toolbar.item", { id: "site" });
    await vi.waitFor(() => expect(popup()?.querySelector('[role="alert"]')?.textContent).toBe("The request to use Vault was declined, so Vault didn’t share saved logins."));

    // An empty (or locked) vault is not listed: nobody is asked.
    await dismiss();
    status.mockResolvedValue({ locked: false, count: 0 });
    await call("toolbar.item", { id: "site" });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(list).toHaveBeenCalledTimes(2);
    expect(must(popup()).textContent).not.toContain("Saved logins");
  } finally { await dismiss(); list.mockRestore(); status.mockRestore(); pages.value = previous; }
});

it.each(["held Escape", "legacy composing Escape"] as const)("keeps Peek open after closing Find and receiving %s", async key => {
  const { openTab } = await import("../tabActions");
  const { peekLink } = await import("../peekLink");
  let source = "";
  await act(async () => {
    source = await openTab("https://peek-source.fixture.invalid/");
    await peekLink(source, "https://peek-target.fixture.invalid/");
  });
  const preview = must(tabs.peek().activeId);
  expect(preview).not.toBe(source);
  await call("toolbar.item", { id: "menu:find" });
  const find = () => root.querySelector<HTMLInputElement>('input[aria-label="Find in page"]');
  const escapeKey = (options: KeyboardEventInit = {}) => new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...options });
  await act(() => { must(find()).dispatchEvent(escapeKey()); });
  expect(find()).toBeNull();
  expect(tabs.peek().activeId).toBe(preview);

  const held = escapeKey({ repeat: key === "held Escape" });
  if (key === "legacy composing Escape") Object.defineProperty(held, "keyCode", { value: 229 });
  await act(() => { window.dispatchEvent(held); });
  expect(tabs.peek().activeId).toBe(preview);
  expect(root.querySelector('[aria-label="Temporary link tab"]')).not.toBeNull();
  await act(() => { window.dispatchEvent(escapeKey()); });
  expect(tabs.peek().activeId).toBe(source);
  expect(root.querySelector('[aria-label="Temporary link tab"]')).toBeNull();
});

it.each([
  ["Try again", "tab navigated"],
  ["Try again", "another tab selected"],
  ["Open in Built-in", "failed load replaced"],
] as const)("keeps %s tied to the failed document that produced the card (%s)", async (label, changed) => {
  const { openTab } = await import("../tabActions");
  const { pages } = await import("../pages");
  let id = "", other = "";
  await act(async () => {
    id = await openTab("https://failed-page.fixture.invalid/current");
    other = await openTab("https://other-page.fixture.invalid/", { activate: false });
  });
  const failed = { failed: "Synthetic page could not load.", failedEngine: "chromium", loading: false, loadStart: 1 };
  retryPage.mockClear();
  useBuiltIn.mockClear();
  const action = () => must([...root.querySelectorAll("button")].find(button => button.textContent?.trim() === label));
  const savedPages = pages.peek();
  try {
    await act(() => { pages.value = { ...pages.peek(), [id]: failed }; });
    const stale = action();
    await act(() => {
      const before = tabs.peek();
      if (changed === "tab navigated") tabs.value = { ...before, tabs: before.tabs.map(tab => tab.id === id ? { ...tab, url: "https://failed-page.fixture.invalid/new" } : tab) };
      else if (changed === "another tab selected") tabs.value = { ...before, activeId: other };
      else pages.value = { ...pages.peek(), [id]: { loading: false, loadStart: 2, loadCompletion: 2 } };
      stale.click();
    });
    expect(retryPage).not.toHaveBeenCalled();
    expect(useBuiltIn).not.toHaveBeenCalled();
    const current = must(tabs.peek().activeId);
    await act(() => { pages.value = { ...pages.peek(), [current]: { ...failed, loadStart: 3 } }; });
    await act(() => { action().click(); });
    expect(label === "Try again" ? retryPage : useBuiltIn).toHaveBeenCalledExactlyOnceWith(current);
  } finally { pages.value = savedPages; }
});

it.each(["repeat Built-in", "competing Retry"] as const)(
  "does not queue a second recovery from the same failed Browser page (%s)", async action => {
    const { openTab } = await import("../tabActions");
    const { pages } = await import("../pages");
    let id = "";
    await act(async () => { id = await openTab("https://failed-page.fixture.invalid/recover-once"); });
    const original = pages.peek();
    const failed = { failed: "Synthetic engine failure.", failedEngine: "chromium", loading: false, loadStart: 1 };
    const button = (text: string) => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text));
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    useBuiltIn.mockClear().mockReturnValueOnce(pending);
    retryPage.mockClear();
    try {
      await act(() => { pages.value = { ...original, [id]: failed }; });
      const builtin = button("Open in Built-in");
      const retry = button("Try again");
      await act(() => { builtin.click(); (action === "repeat Built-in" ? builtin : retry).click(); });
      expect(useBuiltIn).toHaveBeenCalledExactlyOnceWith(id);
      expect(retryPage).not.toHaveBeenCalled();

      // A new failed document in this tab is independent, even while the previous operation waits.
      await act(() => { pages.value = { ...pages.peek(), [id]: { ...failed, loadStart: 2 } }; });
      await act(() => { button("Try again").click(); });
      expect(retryPage).toHaveBeenCalledExactlyOnceWith(id);

      await act(async () => { finish(); await pending; });
      // Another deliberate attempt is possible after the same failure's operation really settled.
      await act(() => { button("Open in Built-in").click(); });
      expect(useBuiltIn).toHaveBeenCalledTimes(2);
    } finally { finish(); pages.value = original; }
  },
);

it.each([
  ["Try again", "different tab"],
  ["Open in Built-in", "new same-address visit"],
  ["Try again", "same failed visit"],
  ["Open in Built-in", "same failed visit"],
] as const)("only shows a delayed %s refusal on its own failed visit (%s)", async (label, changed) => {
  const { openTab } = await import("../tabActions");
  const { pages } = await import("../pages");
  let id = "", other = "";
  await act(async () => {
    id = await openTab("https://failed-page.fixture.invalid/recovery-feedback");
    other = await openTab("https://other-page.fixture.invalid/", { activate: false });
  });
  const old = pages.peek();
  const failure = { failed: "Synthetic first failure.", failedEngine: "chromium", loading: false, loadStart: 1 };
  const issue = "Could not complete the previous fake recovery.";
  let fail!: (e: Error) => void;
  const held = new Promise<void>((_, reject) => { fail = reject; });
  const run = label === "Try again" ? retryPage : useBuiltIn;
  run.mockClear().mockReturnValueOnce(held);
  const button = () => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label));
  try {
    await act(() => { pages.value = { ...old, [id]: failure }; });
    await act(() => button().click());
    expect(run).toHaveBeenCalledExactlyOnceWith(id);
    await act(async () => {
      if (changed === "different tab") tabs.value = { ...tabs.peek(), activeId: other };
      if (changed === "new same-address visit") pages.value = { ...pages.peek(), [id]: { ...failure, loadStart: 2 } };
      fail(new Error(issue));
      await held.catch(() => {});
    });
    if (changed === "same failed visit") {
      expect(root.textContent).toContain(issue);
      await act(() => button().click());
      expect(run.mock.calls).toEqual([[id], [id]]);
    } else {
      expect(root.textContent).not.toContain(issue);
      expect(run).toHaveBeenCalledTimes(1);
    }
  } finally {
    fail(new Error(issue));
    pages.value = old;
  }
});

it("does not find after the user closes Find during the debounce delay", async () => {
  await call("toolbar.commit", { text: "https://fixture.example/", row: null, alt: false, meta: false });
  await call("toolbar.item", { id: "menu:find" });
  const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Find in page"]'));
  expect(input).toBeTruthy();
  findIn.mockClear();
  await act(async () => {
    input.value = "obsolete fixture search";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    must(root.querySelector<HTMLButtonElement>('[aria-label="Close find"]')).click();
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 220)); });
  expect(root.querySelector('input[aria-label="Find in page"]')).toBeNull();
  expect(findIn.mock.calls.map((args: unknown[]) => args[1])).toEqual([""]);
});

it("announces an unavailable Find search and clears the alert after retry", async () => {
  await call("toolbar.commit", { text: "https://find-notice.invalid/", row: null, alt: false, meta: false });
  await call("toolbar.item", { id: "menu:find" });
  const field = must(root.querySelector<HTMLInputElement>('input[aria-label="Find in page"]'));
  const alert = () => root.querySelector('.find-bar [role="alert"]');
  const announce = alert();
  const message = "The fixture engine could not search this page.";
  findIn.mockClear();
  findIn.mockRejectedValueOnce(new Error(message));
  await act(() => {
    field.value = "fixture passage";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const enter = () => act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await enter();
  await vi.waitFor(() => expect(root.querySelector(".find-msg")?.textContent).toBe(message));
  expect(alert()?.textContent ?? "").toBe(message);
  expect(alert()).toBe(announce);
  expect(field.value).toBe("fixture passage");
  expect(root.querySelector(".find-count")?.textContent).toBe("");

  await enter();
  await vi.waitFor(() => expect(root.querySelector(".find-count")?.textContent).toBe("1 of 2"));
  expect(alert()).toBe(announce);
  expect(alert()?.textContent).toBe("");
  expect(findIn.mock.calls.map((args: unknown[]) => args[1])).toEqual(["fixture passage", "fixture passage"]);
});

it.each(["Enter", "Shift+Enter", "Next match"] as const)("uses only the current Browser Find query before repaint (%s)", async (command) => {
  await call("toolbar.commit", { text: "https://find-current.fixture.invalid/", row: null, alt: false, meta: false });
  await call("toolbar.item", { id: "menu:find" });
  const field = must(root.querySelector<HTMLInputElement>('input[aria-label="Find in page"]'));
  const change = (text: string) => {
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const enter = (shiftKey = false) => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, shiftKey }));
  await act(() => { change("previous fixture query"); });
  await act(() => { enter(); });
  await vi.waitFor(() => expect(root.querySelector(".find-count")?.textContent).toBe("1 of 2"));
  const next = must(root.querySelector<HTMLButtonElement>('[aria-label="Next match"]'));
  expect(next.disabled).toBe(false);
  findIn.mockClear();
  await act(() => {
    change("current fixture query");
    if (command === "Next match") next.click();
    else enter(command === "Shift+Enter");
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 175)); });
  expect(findIn.mock.calls.map((args: unknown[]) => args.slice(1))).toEqual([["current fixture query", command === "Shift+Enter"]]);
  expect(field.value).toBe("current fixture query");
  expect(root.querySelector(".find-count")?.textContent).toBe("1 of 2");
});

it("ignores a late Find error and runs a new query once when Enter beats debounce", async () => {
  await call("toolbar.commit", { text: "https://fixture.example/", row: null, alt: false, meta: false });
  await call("toolbar.item", { id: "menu:find" });
  const field = must(root.querySelector<HTMLInputElement>('input[aria-label="Find in page"]'));
  findIn.mockClear();
  let reject!: (reason: Error) => void;
  findIn.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
  const type = (value: string) => act(async () => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const enter = () => act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await type("old fixture");
  await enter();
  await type("new fixture");
  expect(root.querySelector(".find-count")?.textContent).toBe("Searching…");
  await act(async () => { reject(new Error("Obsolete fixture error")); });
  expect(root.textContent).not.toContain("Obsolete fixture error");
  await enter();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 220)); });
  expect(findIn.mock.calls.map((args: unknown[]) => args[1])).toEqual(["old fixture", "new fixture"]);
  expect(root.querySelector(".find-count")?.textContent).toBe("1 of 2");
});

it.each(["address bar", "page body"] as const)("preserves deliberate focus and still paints a held Find result (%s)", async (where) => {
  await call("toolbar.hosted", { on: false, tabs: false });
  await call("toolbar.commit", { text: "https://find-focus.invalid/", row: null, alt: false, meta: false });
  await call("toolbar.item", { id: "menu:find" });
  const field = must(root.querySelector<HTMLInputElement>('input[aria-label="Find in page"]'));
  const address = must(root.querySelector<HTMLInputElement>('input[aria-label="Address and search"]'));
  findIn.mockClear();
  let finish!: (value: { count: number; index: number }) => void;
  findIn.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => {
    field.focus();
    field.value = "fixture passage";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(findIn).toHaveBeenCalledTimes(1);
  await act(() => { if (where === "address bar") address.focus(); else field.blur(); });
  expect(document.activeElement).toBe(where === "address bar" ? address : document.body);
  await act(async () => { finish({ count: 7, index: 1 }); });
  expect(root.querySelector(".find-count")?.textContent).toBe("1 of 7");
  expect(document.activeElement).toBe(where === "address bar" ? address : field);
});

it("closes Find when switching tabs and never carries the old search into the next tab", async () => {
  await call("toolbar.commit", { text: "https://fixture.example/", row: null, alt: false, meta: false });
  await call("toolbar.item", { id: "menu:find" });
  findIn.mockClear();
  let finish!: (value: { count: number; index: number }) => void;
  findIn.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const field = must(root.querySelector<HTMLInputElement>('input[aria-label="Find in page"]'));
  await act(async () => {
    field.value = "from the original tab";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  const [original] = findIn.mock.calls[0] as unknown[];
  await call("toolbar.item", { id: "menu:newTab" });
  expect(root.querySelector('input[aria-label="Find in page"]')).toBeNull();
  await act(async () => { finish({ count: 7, index: 1 }); });
  expect(root.querySelector(".find-count")).toBeNull();
  expect(findIn.mock.calls.map((args: unknown[]) => args.slice(0, 2))).toEqual([[original, "from the original tab"], [original, ""]]);
});

it("closes the old search when the same tab reloads at the same address", async () => {
  const { pages } = await import("../pages");
  await call("toolbar.commit", { text: "https://fixture.example/", row: null, alt: false, meta: false });
  const id = must(tabs.value.activeId);
  const previousPages = pages.peek();
  const loaded = { loading: false, loadCompletion: 6 };
  await act(async () => { pages.value = { ...previousPages, [id]: loaded }; });
  await call("toolbar.item", { id: "menu:find" });
  findIn.mockClear();
  let finish: (value: { count: number; index: number }) => void = () => {};
  findIn.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const field = must(root.querySelector<HTMLInputElement>('input[aria-label="Find in page"]'));
  try {
    await act(async () => {
      field.value = "old document";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(findIn).toHaveBeenCalledWith(id, "old document", false);
    await act(async () => {
      pages.value = { ...pages.peek(), [id]: { ...loaded, loadCompletion: 7 } };
      finish({ count: 7, index: 1 });
    });
    expect(tabs.value.activeId).toBe(id);
    expect(root.querySelector('input[aria-label="Find in page"]')).toBeNull();
    expect(root.textContent).not.toContain("1 of 7");
    expect(findIn).toHaveBeenCalledTimes(1); // Clearing old UI need not run anything on the new page.
  } finally { finish({ count: 0, index: 0 }); pages.value = previousPages; }
});

it("does not save a new bookmark to a folder another Browser view removed", async () => {
  const key = "browser.bookmarks";
  const original = await mini.kv.get(key);
  const removed = { id: "removed-fixture-folder", name: "Travel" };
  const current = { id: "current-fixture-folder", name: "Travel" };
  try {
    bookmarks.value = { folders: [removed], items: [] };
    await mini.kv.set(key, bookmarks.value);
    await call("toolbar.commit", { text: "https://bookmark-fixture.example/", row: null, alt: false, meta: false });
    const dialog = () => root.querySelector('[role="dialog"][aria-label="Add bookmark"]')!;
    const save = () => must([...dialog().querySelectorAll("button")].find(b => b.textContent?.trim() === "Save"));
    const choose = (id: string) => act(() => {
      const select = must(dialog().querySelector("select"));
      select.value = id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, cancelable: true })); });
    const name = must(dialog().querySelector("input"));
    await act(() => { name.value = "Reviewed directions"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    await choose(removed.id);
    const latest = { folders: [current], items: [] };
    await mini.kv.set(key, latest); // Other view replaced the folder, but has the same display name.
    await act(async () => { save().click(); });
    await vi.waitFor(() => expect(!dialog() || !!dialog().querySelector('[role="alert"]')).toBe(true));
    expect(await mini.kv.get(key)).toEqual(latest);
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("Choose a current folder");
    expect(name.value).toBe("Reviewed directions");
    expect(save().disabled).toBe(true);

    await choose(current.id);
    await act(async () => { save().click(); });
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(await mini.kv.get(key)).toEqual({ folders: [current], items: [
      expect.objectContaining({ title: "Reviewed directions", folder: current.id, url: "https://bookmark-fixture.example/" }),
    ] });
  } finally {
    if (original === undefined) await mini.kv.delete(key);
    else await mini.kv.set(key, original);
    bookmarks.value = { folders: [], items: [] };
  }
});

it("the star files a page in a new folder, or in the one that has the name already", async () => {
  const key = "browser.bookmarks";
  const original = await mini.kv.get(key);
  try {
    bookmarks.value = { folders: [], items: [] };
    await mini.kv.set(key, bookmarks.value);
    const star = async (url: string, folder: string) => {
      await call("toolbar.commit", { text: url, row: null, alt: false, meta: false });
      await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, cancelable: true })); });
      const dialog = () => root.querySelector('[role="dialog"][aria-label="Add bookmark"]');
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      const select = must(dialog()?.querySelector("select"));
      await act(() => { select.value = must([...select.options].find((o) => o.textContent === "New folder…")).value; select.dispatchEvent(new Event("change", { bubbles: true })); });
      const field = must(dialog()?.querySelectorAll("input")[1]);
      await act(() => { field.value = folder; field.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(async () => { must([...must(dialog()).querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save")).click(); });
      await vi.waitFor(() => expect(dialog()).toBeNull());
    };
    await star("https://ferry.fixture.example/", "Islands");
    await star("https://hotel.fixture.example/", "islands");
    const saved = await mini.kv.get(key) as { folders: { id: string; name: string }[]; items: { url: string; folder: string }[] };
    expect(saved.folders.map((f) => f.name)).toEqual(["Islands"]);
    expect(saved.items.map((b) => [b.url, b.folder])).toEqual([["https://ferry.fixture.example/", saved.folders[0]?.id], ["https://hotel.fixture.example/", saved.folders[0]?.id]]);
  } finally {
    if (original === undefined) await mini.kv.delete(key);
    else await mini.kv.set(key, original);
    bookmarks.value = { folders: [], items: [] };
  }
});

it("retains the Add Bookmark draft when another view saves that page first", async () => {
  const key = "browser.bookmarks";
  const original = await mini.kv.get(key);
  const folder = { id: "other-view", name: "Reading list" };
  const url = "https://bookmark-add.fixture.invalid/page";
  const dialog = (label = "Add bookmark") => root.querySelector(`[role="dialog"][aria-label="${label}"]`);
  const open = () => call("toolbar.item", { id: "bookmark" });
  const press = (label: string, panel = "Add bookmark") => act(async () => {
    must([...must(dialog(panel)).querySelectorAll("button")].find(b => b.textContent?.trim() === label)).click();
  });
  try {
    bookmarks.value = { folders: [folder], items: [] };
    await mini.kv.set(key, bookmarks.value);
    await call("toolbar.commit", { text: url, row: null, alt: false, meta: false });
    await open();
    const name = must(must(dialog()).querySelector("input"));
    await act(() => {
      name.value = "My unsaved title";
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const saved = { id: "saved-elsewhere", url: `${url}/`, title: "Teammate’s title", folder: folder.id, addedAt: 1 };
    const latest = { folders: [folder], items: [saved] };
    await mini.kv.set(key, latest);

    await press("Save");
    await vi.waitFor(() => expect(!dialog() || !!dialog()?.querySelector('[role="alert"]')).toBe(true));
    expect(await mini.kv.get(key)).toEqual(latest);
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("Reopen the bookmark dialog");
    expect(name.value).toBe("My unsaved title");

    await press("Cancel");
    await open();
    const edit = must(dialog("Edit bookmark"));
    expect(must(edit.querySelector("input")).value).toBe(saved.title);
    expect(must(edit.querySelector("select")).value).toBe(saved.folder);
  } finally {
    if (original === undefined) await mini.kv.delete(key);
    else await mini.kv.set(key, original);
    bookmarks.value = { folders: [], items: [] };
  }
});

it.each(["Add bookmark", "Edit bookmark"] as const)("keeps the %s draft without saving after a project switch", async kind => {
  const key = "browser.bookmarks";
  const original = await mini.kv.get(key);
  const context = mini.context;
  const url = "https://bookmarks.fixture.invalid/reading";
  const before = { folders: [], items: kind === "Add bookmark" ? [] : [
    { id: "scope-bookmark", title: "Original title", url, folder: null, addedAt: 1 },
  ] };
  const scope = vi.spyOn(mini, "context", "get").mockReturnValue(context);
  const dialog = () => root.querySelector(`[role="dialog"][aria-label="${kind}"]`);
  const press = (label: string) => act(() => must([...must(dialog()).querySelectorAll("button")].find(b => b.textContent?.trim() === label)).click());
  const draft = "Review tomorrow";
  try {
    bookmarks.value = before;
    await mini.kv.set(key, before);
    await call("toolbar.commit", { text: url, row: null, alt: false, meta: false });
    await call("toolbar.item", { id: "bookmark" });
    const name = must(must(dialog()).querySelector("input"));
    await act(() => { name.value = draft; name.dispatchEvent(new Event("input", { bubbles: true })); });

    scope.mockReturnValue({ ...context, project: "other-fixture-project" });
    await press("Save");
    await vi.waitFor(() => expect(!dialog() || !!dialog()?.querySelector('[role="alert"]')).toBe(true));
    expect(await mini.kv.get(key)).toEqual(before);
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("Reopen the bookmark dialog");
    expect(name.value).toBe(draft);

    await press("Cancel");
    await call("toolbar.item", { id: "bookmark" });
    const fresh = must(must(dialog()).querySelector("input"));
    await act(() => { fresh.value = draft; fresh.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Save");
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(await mini.kv.get(key)).toMatchObject({ items: [{ title: draft, url }] });
  } finally {
    scope.mockRestore();
    if (original === undefined) await mini.kv.delete(key);
    else await mini.kv.set(key, original);
    bookmarks.value = { folders: [], items: [] };
  }
});

it.each(["renamed", "moved", "removed"] as const)("keeps an Edit Bookmark draft when the saved item was %s elsewhere", async change => {
  const key = "browser.bookmarks";
  const original = await mini.kv.get(key);
  const url = "https://bookmark-conflict.fixture.invalid/page";
  const earlier = { id: "fixture-bookmark", title: "Original title", url, folder: "first", addedAt: 1 };
  const folders = [{ id: "first", name: "First" }, { id: "second", name: "Second" }];
  const openEditor = () => call("toolbar.item", { id: "bookmark" });
  const dialog = (label = "Edit bookmark") => root.querySelector(`[role="dialog"][aria-label="${label}"]`);
  const press = (label: string, panel = "Edit bookmark") => act(async () => {
    must([...must(dialog(panel)).querySelectorAll("button")].find(button => button.textContent?.trim() === label)).click();
  });
  try {
    bookmarks.value = { folders, items: [earlier] };
    await mini.kv.set(key, bookmarks.value);
    await call("toolbar.commit", { text: url, row: null, alt: false, meta: false });
    await openEditor();
    const name = must(must(dialog()).querySelector("input"));
    await act(() => { name.value = "Unapplied fixture name"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    const saved = change === "removed" ? [] : [{ ...earlier, ...(change === "renamed" ? { title: "Other view title" } : { folder: "second" }) }];
    const latest = { folders, items: saved };
    await mini.kv.set(key, latest);

    await press("Save");
    await vi.waitFor(() => expect(!dialog() || !!dialog()?.querySelector('[role="alert"]')).toBe(true));
    expect(await mini.kv.get(key)).toEqual(latest);
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("Reopen the bookmark dialog");
    expect(name.value).toBe("Unapplied fixture name");

    await press("Cancel");
    await openEditor();
    const panel = saved.length ? "Edit bookmark" : "Add bookmark";
    const fresh = must(must(dialog(panel)).querySelector("input"));
    if (saved.length) expect(fresh.value).toBe(saved[0]?.title);
    await act(() => { fresh.value = "Reviewed fixture name"; fresh.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Save", panel);
    await vi.waitFor(() => expect(dialog(panel)).toBeNull());
    expect(await mini.kv.get(key)).toEqual({ folders, items: [
      expect.objectContaining({ title: "Reviewed fixture name", folder: saved[0]?.folder ?? null, url }),
    ] });
  } finally {
    if (original === undefined) await mini.kv.delete(key);
    else await mini.kv.set(key, original);
    bookmarks.value = { folders: [], items: [] };
  }
});

it("the band's Look again does what the bar's own Look again does; its plain Reload only reloads", async () => {
  await call("toolbar.commit", { text: "https://look-again.example/", row: null, alt: false, meta: false });
  await call("toolbar.item", { id: "reload" });
  expect(reloadOrLookAgain).not.toHaveBeenCalled();
  await call("toolbar.item", { id: "lookAgain" });
  expect(reloadOrLookAgain).toHaveBeenCalledTimes(1);
  const [tabId, , plain] = must(reloadOrLookAgain.mock.calls[0]);
  expect(tabId).toBe(tabs.value.activeId);
  expect(plain).toBeUndefined();
});

it("while the band carries the bar, what a Look again found is said in a toast, since the chip stepped aside with the bar", async () => {
  await call("toolbar.commit", { text: "https://look-again.example/", row: null, alt: false, meta: false });
  const tabId = must(tabs.value.activeId);
  look.found = { tabId, url: "https://look-again.example/", since: Date.now() - 60_000, state: "same", seq: 7 };
  await call("toolbar.hosted", { on: false, tabs: false });
  expect(toasts.value.some((t) => t.text.startsWith("No text changes to show since"))).toBe(false); // the bar's own chip says it
  await call("toolbar.hosted", { on: true, tabs: false });
  expect(toasts.value.filter((t) => t.text.startsWith("No text changes to show since"))).toHaveLength(1);
  look.found = { ...look.found, state: "reading", seq: 8 };
  await call("toolbar.hosted", { on: true, tabs: true });
  expect(toasts.value.some((t) => t.text === "Looking again…")).toBe(false);
});

it("the band's change chip opens and closes the same diff panel the bar's own chip does", async () => {
  // (The chip's state for the band is covered by core/toolbar.test.ts: outside the shell the app is standalone and publishes nothing.)
  const { changeNotes, changePanel } = await import("../lookAgain");
  const { normalisePageUrl } = await import("../core/lookAgain");
  const { settings } = await import("../state");
  const before = settings.value;
  try {
    await call("toolbar.commit", { text: "https://look-again.example/", row: null, alt: false, meta: false });
    const tabId = must(tabs.value.activeId);
    await act(async () => {
      settings.value = { ...before, labsLookAgain: true };
      changeNotes.value = { [tabId]: { url: must(normalisePageUrl("https://look-again.example/")), since: Date.now() - 86_400_000 * 3, at: Date.now(), added: 2, removed: 1, changed: 0, entries: [{ kind: "added", text: "A new paragraph about the fares." }], seen: false } };
      await new Promise((r) => setTimeout(r, 30));
    });
    await call("toolbar.hosted", { on: true, tabs: false });
    expect(root.querySelector(".la-chip")).toBeNull(); // the bar's own chip stepped aside with the bar
    await call("toolbar.item", { id: "lookAgainChanges" });
    expect(changePanel.value).toBe(tabId);
    expect(changeNotes.value[tabId]?.seen).toBe(true); // opening is what counts as seeing them
    expect(root.querySelector(".la-panel")).not.toBeNull();
    await call("toolbar.item", { id: "lookAgainChanges" });
    expect(changePanel.value).toBeNull();
    expect(root.querySelector(".la-panel")).toBeNull();
  } finally {
    await act(async () => { changeNotes.value = {}; changePanel.value = null; settings.value = before; });
  }
});

it("the band's How Mini browses item opens the engine menu, which names this tab's engine, whatever was saved for the old lens", async () => {
  const { settings } = await import("../state");
  const before = settings.value;
  try {
    await call("toolbar.commit", { text: "https://lens.example/", row: null, alt: false, meta: false });
    await act(async () => { settings.value = { ...before, labsLens: true } as typeof before; await new Promise((r) => setTimeout(r, 30)); });
    await call("toolbar.item", { id: "engine" });
    expect(document.querySelector('[data-testid="lens-panel"]')).toBeNull();
    expect(document.body.textContent).toContain("This tab · Built-in");
  } finally {
    await act(async () => { settings.value = before; });
  }
});

it("rejects a hosted address command from a previous tab, even if both tabs are blank", async () => {
  await call("toolbar.item", { id: "menu:newTab" });
  const first = must(tabs.value.activeId);
  await call("toolbar.item", { id: "menu:newTab" });
  const second = must(tabs.value.activeId);
  expect(second).not.toBe(first);
  const before = tabs.value.tabs.find(tab => tab.id === second)?.url;
  expect(before).toBe(tabs.value.tabs.find(tab => tab.id === first)?.url);
  const request = { text: "https://fixture.example/obsolete-draft", row: null, alt: false, meta: false };
  expect(await call("toolbar.commit", { ...request, tabId: first })).toEqual({ ok: false });
  expect(tabs.value.tabs.find(tab => tab.id === second)?.url).toBe(before);
  expect(await call("toolbar.commit", { ...request, text: "https://fixture.example/chosen", tabId: second })).toEqual({ ok: true });
  expect(tabs.value.tabs.find(tab => tab.id === second)?.url).toBe("https://fixture.example/chosen");
});

it("does not redirect an accepted hosted address command after its local lookup waits across a tab switch", async () => {
  const bar = await import("../lookAgainBar");
  await call("toolbar.item", { id: "menu:newTab" });
  const first = must(tabs.value.activeId);
  const original = bar.bandRowChanges;
  let finish!: (rows: Awaited<ReturnType<typeof original>>) => void;
  const lookup = vi.spyOn(bar, "bandRowChanges").mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  try {
    const commit = must(handlers.get("toolbar.commit"));
    const abandoned = "https://fixture.example/from-first";
    let command: Promise<unknown> | undefined;
    await act(() => {
      command = commit({ text: abandoned, row: { kind: "url", url: abandoned }, tabId: first });
    });
    expect(finish).toBeTypeOf("function");
    await call("toolbar.item", { id: "menu:newTab" });
    const second = must(tabs.value.activeId);
    expect(second).not.toBe(first);
    const before = tabs.value.tabs.map(tab => [tab.id, tab.url]);
    await act(async () => { finish(new Map()); await command; });
    expect(tabs.value.activeId).toBe(second);
    expect(tabs.value.tabs.map(tab => [tab.id, tab.url])).toEqual(before);
    const chosen = "https://fixture.example/from-second";
    await call("toolbar.commit", { text: chosen, row: { kind: "url", url: chosen }, tabId: second });
    expect(tabs.value.tabs.find(tab => tab.id === second)?.url).toBe(chosen);
  } finally { lookup.mockRestore(); }
});

it("keeps the latest hosted address commit when an older lookup finishes in the same tab", async () => {
  const bar = await import("../lookAgainBar");
  await call("toolbar.item", { id: "menu:newTab" });
  const tabId = must(tabs.peek().activeId);
  let release!: (rows: Awaited<ReturnType<typeof bar.bandRowChanges>>) => void;
  const lookup = vi.spyOn(bar, "bandRowChanges").mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const request = (text: string) => ({ text, row: { kind: "url", url: text }, tabId });
  const old = "https://older.fixture.invalid/old";
  const choice = "https://chosen.fixture.invalid/current";
  const url = () => tabs.peek().tabs.find(tab => tab.id === tabId)?.url;
  try {
    const commit = must(handlers.get("toolbar.commit"));
    let previous: Promise<unknown> | undefined;
    await act(() => { previous = commit(request(old)); });
    expect(release).toBeTypeOf("function");
    await call("toolbar.commit", request(choice));
    expect(url()).toBe(choice);
    await act(async () => { release(new Map()); await previous; });
    expect(tabs.peek().activeId).toBe(tabId);
    expect(url()).toBe(choice);
  } finally { release?.(new Map()); lookup.mockRestore(); }
});

it.each(["renamed", "moved", "removed", "new record", "scope changed", "moved during compare"] as const)(
  "does not remove or announce a stale Edit bookmark row (%s)", async change => {
    const key = "browser.bookmarks";
    const original = await mini.kv.get(key);
    const context = mini.context;
    const url = "https://remove-conflict.fixture.invalid/page";
    const reviewed = { id: "fixture-bookmark", title: "Original fixture", url, folder: "first", addedAt: 1 };
    const neighbor = { id: "neighbor", title: reviewed.title, url: "https://remove-conflict.fixture.invalid/other", folder: "first", addedAt: 2 };
    const folders = [{ id: "first", name: "First" }, { id: "second", name: "Second" }];
    const before = { folders, items: [reviewed, neighbor] };
    const latest = { folders, items: change === "removed" ? [neighbor] : [{
      ...reviewed, ...(change === "renamed" ? { title: "New name from another pane" }
        : change === "new record" ? { addedAt: 10 }
        : change === "scope changed" ? {} : { folder: "second" }),
    }, neighbor] };
    const openEditor = () => call("toolbar.item", { id: "bookmark" });
    const dialog = () => root.querySelector('[role="dialog"][aria-label="Edit bookmark"]');
    const button = (label: string) => must([...must(dialog()).querySelectorAll("button")].find(b => b.textContent?.trim() === label));
    const save = mini.kv.set.bind(mini.kv);
    const rawCap = mini.cap.bind(mini);
    const ui = mini.ui, toast = vi.fn();
    Object.defineProperty(mini, "ui", { value: new Proxy(ui, { get: (target, field) => field === "toast" ? toast : Reflect.get(target, field) }) });
    const fallback = vi.spyOn(mini.kv, "set");
    const scope = vi.spyOn(mini, "context", "get").mockReturnValue(context);
    let attempts = 0, approvedWrites = 0;
    const compare = vi.spyOn(mini, "cap").mockImplementation(async (name, op, args) => {
      if (name !== "storage.kv" || op !== "compareExchange" || !args || typeof args !== "object" ||
          !("key" in args) || args.key !== key || !("replacement" in args) || !("expected" in args)) return rawCap(name, op, args);
      if (++attempts === 1 && change === "moved during compare") await save(key, latest);
      const request = args as { expected: { value: unknown }; replacement: { value: unknown } };
      if (JSON.stringify(await mini.kv.get(key)) !== JSON.stringify(request.expected.value)) return { swapped: false };
      await save(key, request.replacement.value);
      approvedWrites++;
      return { swapped: true };
    });
    try {
      bookmarks.value = before;
      await save(key, before);
      await call("toolbar.commit", { text: url, row: null, alt: false, meta: false });
      await openEditor();
      const name = must(must(dialog()).querySelector("input"));
      await act(() => { name.value = "Unapplied fixture name"; name.dispatchEvent(new Event("input", { bubbles: true })); });
      if (change === "scope changed") {
        scope.mockReturnValue({ ...context, project: "fixture-other-project" });
      } else if (change !== "moved during compare") await save(key, latest);

      const remove = button("Remove");
      await act(() => { remove.click(); });
      await vi.waitFor(() => expect(!dialog() || !!dialog()?.querySelector('[role="alert"]')).toBe(true));
      expect(await mini.kv.get(key)).toEqual(latest);
      expect(approvedWrites).toBe(0);
      expect(attempts).toBe(change === "moved during compare" ? 1 : 0);
      expect(fallback).not.toHaveBeenCalledWith(key, expect.anything(), expect.anything());
      expect(toast).not.toHaveBeenCalledWith("Bookmark removed", "Put it back");
      expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("Reopen the bookmark dialog");
      expect(name.value).toBe("Unapplied fixture name");

      // Restoring the old shape does not re-arm a stale Remove; only a newly opened review can remove.
      scope.mockReturnValue(context);
      await save(key, before);
      await act(() => { remove.click(); });
      expect(approvedWrites).toBe(0);
      expect(await mini.kv.get(key)).toEqual(before);
      await save(key, latest);
      await act(() => button("Cancel").click());
      if (change !== "removed") {
        await openEditor();
        await act(() => button("Remove").click());
        await vi.waitFor(() => expect(dialog()).toBeNull());
        expect(await mini.kv.get(key)).toEqual({ folders, items: [neighbor] });
        expect(approvedWrites).toBe(1);
        expect(toast).toHaveBeenCalledExactlyOnceWith("Bookmark removed", "Put it back");
      }
    } finally {
      compare.mockRestore(); scope.mockRestore(); fallback.mockRestore(); Object.defineProperty(mini, "ui", { value: ui });
      if (original === undefined) await mini.kv.delete(key);
      else await save(key, original);
      bookmarks.value = { folders: [], items: [] };
    }
  },
);

it("a bookmark removed from the star's sheet comes back in its folder and place from the toast", async () => {
  const key = "browser.bookmarks";
  const original = await mini.kv.get(key);
  const url = "https://put-back.fixture.invalid/page";
  const mark = (id: string, at: string, folder: string | null, addedAt: number) => ({ id, title: `Fixture ${id}`, url: at, folder, addedAt });
  const before = { folders: [{ id: "f", name: "Travel" }], items: [mark("a", "https://a.fixture.invalid/", null, 1), mark("b", url, "f", 2), mark("c", "https://c.fixture.invalid/", null, 3)] };
  const button = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(b => b.textContent?.trim() === label));
  // What the shell sends back when the toast's button is pressed reaches every listener for `command`.
  const listeners = new Set<(cmd: { name: string; args?: unknown }) => void>();
  const on = mini.on.bind(mini);
  const listen = vi.spyOn(mini, "on").mockImplementation(((event: string, fn: (cmd: { name: string; args?: unknown }) => void) => {
    if (event !== "command") return on(event as "command", fn);
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }) as typeof mini.on);
  const pressToast = (action: string) => act(async () => { for (const fn of listeners) fn({ name: "toast.action", args: { action } }); await new Promise(r => setTimeout(r, 30)); });
  try {
    render(null, root);
    await act(async () => { render(h(Main, {}), root); await new Promise(r => setTimeout(r, 60)); });
    await mini.kv.set(key, before);
    bookmarks.value = before;
    await call("toolbar.commit", { text: url, row: null, alt: false, meta: false });
    await call("toolbar.item", { id: "bookmark" });
    await act(async () => { button("Remove").click(); });
    await vi.waitFor(() => expect(bookmarks.value.items.map(b => b.id)).toEqual(["a", "c"]));
    await pressToast("Undo"); // another toast's button
    expect(bookmarks.value.items.map(b => b.id)).toEqual(["a", "c"]);
    await pressToast("Put it back");
    expect(bookmarks.value).toEqual(before);
    expect(await mini.kv.get(key)).toEqual(before);
  } finally {
    listen.mockRestore();
    if (original === undefined) await mini.kv.delete(key);
    else await mini.kv.set(key, original);
    bookmarks.value = { folders: [], items: [] };
  }
});

it("a bookmark's address is changed from its row on the Bookmarks page, and never to one another bookmark has", async () => {
  const key = "browser.bookmarks";
  const original = await mini.kv.get(key);
  const saved = { id: "moved", title: "Ferries", url: "https://ferries.fixture.invalid/2025", folder: null, addedAt: 1, private: true as const };
  const other = { id: "other", title: "Other", url: "https://other.fixture.invalid/", folder: null, addedAt: 2 };
  const before = { folders: [], items: [saved, other] };
  const dialog = () => root.querySelector('[role="dialog"][aria-label="Edit bookmark"]');
  const field = () => must(must(dialog()).querySelectorAll("input")[1]);
  const save = async (text: string) => {
    await act(() => { field().value = text; field().dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { must([...must(dialog()).querySelectorAll("button")].find(b => b.textContent?.trim() === "Save")).click(); });
  };
  try {
    await mini.kv.set(key, before);
    bookmarks.value = before;
    await call("toolbar.commit", { text: "mini://bookmarks", row: null, alt: false, meta: false });
    await act(async () => { must(root.querySelector<HTMLButtonElement>('button[aria-label="More for Ferries"]')).click(); });
    await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent === "Edit bookmark…")).click(); });
    expect(field().value).toBe(saved.url);
    await save("other.fixture.invalid");
    await vi.waitFor(() => expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe("Another bookmark already has this address."));
    expect(await mini.kv.get(key)).toEqual(before);
    await save("ferries.example/2026");
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(await mini.kv.get(key)).toEqual({ folders: [], items: [{ ...saved, url: "https://ferries.example/2026" }, other] });
  } finally {
    if (original === undefined) await mini.kv.delete(key);
    else await mini.kv.set(key, original);
    bookmarks.value = { folders: [], items: [] };
  }
});
