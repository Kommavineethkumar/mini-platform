// @vitest-environment happy-dom
// The ⌘/ sheet as drawn (SET-05): Find a binding by name or keys, groups from the command registry, a key the person gave a
// command in Settings › Shortcuts, and a lab's key only while the lab is on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { EMPTY_PREFS, formatChord } from "../state/shortcutsModel";
import { shortcutOs, shortcutPrefs } from "../state/shortcuts";
import { labCueSheet } from "../state/labSignals";

vi.mock("./commandsLoader", () => ({
  loadCommands: async () => ({
    PALETTE_COMMANDS: [
      { name: "newNote", title: "New note", sub: "", keywords: ["note", "write"], icon: "note", available: () => true },
      { name: "tail.unfurl", title: "Show running work beside the pointer", sub: "", keywords: ["tail"], icon: "agent", available: () => false, shortcut: "Shift+Escape" },
      { name: "workspaceNext", title: "Next workspace", sub: "", keywords: ["workspace"], icon: "layers", available: () => true, shortcut: "Ctrl+Shift+]" },
    ],
  }),
  runCommandSoon: () => true,
  withCommands: () => {},
}));

const { ShortcutsSheet } = await import("./Overlays");

let root: HTMLElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const find = async (q: string) => {
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Find a binding"]');
  if (!input) throw new Error("no Find field");
  await act(() => { input.value = q; input.dispatchEvent(new Event("input", { bubbles: true })); });
};
const grid = () => [...document.querySelectorAll(".sc-grid > :not(dl), .sc-grid > dl > *")].map((e) => e.textContent ?? "");
const keyOf = (name: string) => { const cells = grid(); const i = cells.indexOf(name); return i < 0 ? undefined : cells[i + 1]; };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  shortcutPrefs.value = EMPTY_PREFS;
  labCueSheet.value = false;
});
afterEach(() => { render(null, root); root.remove(); shortcutPrefs.value = EMPTY_PREFS; labCueSheet.value = false; });

describe("the shortcuts sheet", () => {
  it("draws the registry's groups and keeps the hand-written ones no command carries", async () => {
    await act(() => { render(h(ShortcutsSheet, {}), root); });
    await flush();
    const heads = [...document.querySelectorAll(".sc-grid > h4")].map((e) => e.textContent);
    expect(heads.slice(0, 4)).toEqual(["The bar and Mini", "Palette", "Layout", "Panes"]);
    expect(heads).toEqual(expect.arrayContaining(["Arrange", "Workspaces"]));
    expect(keyOf("Command palette")).toBe(formatChord("Mod+K", shortcutOs));
    // A palette command whose own key is not available now (a lab's) is not listed.
    expect(grid()).not.toContain("Show running work beside the pointer");
  });

  it("finds a binding by its keys as well as its name", async () => {
    await act(() => { render(h(ShortcutsSheet, {}), root); });
    await find(formatChord("Mod+Shift+L", shortcutOs));
    expect(grid()).toContain("Appearance & layout");
    expect(grid()).not.toContain("Command palette");
    await find("palette");
    expect(grid()).toContain("Command palette");
    await find("zzz");
    expect(document.querySelector('[role="status"]')?.textContent).toContain("No binding matches");
  });

  it("lists a key the person gave a command, and a moved key where it is now", async () => {
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { newNote: { key: "Mod+Shift+O" }, toggleSidebar: { key: null } } };
    await act(() => { render(h(ShortcutsSheet, {}), root); });
    await flush();
    expect(keyOf("New note")).toBe(formatChord("Mod+Shift+O", shortcutOs));
    expect(keyOf("Toggle sidebar")).toBe("No key");
    await find("write");
    expect(grid()).toEqual(expect.arrayContaining(["New note"]));
  });

  it("lists a lab's key only while the lab is on", async () => {
    await act(() => { render(h(ShortcutsSheet, {}), root); });
    expect(grid().some((t) => t.startsWith("Meeting plan"))).toBe(false);
    await act(() => { labCueSheet.value = true; });
    expect(keyOf("Meeting plan: open, then next step (in a Room)")).toBe(formatChord("Mod+Shift+G", shortcutOs));
  });
});
