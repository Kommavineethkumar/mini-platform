// @vitest-environment happy-dom
// The menu bar window's system-wide key: which key the desktop is asked for, and what a refusal leaves.
import { afterEach, beforeEach, expect, it } from "vitest";
import { menubarKey, receiveShortcutResult, resetMenubarKeyForTest, wireMenubarKey } from "./menubarKey";
import { EMPTY_PREFS } from "./shortcutsModel";
import { shortcutPrefs, shortcutPrefsRead, resetShortcutsForTest } from "./shortcuts";

let sent: Record<string, unknown>[] = [], said: string[] = [];
let stop = () => {};
const mine = (key: string | null) => { shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { openMenubar: { key } } }; };
beforeEach(() => { sent = []; said = []; stop = wireMenubarKey((m) => sent.push(m), (t) => said.push(t), "mac"); });
afterEach(() => { stop(); resetMenubarKeyForTest(); resetShortcutsForTest(); });

it("asks for nothing until the person's keys are read, then for the default", () => {
  expect(sent).toEqual([]);
  shortcutPrefsRead.value = true;
  expect(sent).toEqual([{ type: "shortcut.register", name: "menubar", accelerator: "Control+Super+KeyM" }]);
  expect(menubarKey.value).toEqual({ chord: "Mod+Ctrl+M", state: "asked" });
  receiveShortcutResult({ name: "menubar", ok: true });
  expect(menubarKey.value).toEqual({ chord: "Mod+Ctrl+M", state: "on" });
  expect(sent).toHaveLength(1);
});

it("follows a changed key and lets go of a removed one", () => {
  shortcutPrefsRead.value = true;
  mine("Mod+Shift+J");
  expect(sent.at(-1)).toEqual({ type: "shortcut.register", name: "menubar", accelerator: "Shift+Super+KeyJ" });
  // Another action's key changing asks for nothing.
  shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { openMenubar: { key: "Mod+Shift+J" }, closeView: { key: "Mod+Shift+Y" } } };
  expect(sent).toHaveLength(2);
  mine(null);
  expect(sent.at(-1)).toEqual({ type: "shortcut.unregister", name: "menubar" });
  expect(menubarKey.value).toEqual({ chord: null, state: "off" });
});

it("a refused key is said once when the person chose it, and the earlier one stops working too", () => {
  shortcutPrefsRead.value = true;
  receiveShortcutResult({ name: "menubar", ok: false, reason: "Another application already uses that shortcut." });
  expect(menubarKey.value).toEqual({ chord: "Mod+Ctrl+M", state: "refused", reason: "Another application already uses that shortcut." });
  expect(said).toEqual([]); // a default nobody chose fails quietly: Settings says it
  mine("Mod+Shift+J");
  receiveShortcutResult({ name: "menubar", ok: false, reason: "Another application already uses that shortcut." });
  expect(said).toEqual(["⇧⌘J opens the menu bar window only inside Mini. Another application already uses that shortcut."]);
  expect(sent.at(-1)).toEqual({ type: "shortcut.unregister", name: "menubar" });
});

it("leaves the answers to other names alone", () => {
  shortcutPrefsRead.value = true;
  expect(receiveShortcutResult({ name: "voice", ok: true })).toBe(false);
  expect(receiveShortcutResult(null)).toBe(false);
  expect(menubarKey.value.state).toBe("asked");
});
