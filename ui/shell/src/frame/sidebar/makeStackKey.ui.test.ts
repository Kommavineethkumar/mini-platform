// @vitest-environment happy-dom
// The Make a stack key (Ctrl+Command+N on a Mac, Ctrl+Shift+S elsewhere) and the bar's entry: the same name box as the row menu's,
// for the tabs picked in the sidebar; and the key written in the row menu only where it does what the row says.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { EntryMenu } from "./rows";
import { apps, toasts } from "../../state/store";
import { sidebarEntries } from "../../state/sidebar";
import { clearPicked, makeStackAsk, pickMoreWords, pickedRows, stackKeyShown } from "../../state/makeStack";
import { sidebarLayoutEntries } from "../../state/sidebar";
import { EMPTY_PREFS, formatChord } from "../../state/shortcutsModel";
import { shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { PALETTE_COMMANDS, runCommand } from "../commands";
vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const B = "dev.mini.browser";
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Tab ${id}`, url: `https://${id}.example/`, ...extra });
const pick = (...ids: string[]) => { pickedRows.value = new Set(ids.map((id) => keyOf(tab(id)))); };
const available = () => PALETTE_COMMANDS.find((c) => c.name === "makeStack")?.available();
let root: HTMLElement;
const keyText = (chord: string) => formatChord(chord, shortcutOs);
const menuFor = (e: SbEntry) => {
  act(() => render(h(EntryMenu, { m: { x: 0, y: 0, e } as never, onClose: () => {}, onSnooze: () => {} }), root));
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("Make a stack"));
};

beforeEach(() => {
  apps.value = [{ id: B, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], views: [{ id: "main" }] } } as never];
  sidebarEntries.value = [tab("a", { state: { active: true } }), tab("b"), tab("c"), tab("pin", { pinned: true }), tab("priv", { private: true } as never)];
  toasts.value = [];
  shortcutPrefs.value = { ...EMPTY_PREFS, overrides: {} };
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); clearPicked(); makeStackAsk.value = null;
  sidebarEntries.value = []; apps.value = []; shortcutPrefs.value = { ...EMPTY_PREFS, overrides: {} }; vi.clearAllMocks();
});

it("the command opens the name box with the picked tabs, the first one first", () => {
  pick("c", "a");
  expect(runCommand("makeStack")).toBe(true);
  const ask = makeStackAsk.peek();
  expect(ask && keyOf(ask.anchor)).toBe(keyOf(tab("a")));
  expect(ask?.picked).toEqual([keyOf(tab("a")), keyOf(tab("c"))]);
});

it("with one pick it says to pick more and opens no box", () => {
  pick("a");
  runCommand("makeStack");
  expect(makeStackAsk.peek()).toBeNull();
  expect(toasts.value.map((t) => t.text)).toEqual([pickMoreWords(shortcutOs)]);
  expect(pickMoreWords("mac")).toContain("⌘");
  expect(pickMoreWords("windows")).toContain("hold Ctrl");
});

it("with the box already open it does nothing", () => {
  pick("a", "b");
  const open = { anchor: tab("c"), picked: [keyOf(tab("c"))] };
  makeStackAsk.value = open;
  runCommand("makeStack");
  expect(makeStackAsk.peek()).toBe(open);
  expect(toasts.value).toEqual([]);
});

it("pinned and private picks are not counted", () => {
  pick("a", "pin", "priv");
  runCommand("makeStack");
  expect(makeStackAsk.peek()).toBeNull();
  expect(toasts.value).toHaveLength(1);
  expect(available()).toBe(false);
});

it("the bar lists the entry only with two or more stackable picks", () => {
  expect(available()).toBe(false);
  pick("a", "b");
  expect(available()).toBe(true);
  expect(PALETTE_COMMANDS.find((c) => c.name === "makeStack")?.shortcut).toBeUndefined();
});

it("the row menu writes the key only when two or more picks are held", () => {
  const key = shortcutOs === "mac" ? "Ctrl+Mod+N" : "Mod+Shift+S";
  expect(menuFor(tab("a"))?.querySelector(".mi-k")).toBeNull();
  pick("a");
  expect(stackKeyShown(tab("a"), sidebarLayoutEntries.peek(), pickedRows.peek())).toBe(false);
  pick("a", "b");
  expect(menuFor(tab("a"))?.querySelector(".mi-k")?.textContent).toBe(keyText(key));
  expect(menuFor(tab("c"))?.querySelector(".mi-k")).toBeNull();
});

it("the row menu shows the key the person moved it to, and none once removed", () => {
  pick("a", "b");
  shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { makeStack: { key: "Alt+Shift+K" } } };
  expect(menuFor(tab("a"))?.querySelector(".mi-k")?.textContent).toBe(keyText("Alt+Shift+K"));
  shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { makeStack: { key: null } } };
  expect(menuFor(tab("a"))?.querySelector(".mi-k")).toBeNull();
});
