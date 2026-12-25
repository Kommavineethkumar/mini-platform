import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

// Only the tab strip is real; the page, tab and host plumbing around it is stubbed with signals the tests drive.
const tabs = signal<any>({ tabs: [], groups: [] });
const activeTab = signal<any>(undefined);
const audible = signal<ReadonlySet<string>>(new Set());
const muteStatus = signal<Record<string, { muted: boolean; state: "pending" | "failed"; error?: string }>>({});
const owners = signal<Record<string, { instance: string; at: number }>>({});
const handleSidebarCommand = vi.fn(async () => {});
const quietToast = vi.fn();
const context = { account: "fixture-account", workspace: "fixture-workspace", project: "fixture-project" };
vi.mock("../mini", () => ({ standalone: true, mini: { context } }));
vi.mock("../live", () => ({ quietToast }));
const moveTabBeside = vi.fn(async (_id: string, _beside: string, _after: boolean) => true);
const setTabMuted = vi.fn(async () => {});
const retryTabMute = vi.fn(async () => {});
const activate = vi.fn(async () => {});
const closeTabWithUndo = vi.fn(async () => true);
const askingLines = signal<Record<string, string>>({});
const loads = signal<Record<string, { loading: boolean }>>({});
vi.mock("../state", () => ({ tabs, activeTab, instanceId: () => "pane-1" }));
vi.mock("../pages", () => ({ pages: loads, audible, tabMuteStatus: muteStatus, owners, setTabMuted, retryTabMute, engineOfTab: () => undefined }));
vi.mock("../sidebar", () => ({ handleSidebarCommand }));
vi.mock("../tabDrag", () => ({ allowTabDrop: vi.fn(), dropTab: vi.fn(), endTabDrag: vi.fn(), moveTabBeside, startTabDrag: vi.fn() }));
vi.mock("../engines/registry", () => ({ engines: signal([]), menuCtx: vi.fn() }));
vi.mock("../tabActions", () => ({ activate, closeTab: vi.fn(), newTab: vi.fn(), useOcclusion: vi.fn() }));
vi.mock("../askPulse", () => ({ askingLines }));
vi.mock("../closeUndo", () => ({ closeTabWithUndo }));
const { TabStrip } = await import("./TabStrip");
const { sharing } = await import("../pageSharing");

let root: HTMLDivElement;
const tab = (id: string, extra: Record<string, unknown> = {}) => ({ id, url: `https://${id}.example/`, title: id.toUpperCase(), lastActive: 1, ...extra });
const chip = (id: string) => must([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => el.textContent?.includes(id.toUpperCase())), `tab ${id}`);
/** The whole chip: the tab and, beside it, its buttons. */
const boxOf = (id: string) => must(chip(id).parentElement, `chip ${id}`);
/** The chip's sound control: any button other than Close. */
const soundOf = (id: string) => [...boxOf(id).querySelectorAll<HTMLButtonElement>("button")].find((b) => !b.getAttribute("aria-label")?.startsWith("Close"));
const show = async () => { await act(async () => render(h(TabStrip, {}), root)); };

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  tabs.value = { tabs: [], groups: [] }; audible.value = new Set(); muteStatus.value = {}; askingLines.value = {}; loads.value = {}; activeTab.value = undefined;
  context.account = "fixture-account"; quietToast.mockClear();
  owners.value = {}; handleSidebarCommand.mockClear(); setTabMuted.mockClear(); retryTabMute.mockClear(); activate.mockClear(); closeTabWithUndo.mockClear();
});
afterEach(() => { render(null, root); root.remove(); });

it.each([0, 79])("renders the scrolled compact tab window independently of selection at %s", async (selected) => {
  const rows = Array.from({ length: 80 }, (_, i) => tab(`tab-${i}`));
  tabs.value = { tabs: rows, groups: [] };
  activeTab.value = rows[selected];
  await show();
  const strip = root.querySelector<HTMLDivElement>('[role="tablist"]');
  if (!strip) throw new Error("No compact tab strip");
  const chipAt = (i: number) => strip.querySelector<HTMLElement>(`[data-tab-id="tab-${i}"]`);
  const selectedChip = chipAt(selected);
  if (!selectedChip) throw new Error("Selected tab is missing");
  const focus = chipAt(selected === 0 ? 1 : 78);
  if (!focus) throw new Error("Adjacent mounted tab is missing");
  focus.focus();

  await act(() => {
    strip.scrollLeft = 40 * 160;
    strip.dispatchEvent(new Event("scroll"));
  });

  const scrolled = chipAt(40);
  expect(scrolled).not.toBeNull();
  expect(chipAt(41)).not.toBeNull();
  expect(chipAt(24)).toBeNull();
  expect(strip.querySelectorAll('[role="tab"]').length).toBeLessThan(40);
  expect(chipAt(selected) === selectedChip).toBe(true);
  expect(selectedChip.getAttribute("aria-selected")).toBe("true");
  expect(strip.querySelector('[role="tab"][tabindex="0"]') === focus).toBe(true);
  expect(document.activeElement === focus).toBe(true);
  const key = selected === 0 ? "ArrowRight" : "ArrowLeft";
  await act(() => { focus.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  expect(chipAt(selected === 0 ? 2 : 77)).not.toBeNull();
  expect(document.activeElement === chipAt(selected === 0 ? 2 : 77)).toBe(true);
  expect(activate).not.toHaveBeenCalled();
  await act(() => scrolled?.click());
  expect(activate).toHaveBeenCalledExactlyOnceWith("tab-40");
});

it("maps right-to-left scrolling and a distant selection to the same compact tab window", async () => {
  const rows = Array.from({ length: 100 }, (_, i) => tab(`tab-${i}`));
  tabs.value = { tabs: rows, groups: [] };
  activeTab.value = rows[0];
  await show();
  const strip = must(root.querySelector<HTMLDivElement>('[role="tablist"]'));
  strip.style.direction = "rtl";
  const mounted = (i: number) => strip.querySelector(`[data-tab-id="tab-${i}"]`);
  await act(() => { strip.scrollLeft = -40 * 160; strip.dispatchEvent(new Event("scroll")); });
  expect(mounted(40)).not.toBeNull();
  expect(mounted(0)?.getAttribute("aria-selected")).toBe("true");
  expect(mounted(20)).toBeNull();
  expect(strip.querySelectorAll('[role="tab"]').length).toBeLessThan(40);
  await act(() => { activeTab.value = rows[90]; });
  expect(strip.scrollLeft).toBeLessThan(-40 * 160);
  expect(mounted(90)?.getAttribute("aria-selected")).toBe("true");
  expect(mounted(89)).not.toBeNull();
  expect(activate).not.toHaveBeenCalled();
});

it("moves a tab with Ctrl+Shift+Page Up and Page Down, says where it went and keeps the keyboard on it", async () => {
  const [p, a, elsewhere, b] = [tab("p", { pinned: true }), tab("a"), tab("elsewhere"), tab("b")];
  tabs.value = { tabs: [p, a, elsewhere, b], groups: [] };
  activeTab.value = a;
  owners.value = { elsewhere: { instance: "other-pane", at: Date.now() } };
  moveTabBeside.mockClear();
  // The list is read again before the move, as in the real one (tabDrag.ts).
  moveTabBeside.mockImplementationOnce(async () => {
    await act(async () => { tabs.value = { ...tabs.value, tabs: [...tabs.value.tabs] }; });
    await act(async () => { (document.activeElement as HTMLElement).blur(); tabs.value = { ...tabs.value, tabs: [p, elsewhere, b, a] }; });
    return true;
  });
  await show();
  const said = () => root.querySelector('[role="status"]')?.textContent;
  const press = async (key: string, extra: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true, ...extra });
    await act(async () => { document.activeElement?.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  chip("a").focus();
  expect(chip("a").getAttribute("aria-keyshortcuts")).toBe("Control+Shift+PageUp Control+Shift+PageDown");
  expect(await press("PageDown", { shiftKey: false })).toBe(false); // the next tab, elsewhere
  expect(moveTabBeside).not.toHaveBeenCalled();
  expect(await press("PageDown")).toBe(true);
  expect(moveTabBeside).toHaveBeenCalledExactlyOnceWith("a", "b", true);
  await vi.waitFor(() => expect(said()).toBe("Moved A to 3 of 3."));
  expect(document.activeElement).toBe(chip("a"));
  await press("PageDown");
  expect(said()).toBe("A is already last.");
  chip("b").focus();
  await press("PageUp");
  expect(said()).toBe("Pinned tabs stay before the others.");
  expect(moveTabBeside).toHaveBeenCalledOnce();
  expect(activate).not.toHaveBeenCalled();
});

it("moves focus through this pane's tabs without activating them, and leaves modified arrows alone", async () => {
  tabs.value = { tabs: [tab("a"), tab("elsewhere"), tab("b")], groups: [] };
  activeTab.value = tabs.value.tabs[0];
  owners.value = { elsewhere: { instance: "other-pane", at: Date.now() } };
  await show();
  const a = chip("a"), b = chip("b");
  const press = (key: string, extra: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
    document.activeElement?.dispatchEvent(event);
    return event.defaultPrevented;
  };
  a.focus();
  expect(press("ArrowRight", { altKey: true })).toBe(false);
  expect(press("ArrowRight", { isComposing: true })).toBe(false);
  expect(document.activeElement).toBe(a);
  expect(press("ArrowRight")).toBe(true);
  expect(document.activeElement).toBe(b);
  expect(press("ArrowRight")).toBe(true);
  expect(document.activeElement).toBe(a);
  expect(press("End")).toBe(true);
  expect(document.activeElement).toBe(b);
  expect(press("Home")).toBe(true);
  expect(document.activeElement).toBe(a);
  expect(press("ArrowLeft")).toBe(true);
  expect(document.activeElement).toBe(b);
  expect(activate).not.toHaveBeenCalled();
  expect(a.getAttribute("aria-selected")).toBe("true");
  expect(b.getAttribute("aria-selected")).toBe("false");
  expect(press("Enter")).toBe(true);
  expect(activate).toHaveBeenCalledExactlyOnceWith("b");
});

describe("TabStrip sequential focus", () => {
  const strip = () => must(root.querySelector<HTMLElement>('[role="tablist"][aria-label="Tabs"]'), "tab strip");
  const stops = () => [...strip().querySelectorAll<HTMLElement>('[role="tab"], button')]
    .filter(el => el.tabIndex === 0)
    .map(el => el.dataset.tabId ?? el.getAttribute("aria-label"));
  const press = (el: HTMLElement, key: string) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("offers one chip and its controls in DOM order; arrows explore without selecting", async () => {
    tabs.value = { tabs: [tab("a"), tab("other-pane"), tab("b", { muted: true })], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    owners.value = { "other-pane": { instance: "other-pane", at: Date.now() } };
    await show();
    expect(strip().querySelector('[data-tab-id="other-pane"]')).toBeNull();
    expect(stops()).toEqual(["a", "Close A"]);

    await act(() => { chip("a").focus(); expect(press(chip("a"), "ArrowRight")).toBe(true); });
    expect(document.activeElement).toBe(chip("b"));
    expect(stops()).toEqual(["b", "Unmute Tab", "Close B"]);
    expect(chip("a").getAttribute("aria-selected")).toBe("true");
    expect(chip("b").getAttribute("aria-selected")).toBe("false");
    expect(activate).not.toHaveBeenCalled();

    const audio = must(soundOf("b"), "sound control");
    await act(() => audio.focus());
    expect(document.activeElement).toBe(audio);
    expect(stops()).toEqual(["b", "Unmute Tab", "Close B"]);
    await act(() => audio.click());
    expect(setTabMuted).toHaveBeenCalledExactlyOnceWith("b");
    expect(activate).not.toHaveBeenCalled();
    await act(() => { chip("b").focus(); expect(press(chip("b"), "Enter")).toBe(true); });
    expect(activate).toHaveBeenCalledExactlyOnceWith("b");
    expect(root.querySelector<HTMLButtonElement>('button[aria-label="New tab"]')?.tabIndex).toBe(0);
  });

  it("returns the entry stop to the selected tab on exit without changing separate pane controls", async () => {
    tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    await show();
    const otherPane = document.body.appendChild(document.createElement("section"));
    const control = otherPane.appendChild(document.createElement("button"));
    try {
      const close = must(boxOf("b").querySelector<HTMLButtonElement>('button[aria-label="Close B"]'), "close button");
      await act(() => close.focus());
      expect(stops()).toEqual(["b", "Close B"]);
      await act(() => control.focus());
      expect(stops()).toEqual(["a", "Close A"]);
      expect(control.tabIndex).toBe(0);
      expect(document.activeElement).toBe(control);
      await act(() => close.click());
      expect(closeTabWithUndo).toHaveBeenCalledExactlyOnceWith("b");
      expect(document.activeElement).toBe(control);
    } finally { otherPane.remove(); }
  });

  it.each(["another pane", "no tabs left", "newer focus"] as const)(
    "repairs actual keyboard focus when the tab leaves the strip (%s)", async outcome => {
      const a = tab("a"), b = tab("b");
      tabs.value = { tabs: [a, b], groups: [] };
      activeTab.value = a;
      await show();
      const focused = chip("b");
      const somewhereElse = document.body.appendChild(document.createElement("input"));
      try {
        await act(() => focused.focus());
        expect(document.activeElement).toBe(focused);
        await act(() => {
          if (outcome === "newer focus") somewhereElse.focus();
          if (outcome === "no tabs left") {
            tabs.value = { tabs: [], groups: [] };
            activeTab.value = null;
          } else owners.value = { b: { instance: "other-pane", at: Date.now() } };
        });
        expect(focused.isConnected).toBe(false);
        const fallback = outcome === "no tabs left" ? root.querySelector('button[aria-label="New tab"]')
          : outcome === "another pane" ? chip("a") : somewhereElse;
        expect(fallback).not.toBeNull();
        expect(document.activeElement === fallback).toBe(true);
        expect(activate).not.toHaveBeenCalled();
        expect(closeTabWithUndo).not.toHaveBeenCalled();
      } finally { somewhereElse.remove(); }
    },
  );

  it("falls back to the first visible chip and forgets a focused candidate that leaves this pane", async () => {
    const a = tab("a"), b = tab("b"), c = tab("c");
    tabs.value = { tabs: [a, b, c], groups: [] };
    await show();
    expect(stops()).toEqual(["a", "Close A"]);
    const old = chip("b");
    await act(() => old.focus());
    expect(stops()).toEqual(["b", "Close B"]);

    await act(() => { owners.value = { b: { instance: "other-pane", at: Date.now() } }; });
    expect(old.isConnected).toBe(false);
    expect(stops()).toEqual(["a", "Close A"]);
    await act(() => { owners.value = {}; });
    expect(stops()).toEqual(["a", "Close A"]);

    const newTab = must(root.querySelector<HTMLButtonElement>('button[aria-label="New tab"]'), "new tab button");
    await act(() => { chip("b").focus(); newTab.focus(); });
    await act(() => { tabs.value = { tabs: [c], groups: [] }; });
    expect(stops()).toEqual(["c", "Close C"]);
    expect(document.activeElement).toBe(newTab);
    expect(activate).not.toHaveBeenCalled();
  });
});

describe("TabStrip keyboard activation", () => {
  it.each([
    { label: "Ctrl+Space", key: " ", ctrlKey: true },
    { label: "Alt+Space", key: " ", altKey: true },
    { label: "Cmd+Enter", key: "Enter", metaKey: true },
    { label: "Shift+Enter", key: "Enter", shiftKey: true },
  ])("leaves $label alone on a focused background tab", async ({ key, ...modifiers }) => {
    tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    await show();
    const target = chip("b");
    target.focus();
    const press = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      return event;
    };
    const modified = press(modifiers);
    expect(activate).not.toHaveBeenCalled();
    expect(modified.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(target);

    expect(press({}).defaultPrevented).toBe(true);
    expect(activate).toHaveBeenCalledExactlyOnceWith("b");
  });

  it.each(["Enter", " "])("keeps the %j shortcut from reactivating a tab while held", async (key) => {
    tabs.value = { tabs: [tab("a")], groups: [] };
    await show();
    const el = chip("a");
    el.focus();
    const press = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      el.dispatchEvent(event);
      return event;
    };

    await act(() => {
      const composing = press({ isComposing: true });
      expect(composing.defaultPrevented).toBe(false);
      const fallback = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      Object.defineProperty(fallback, "keyCode", { value: 229 });
      el.dispatchEvent(fallback);
      expect(fallback.defaultPrevented).toBe(false);
    });
    expect(activate).not.toHaveBeenCalled();

    await act(() => {
      const first = press({});
      const held = press({ repeat: true });
      expect(first.defaultPrevented).toBe(true);
      expect(held.defaultPrevented).toBe(true);
    });
    expect(activate).toHaveBeenCalledTimes(1);
    expect(activate).toHaveBeenCalledWith("a");
    expect(document.activeElement).toBe(el);
  });
});

describe("TabStrip options", () => {
  it.each([
    { key: "F10", shiftKey: true },
    { key: "ContextMenu", shiftKey: false },
  ])("opens a focused background tab's options with $key without switching tabs", async ({ key, shiftKey }) => {
    tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    await show();
    const target = chip("b");
    const menu = () => document.querySelector('[aria-label="Tab options"]');
    const send = async (el: HTMLElement, extra: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true, ...extra });
      await act(() => { el.dispatchEvent(event); });
      return event;
    };
    const close = target.parentElement?.querySelector<HTMLButtonElement>('[aria-label="Close B"]');
    if (!close) throw new Error("Missing the chip's Close tab button");
    close.focus();
    expect((await send(close)).defaultPrevented).toBe(false);
    expect(menu()).toBeNull();
    target.focus();
    expect((await send(target, { isComposing: true })).defaultPrevented).toBe(false);
    expect(menu()).toBeNull();
    expect((await send(target)).defaultPrevented).toBe(true);
    const opened = menu();
    expect(opened?.textContent).toContain("Close tab");
    expect((await send(target, { repeat: true })).defaultPrevented).toBe(true);
    expect(menu()).toBe(opened);
    expect(activate).not.toHaveBeenCalled();
    expect(handleSidebarCommand).not.toHaveBeenCalled();
  });

  it.each([
    { label: "a consumed Shift+F10", key: "F10", shiftKey: true, consumed: true },
    { label: "a modified Shift+F10", key: "F10", shiftKey: true, ctrlKey: true },
    { label: "a modified ContextMenu key", key: "ContextMenu", altKey: true },
  ])("leaves $label to its existing keyboard owner", async ({ label, consumed, ...keys }) => {
    tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    await show();
    const target = chip("b");
    const menu = () => document.querySelector('[aria-label="Tab options"]');
    target.focus();
    const shortcut = new KeyboardEvent("keydown", { ...keys, bubbles: true, cancelable: true });
    if (consumed) shortcut.preventDefault();
    await act(() => { target.dispatchEvent(shortcut); });
    expect(menu(), label).toBeNull();
    expect(shortcut.defaultPrevented).toBe(!!consumed);
    expect(document.activeElement).toBe(target);

    const plain = new KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true, cancelable: true });
    await act(() => { target.dispatchEvent(plain); });
    expect(menu()).not.toBeNull();
    expect(plain.defaultPrevented).toBe(true);
    expect(activate).not.toHaveBeenCalled();
  });

  const openOptions = (id: string) => chip(id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  const option = (name: string) => {
    const item = [...document.querySelectorAll<HTMLElement>('[aria-label="Tab options"] [role="menuitem"]')].find(el => (el.querySelector(".t") ?? el).textContent?.trim() === name);
    if (!item) throw new Error(`Missing tab option: ${name}`);
    return item;
  };

  it.each(["rejected", "account changed", "confirmed"] as const)("reports a Pin tab action honestly (%s)", async outcome => {
    tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    let resolve!: () => void, reject!: (reason: Error) => void;
    handleSidebarCommand.mockReturnValueOnce(new Promise<void>((ok, no) => { resolve = ok; reject = no; }));
    await show();
    await act(() => { openOptions("b"); });
    const pin = option("Pin tab");
    await act(() => pin.click());
    expect(handleSidebarCommand).toHaveBeenCalledExactlyOnceWith("sidebar.action", { id: "b", action: "pin" });
    expect(quietToast).not.toHaveBeenCalled();
    if (outcome === "account changed") context.account = "another-fixture-account";
    await act(async () => {
      if (outcome === "confirmed") resolve();
      else reject(new Error("Synthetic save failed"));
    });
    if (outcome === "rejected") {
      expect(quietToast).toHaveBeenCalledExactlyOnceWith("Browser couldn’t confirm that tab action. Check the tab before trying again.");
    } else expect(quietToast).not.toHaveBeenCalled();
    expect(handleSidebarCommand).toHaveBeenCalledTimes(1);
    expect(activate).not.toHaveBeenCalled();
  });

  it.each(["Duplicate", "Close tab"])("accepts only the first action when %s follows Duplicate before redraw", async (second) => {
    tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    await show();
    await act(() => { openOptions("b"); });
    const duplicate = option("Duplicate");
    const oldOption = option(second);
    await act(() => { duplicate.click(); oldOption.click(); });
    expect(handleSidebarCommand).toHaveBeenCalledExactlyOnceWith("sidebar.action", { id: "b", action: "duplicate" });
    expect(document.querySelector('[aria-label="Tab options"]')).toBeNull();

    handleSidebarCommand.mockClear();
    await act(() => { openOptions("b"); });
    await act(() => { option("Duplicate").click(); });
    expect(handleSidebarCommand).toHaveBeenCalledExactlyOnceWith("sidebar.action", { id: "b", action: "duplicate" });
  });

  it("retires the old tab's options immediately when another tab opens its menu", async () => {
    tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    await show();
    await act(() => { openOptions("a"); });
    const oldClose = option("Close tab");
    await act(() => { openOptions("b"); oldClose.click(); });
    expect(handleSidebarCommand).not.toHaveBeenCalled();

    await act(() => { option("Close tab").click(); });
    expect(handleSidebarCommand).toHaveBeenCalledExactlyOnceWith("sidebar.action", { id: "b", action: "close" });
  });

  it("retires a menu when its tab moves to another Browser pane", async () => {
    tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    await show();
    await act(() => { chip("b").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    const menu = () => document.querySelector('[aria-label="Tab options"]');
    const options = menu();
    if (!options) throw new Error("Missing tab options");
    const close = [...options.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent?.trim() === "Close tab");
    if (!close) throw new Error("Missing Close tab action");
    await act(() => { owners.value = { b: { instance: "other-pane", at: Date.now() } }; close.click(); });
    expect(handleSidebarCommand).not.toHaveBeenCalled();
    expect(menu()).toBeNull();
    await act(() => { owners.value = {}; });
    expect(menu()).toBeNull();
  });

  const optionNames = () => [...document.querySelectorAll<HTMLElement>('[aria-label="Tab options"] [role="menuitem"]')].map(el => (el.querySelector(".t") ?? el).textContent?.trim());

  it("shows the daily rows at rest and reveals the rest in place under More…", async () => {
    tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    await show();
    await act(() => { openOptions("b"); });
    const atRest = optionNames();
    expect(atRest).toEqual(expect.arrayContaining(["Pin tab", "Duplicate", "Copy link", "More…", "Close tab"]));
    expect(atRest.at(-1)).toBe("Close tab");
    expect(atRest.at(-2)).toBe("More…");
    expect(atRest.length).toBeLessThanOrEqual(10);
    expect(atRest).not.toContain("Open in split pane");
    expect(atRest).not.toContain("Mute tab");
    await act(() => { option("More…").click(); });
    const revealed = optionNames();
    expect(revealed).not.toContain("More…");
    expect(revealed).toEqual(expect.arrayContaining(["Open in split pane", "Open in new window", "Mute tab", "Close tab"]));
    expect(revealed.at(-1)).toBe("Close tab");
    expect(document.activeElement?.getAttribute("role")).toBe("menuitem");
    expect(document.activeElement?.textContent?.trim()).toBe(revealed[atRest.length - 2]);
    await act(() => { option("Open in split pane").click(); });
    expect(handleSidebarCommand).toHaveBeenCalledExactlyOnceWith("sidebar.action", { id: "b", action: "splitTab" });
    await act(() => { openOptions("b"); });
    expect(optionNames()).toContain("More…");
  });

  it("waits for a fresh Enter to choose a tab option revealed by More", async () => {
    const before = { tabs: [tab("a"), tab("b")], groups: [] };
    tabs.value = before;
    activeTab.value = before.tabs[0];
    await show();
    const key = async (el: HTMLElement, init: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
      await act(() => { el.dispatchEvent(e); });
      return e.defaultPrevented;
    };
    const target = chip("b");
    target.focus();
    expect(await key(target, { key: "F10", shiftKey: true })).toBe(true);
    await act(() => { option("More…").click(); });
    const rename = option("Rename tab…");
    const dialog = () => document.querySelector('[role="dialog"][aria-label="Rename tab"]');
    expect(document.activeElement).toBe(rename);
    expect(await key(rename, { repeat: true })).toBe(true);
    expect(option("Rename tab…")).toBe(rename);
    expect(dialog()).toBeNull();
    const outside = document.createElement("button");
    document.body.append(outside);
    try { expect(await key(outside, { repeat: true })).toBe(false); }
    finally { outside.remove(); }
    expect(await key(rename)).toBe(false);
    await act(() => { rename.click(); });
    expect(dialog()?.querySelector("input")?.value).toBe("B");
    await act(() => { must(dialog()?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')).click(); });
    await act(() => { openOptions("a"); });
    expect(await key(option("More…"), { repeat: true })).toBe(false);
    expect(tabs.peek()).toBe(before);
    expect(activate).not.toHaveBeenCalled();
    expect(handleSidebarCommand).not.toHaveBeenCalled();
  });

  it("keeps Mute tab among the daily rows while the tab is making sound", async () => {
    tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    audible.value = new Set(["b"]);
    await show();
    await act(() => { openOptions("b"); });
    expect(optionNames()).toContain("Mute tab");
  });
});

describe("what a screen reader is given", () => {
  const names = () => [...root.querySelectorAll('[role="tab"]')].map((t) => t.getAttribute("aria-label"));

  it("names a tab by its title and what its marks show, never by its Close", async () => {
    tabs.value = { tabs: [tab("plain"), tab("secret", { private: true }), tab("quiet", { muted: true }), tab("loud"), tab("old", { sleeping: true }),
      tab("slow"), tab("asks"), tab("call"), tab("kept", { group: "g" }), tab("bot", { agent: true })], groups: [{ id: "g", name: "Research", color: "red" }] };
    activeTab.value = tabs.value.tabs[0];
    audible.value = new Set(["loud", "quiet"]);
    loads.value = { slow: { loading: true }, plain: { loading: false } };
    askingLines.value = { asks: "asks.example asks to use your camera" };
    sharing.value = new Set(["call"]);
    try {
      await show();
      expect(names()).toEqual(["PLAIN", "Private tab", "QUIET, muted", "LOUD, playing sound", "OLD, asleep", "SLOW, loading",
        "ASKS, asks.example asks to use your camera", "CALL, sharing your screen", "KEPT, in Research", "BOT, agent tab"]);
      // The name follows what happens to the page.
      await act(() => { loads.value = {}; audible.value = new Set(["slow"]); sharing.value = new Set(); });
      expect(names().slice(3, 8)).toEqual(["LOUD", "OLD, asleep", "SLOW, playing sound", "ASKS, asks.example asks to use your camera", "CALL"]);
    } finally { sharing.value = new Set(); }
  });

  it("keeps Mute and Close out of the tab, beside it, and says where each tab stands", async () => {
    tabs.value = { tabs: [tab("a"), tab("b", { muted: true })], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    await show();
    expect(root.querySelector('[role="tab"] button')).toBeNull();
    expect([...boxOf("b").querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Unmute Tab", "Close B"]);
    expect([...root.querySelectorAll('[role="tab"]')].map((t) => `${t.getAttribute("aria-posinset")} of ${t.getAttribute("aria-setsize")}`)).toEqual(["1 of 2", "2 of 2"]);
    // Many tabs: only some are on the page, and the count is still the whole strip's.
    tabs.value = { tabs: Array.from({ length: 80 }, (_, i) => tab(`tab-${i}`)), groups: [] };
    activeTab.value = tabs.value.tabs[79];
    await show();
    const last = root.querySelector('[role="tab"][aria-selected="true"]');
    expect([last?.getAttribute("aria-posinset"), last?.getAttribute("aria-setsize")]).toEqual(["80", "80"]);
  });
});

describe("TabStrip sound control", () => {
  it("shows nothing for a quiet, unmuted tab and a mute control for an audible one", async () => {
    tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
    audible.value = new Set(["b"]);
    await show();
    expect(soundOf("a")).toBeUndefined();
    const b = must(soundOf("b"), "sound control");
    expect(b.getAttribute("aria-label")).toBe("Mute Tab");
    expect(b.hasAttribute("aria-pressed")).toBe(false);
  });

  it("presents a pending mute as busy, without claiming the tab is quiet", async () => {
    tabs.value = { tabs: [tab("a", { muted: true })], groups: [] };
    audible.value = new Set(["a"]);
    muteStatus.value = { a: { muted: true, state: "pending" } };
    await show();
    const b = must(soundOf("a"), "sound control");
    expect(b.getAttribute("aria-busy")).toBe("true");
    expect(b.getAttribute("aria-label")).toBe("Unmute Tab");
    expect(b.title).toBe("Muting…");
    expect(b.className).toContain("mute-pending");
    // Confirmation lifts the busy state; the control stays to unmute.
    await act(async () => { muteStatus.value = {}; audible.value = new Set(); });
    const settled = must(soundOf("a"), "sound control");
    expect(settled.getAttribute("aria-busy")).toBe("false");
    expect(settled.getAttribute("aria-label")).toBe("Unmute Tab");
    expect(settled.title).toBe("");
  });

  it("keeps the control for a pending unmute of a quiet tab", async () => {
    tabs.value = { tabs: [tab("a", { muted: false })], groups: [] };
    muteStatus.value = { a: { muted: false, state: "pending" } };
    await show();
    expect(must(soundOf("a"), "sound control").title).toBe("Unmuting…");
  });

  it("says a failed mute failed and retries the same state on click, without activating the tab", async () => {
    tabs.value = { tabs: [tab("a", { muted: true })], groups: [] };
    audible.value = new Set(["a"]);
    muteStatus.value = { a: { muted: true, state: "failed", error: "The page hasn't confirmed it" } };
    await show();
    const b = must(soundOf("a"), "sound control");
    expect(b.getAttribute("aria-label")).toBe("Couldn't mute tab. Try again");
    expect(b.title).toBe("Couldn't mute this tab: The page hasn't confirmed it. Click to try again.");
    await act(async () => { b.click(); });
    expect(retryTabMute).toHaveBeenCalledWith("a");
    expect(setTabMuted).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
  });

  it.each([
    ["mute", "current"], ["retry", "current"], ["mute", "workspace"], ["retry", "project"],
    ["retry", "account"], ["mute", "closed tab"], ["retry", "unmounted strip"], ["mute", "newer click"],
  ] as const)("reports an unconfirmed %s only for the current tab-strip action (%s)", async (action, after) => {
    const before = { ...context };
    const target = tab("b", { muted: action === "retry" });
    tabs.value = { tabs: [tab("a"), target], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    audible.value = new Set(["b"]);
    if (action === "retry") muteStatus.value = { b: { muted: true, state: "failed" } };
    const dispatch = action === "retry" ? retryTabMute : setTabMuted;
    let fail!: (error: Error) => void;
    const inFlight = new Promise<void>((_, reject) => { fail = reject; });
    // Observe the fixture promise even on the old code, so its missing notice is the only failure.
    const observed = inFlight.catch(() => {});
    dispatch.mockReturnValueOnce(inFlight);
    try {
      await show();
      await act(() => { must(soundOf("b"), "sound control").click(); });
      expect(dispatch).toHaveBeenCalledExactlyOnceWith("b");
      if (after === "closed tab") await act(() => { tabs.value = { tabs: [tabs.value.tabs[0]], groups: [] }; });
      else if (after === "unmounted strip") await act(() => render(null, root));
      else if (after === "newer click") await act(() => { must(soundOf("b"), "sound control").click(); });
      else if (after !== "current") context[after] = "next-fixture";

      await act(async () => { fail(new Error("Fixture state save failed")); await observed; });

      if (after === "current") expect(quietToast).toHaveBeenCalledExactlyOnceWith("Browser couldn’t confirm the tab’s audio setting. Check the tab before trying again.");
      else expect(quietToast).not.toHaveBeenCalled();
      expect(dispatch).toHaveBeenCalledTimes(after === "newer click" ? 2 : 1);
      expect(action === "retry" ? setTabMuted : retryTabMute).not.toHaveBeenCalled();
      expect(activate).not.toHaveBeenCalled();
    } finally { fail(new Error("Fixture cleanup")); Object.assign(context, before); }
  });

  it.each(["stayed on audio", "moved to another control"] as const)("keeps useful focus when a quiet tab’s Unmute button disappears (%s)", async where => {
    const speaking = tab("b", { muted: true });
    tabs.value = { tabs: [tab("a"), speaking], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    await show();
    const control = must(soundOf("b"), "sound control");
    const outside = document.body.appendChild(document.createElement("input"));
    try {
      control.focus();
      expect(document.activeElement).toBe(control);
      setTabMuted.mockImplementationOnce(async () => {
        muteStatus.value = { b: { muted: false, state: "pending" } };
      });
      await act(async () => { control.click(); });
      expect(setTabMuted).toHaveBeenCalledExactlyOnceWith("b");
      expect(soundOf("b")).toBe(control);
      if (where === "moved to another control") outside.focus();

      await act(() => {
        tabs.value = { tabs: [tabs.value.tabs[0], { ...speaking, muted: false }], groups: [] };
        muteStatus.value = {};
      });
      expect(control.isConnected).toBe(false);
      expect(soundOf("b")).toBeUndefined();
      await vi.waitFor(() => expect(document.activeElement).toBe(where === "stayed on audio" ? chip("b") : outside));
      expect(activate).not.toHaveBeenCalled();
    } finally { outside.remove(); }
  });

  it("toggles a settled tab through setTabMuted", async () => {
    tabs.value = { tabs: [tab("a")], groups: [] };
    audible.value = new Set(["a"]);
    await show();
    await act(async () => { must(soundOf("a"), "sound control").click(); });
    expect(setTabMuted).toHaveBeenCalledWith("a");
    expect(retryTabMute).not.toHaveBeenCalled();
  });
});

// Labs, Ask from where it asked, round forty-six: the strip shows the sidebar's calm mark on a tab whose card waits.
describe("TabStrip asking mark", () => {
  const markOf = (id: string) => chip(id).querySelector<HTMLElement>("[data-asking]");

  it("marks a tab that is not in front, naming the site and what it asks", async () => {
    tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    askingLines.value = { b: "b.example is asking to use your camera" };
    await show();
    const mark = markOf("b"); if (!mark) throw new Error("no asking mark on b");
    expect(mark).toBeTruthy();
    expect(mark.getAttribute("role")).toBe("img");
    expect(mark.getAttribute("aria-label")).toBe("b.example is asking to use your camera");
    expect(mark.tagName).toBe("SPAN");
    expect(markOf("a")).toBeNull();
  });

  it("never marks the tab in front, whose card is in view", async () => {
    tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
    activeTab.value = tabs.value.tabs[1];
    askingLines.value = { b: "b.example is asking to use your camera" };
    await show();
    expect(markOf("b")).toBeNull();
  });

  it("goes when the wait ends, and nothing is drawn with the switch off (no lines)", async () => {
    tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    askingLines.value = { b: "b.example is asking to show notifications" };
    await show();
    expect(markOf("b")).toBeTruthy();
    await act(async () => { askingLines.value = {}; });
    expect(markOf("b")).toBeNull();
  });

  it("is not a button: pressing it only brings the tab to the front", async () => {
    tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
    activeTab.value = tabs.value.tabs[0];
    askingLines.value = { b: "Asking to use your camera" };
    await show();
    const mark = markOf("b"); if (!mark) throw new Error("no asking mark on b");
    expect(mark.closest("button")).toBeNull();
    await act(async () => { mark.click(); });
    expect(activate).toHaveBeenCalledWith("b");
    expect(activate).toHaveBeenCalledTimes(1);
  });
});

describe("TabStrip sleeping tabs (BRW-29)", () => {
  it("marks a sleeping tab as asleep and says how to wake it", async () => {
    tabs.value = { tabs: [tab("a"), tab("b", { sleeping: true })], groups: [] };
    await show();
    const mark = chip("b").querySelector<HTMLElement>("[data-asleep]");
    expect(mark?.getAttribute("aria-label")).toBe("Asleep");
    expect(mark?.title).toContain("Click to wake it");
    expect(boxOf("b").title).toContain("asleep");
    expect(chip("a").querySelector("[data-asleep]")).toBeNull();
  });
  it("says the whole title, which the strip cuts, over the address in the tooltip", async () => {
    tabs.value = { tabs: [tab("a", { url: "https://example.com/a", title: "A very long page title that the strip cuts" })], groups: [] };
    await show();
    expect(boxOf("a").title).toBe("A very long page title that the strip cuts\nhttps://example.com/a");
    tabs.value = { tabs: [tab("n", { url: "mini://newtab", title: "" })], groups: [] };
    await show();
    expect(boxOf("n").title).not.toContain("mini://");
  });
});

it("keeps private page names and hosts out of the tab strip's close controls", async () => {
  closeTabWithUndo.mockClear();
  tabs.value = { tabs: [
    tab("secret", { private: true, url: "https://fixture-secret.example/visit", title: "Private fixture visit" }),
    tab("untitled", { private: true, url: "https://fixture-untitled.example/visit", title: "" }),
    tab("regular", { title: "Regular fixture" }),
  ], groups: [] };
  await show();
  expect(root.innerHTML).not.toContain("Private fixture visit");
  expect(root.innerHTML).not.toContain("fixture-secret.example");
  expect(root.innerHTML).not.toContain("fixture-untitled.example");
  expect(root.querySelector('button[aria-label="Close Regular fixture"]')).not.toBeNull();
  const privateClose = root.querySelector<HTMLButtonElement>('.br-chip:has([data-tab-id="secret"]) button[aria-label="Close private tab"]');
  if (!privateClose) throw new Error("Expected an accessibly named private close button");
  await act(() => { privateClose.click(); });
  expect(closeTabWithUndo).toHaveBeenCalledExactlyOnceWith("secret");
});

it.each(["click", "Enter"] as const)("does not activate a background tab via %s after another pane takes it", async how => {
  tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
  activeTab.value = tabs.value.tabs[0];
  await show();
  const old = chip("b");
  const activateChip = (el: HTMLElement) => {
    if (how === "click") el.click();
    else el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  };
  await act(() => {
    owners.value = { b: { instance: "other-pane", at: Date.now() } };
    activateChip(old);
  });
  expect(activate).not.toHaveBeenCalled();
  await act(() => { owners.value = {}; });
  await act(() => activateChip(chip("b")));
  expect(activate).toHaveBeenCalledExactlyOnceWith("b");
});


it.each(["close button", "middle click"])("cannot close a moved background tab via %s from the old strip", async (how) => {
  tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
  activeTab.value = tabs.value.tabs[0];
  await show();
  const close = (el: HTMLElement) => {
    if (how === "middle click") el.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true }));
    else {
      const button = el.parentElement?.querySelector<HTMLButtonElement>('button[aria-label="Close B"]');
      if (!button) throw new Error("Missing close button");
      button.click();
    }
  };
  const stale = chip("b");
  await act(() => { owners.value = { b: { instance: "other-pane", at: Date.now() } }; close(stale); });
  expect(closeTabWithUndo).not.toHaveBeenCalled();
  await act(() => { owners.value = {}; });
  await act(() => close(chip("b")));
  expect(closeTabWithUndo).toHaveBeenCalledExactlyOnceWith("b");
});


it.each([
  { kind: "ordinary", extra: {}, offersUndo: true },
  { kind: "private", extra: { private: true }, offersUndo: false },
  { kind: "blank", extra: { url: "mini://newtab", title: "" }, offersUndo: false },
])("returns keyboard focus after closing a focused $kind tab", async ({ extra, offersUndo }) => {
  tabs.value = { tabs: [tab("a"), tab("b", extra)], groups: [] };
  activeTab.value = tabs.value.tabs[0];
  await show();
  const close = root.querySelector<HTMLButtonElement>('.br-chip:has([data-tab-id="b"]) button[aria-label^="Close"]');
  if (!close) throw new Error("Missing focused tab close button");
  closeTabWithUndo.mockImplementationOnce(async () => {
    tabs.value = { tabs: [tab("a")], groups: [] };
    return offersUndo;
  });
  close.focus();
  await act(async () => close.click());
  expect(close.isConnected).toBe(false);
  await vi.waitFor(() => expect(document.activeElement).toBe(chip("a")));
  expect(activate).not.toHaveBeenCalled();
});


it("does not reclaim focus when a different pane owns it by the time Close finishes", async () => {
  const a = tab("a"), b = tab("b");
  tabs.value = { tabs: [a, b], groups: [] };
  activeTab.value = a;
  await show();
  const close = must(boxOf("b").querySelector<HTMLButtonElement>('button[aria-label="Close B"]'), "close B");
  const otherFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const restore = vi.spyOn(chip("a"), "focus");
  let settle: ((value: boolean) => void) | undefined;
  const pending = new Promise<boolean>(resolve => { settle = resolve; });
  closeTabWithUndo.mockReturnValueOnce(pending);
  try {
    await act(() => { close.focus(); close.click(); });
    expect(closeTabWithUndo).toHaveBeenCalledExactlyOnceWith("b");
    // A sibling iframe owns focus. In this document the detached close button leaves BODY.
    await act(() => { otherFocus.mockReturnValue(false); close.blur(); });
    await act(() => { tabs.value = { tabs: [a], groups: [] }; });
    expect(close.isConnected).toBe(false);
    expect(document.activeElement).toBe(document.body);
    expect(restore).not.toHaveBeenCalled();
    await act(async () => { must(settle, "close receipt")(true); await pending; });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(restore).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
  } finally {
    otherFocus.mockRestore();
    restore.mockRestore();
  }
});
