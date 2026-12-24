// @vitest-environment happy-dom
// Settings › Shortcuts: two actions that want one key can swap, a conflict can be cleared, and one key goes back to its default.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("../../frame/commandsLoader", () => ({
  runCommandSoon: () => true,
  loadCommands: async () => ({
    PALETTE_COMMANDS: [{ name: "openInbox", title: "Open inbox", sub: "Mentions", keywords: [] }, { name: "pane.dock", title: "Dock pane", keywords: [] }],
    COMMANDS: Object.fromEntries(["togglePalette", "closeView", "openInbox", "pane.dock"].map((n) => [n, () => {}])),
  }),
}));
vi.mock("../../state/shortcuts", async (orig) => {
  const m = await orig<typeof import("../../state/shortcuts")>();
  return { ...m, saveShortcutPrefs: vi.fn(async (p: import("../../state/shortcutsModel").ShortcutPrefs) => { m.shortcutPrefs.value = p; return true; }) };
});

import { recordingChord, shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { EMPTY_PREFS, bindingOf, formatChord, type Overrides } from "../../state/shortcutsModel";
import { must } from "../../testSupport";
import { Shortcuts, putBackText, swapKeys } from "./Shortcuts";

const opts = { os: shortcutOs, hyper: false };
const key = (cmd: string, o: Overrides = shortcutPrefs.value.overrides) => bindingOf(o, cmd, "key", opts);
const said = (chord: string | null) => formatChord(must(chord), shortcutOs);
const mod = shortcutOs === "mac" ? { metaKey: true } : { ctrlKey: true };
const toast = vi.fn();
let root: HTMLElement;
const btn = (label: string) => [...root.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent === label);
const click = (label: string) => act(async () => { must(btn(label), label).click(); });
const pick = async (row: string, item: string) => {
  await click(`More for ${row}`);
  await act(async () => { must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === item), item).click(); });
};
const press = (code: string, k: string) => act(async () => { must(root.querySelector(".sc-rec-box")).dispatchEvent(new KeyboardEvent("keydown", { code, key: k, bubbles: true, cancelable: true, ...mod })); });

beforeEach(async () => {
  toast.mockClear();
  shortcutPrefs.value = EMPTY_PREFS;
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Shortcuts, { navigate: vi.fn(), toast, openApp: vi.fn() }), root); });
  await vi.waitFor(() => must(btn("Record a key for Close view")));
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; shortcutPrefs.value = EMPTY_PREFS; });

describe("a key another action has", () => {
  it("is swapped, so neither is left without, and Undo puts both back", async () => {
    const [bar, close] = [key("togglePalette"), key("closeView")];
    await click("Record a key for Close view");
    await press("KeyK", "k");
    expect(root.querySelector('[data-cmd="closeView"]')?.textContent).toContain("is set for Open the bar");
    await click("Swap keys");
    expect([key("togglePalette"), key("closeView")]).toEqual([close, bar]);
    expect(recordingChord.value).toBe(false);
    expect(toast.mock.calls.at(-1)?.[0]).toBe(`Close view is now ${said(bar)}, and Open the bar is ${said(close)}.`);
    await act(async () => { toast.mock.calls.at(-1)?.[1].run(); });
    expect([key("togglePalette"), key("closeView")]).toEqual([bar, close]);
  });
  it("is not offered as a swap by an action with no key to give", async () => {
    await click("Record a key for Dock pane");
    await press("KeyK", "k");
    must(btn("Move it here"));
    expect(btn("Swap keys")).toBeUndefined();
  });
  it("swaps back to nothing changed", () => {
    const there = swapKeys({}, "closeView", "key", must(key("togglePalette", {})), { cmd: "togglePalette", slot: "key" }, opts);
    expect(swapKeys(there, "closeView", "key", must(key("closeView", {})), { cmd: "togglePalette", slot: "key" }, opts)).toEqual({});
  });
});

describe("a conflict", () => {
  it("can be cleared on the action that loses", async () => {
    await act(async () => { shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { openInbox: { key: "Mod+W" } } }; });
    await click("Clear the key of Close view");
    expect(shortcutPrefs.value.overrides).toEqual({ openInbox: { key: "Mod+W" }, closeView: { key: null } });
    expect(root.querySelector('[data-setting="shortcut-conflicts"]')).toBeNull();
  });
});

describe("one key back to its default", () => {
  it("names the key it goes back to", () => {
    expect(putBackText("closeView", shortcutOs, { key: null })).toBe(`Put back ${said(key("closeView", {}))}`);
    expect(putBackText("openInbox", shortcutOs, { key: "Mod+W" })).toBe("Put back to no key");
    expect(putBackText("closeView", shortcutOs, { hyper: null })).toBe("Put back the Hyper shortcut");
  });
  it("goes back from its row, and the others stay changed", async () => {
    await act(async () => { shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { closeView: { key: "Mod+Shift+J" }, openInbox: { key: "Mod+Shift+K" } } }; });
    await pick("Close view", `Put back ${said(key("closeView", {}))}`);
    expect(shortcutPrefs.value.overrides).toEqual({ openInbox: { key: "Mod+Shift+K" } });
    expect(toast.mock.calls.at(-1)?.[0]).toBe("Close view is back to its default key.");
  });
  it("says who has that key by now", async () => {
    await act(async () => { shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { closeView: { key: null }, openInbox: { key: "Mod+W" } } }; });
    await pick("Close view", `Put back ${said(key("closeView", {}))}`);
    expect(toast.mock.calls.at(-1)?.[0]).toBe("Close view is back to its default key. Open inbox uses it too: see Conflicts.");
    must(root.querySelector('[data-setting="shortcut-conflicts"]'));
  });
});
