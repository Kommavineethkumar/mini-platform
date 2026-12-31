// @vitest-environment happy-dom
// Flow VOI-08 (settings.html#flow=VOI-08), Settings › Voice › Talk shortcut: a recorded chord shows how macOS, Windows and Linux
// say it and is kept only on Save; Cancel and Esc keep the old one; a save that fails keeps the chord offered.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { recordingChord } from "../../state/shortcuts";
import { ShortcutField } from "./Voice";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });
const findButton = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === name);
const button = (name: string): HTMLButtonElement => { const b = findButton(name); if (!b) throw new Error(`no ${name} button`); return b; };
const press = (init: KeyboardEventInit) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { cancelable: true, ...init })); });
const preview = () => root.querySelector('fieldset[aria-label="How each platform says it"]');
const settle = () => act(async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); });

it("previews the chord on each platform and saves only on Save", async () => {
  const onSave = vi.fn(async () => true);
  act(() => render(h(ShortcutField, { value: "Shift+Super+Space", onSave, onReset: () => {} }), root));
  act(() => { button("Change").click(); });
  press({ key: "U", code: "KeyU", ctrlKey: true, altKey: true });
  expect(onSave).not.toHaveBeenCalled();
  expect(preview()?.textContent).toContain("macOS⌃⌥U");
  expect(preview()?.textContent).toContain("WindowsCtrl+Alt+U");
  expect(preview()?.textContent).toContain("LinuxCtrl+Alt+U");
  await act(async () => { button("Save").click(); });
  await settle();
  expect(onSave).toHaveBeenCalledWith("Ctrl+Alt+KeyU");
  expect(preview()).toBeNull();
  expect(findButton("Change")).toBeDefined();
});

it("Cancel and Esc keep the old shortcut", async () => {
  const onSave = vi.fn(async () => true);
  act(() => render(h(ShortcutField, { value: "Shift+Super+Space", onSave, onReset: () => {} }), root));
  act(() => { button("Change").click(); });
  press({ key: "F8", code: "F8" });
  act(() => { button("Cancel").click(); });
  expect(preview()).toBeNull();
  act(() => { button("Change").click(); });
  press({ key: "F8", code: "F8" });
  act(() => { button("Save").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(preview()).toBeNull();
  expect(onSave).not.toHaveBeenCalled();
});

it("a save that fails keeps the chord on offer", async () => {
  const onSave = vi.fn(async () => false);
  act(() => render(h(ShortcutField, { value: "Shift+Super+Space", onSave, onReset: () => {} }), root));
  act(() => { button("Change").click(); });
  press({ key: "F8", code: "F8" });
  await act(async () => { button("Save").click(); });
  await settle();
  expect(onSave).toHaveBeenCalledWith("F8");
  expect(preview()).not.toBeNull();
  expect(button("Save").disabled).toBe(false);
});

it("holds Mini's own keys back while it records, and only then", async () => {
  act(() => render(h(ShortcutField, { value: "Shift+Super+Space", onSave: async () => true, onReset: () => {} }), root));
  act(() => { button("Change").click(); });
  expect(recordingChord.value).toBe(true);
  press({ key: "F8", code: "F8" });
  expect(recordingChord.value).toBe(false);
  act(() => { button("Cancel").click(); });
  act(() => { button("Change").click(); });
  act(() => render(null, root));
  expect(recordingChord.value).toBe(false);
});

it("stops when the person leaves it, by Tab or by a press somewhere else, and takes nothing typed there", () => {
  act(() => render(h(ShortcutField, { value: "Shift+Super+Space", onSave: async () => true, onReset: () => {} }), root));
  act(() => { button("Change").click(); });
  const tab = new KeyboardEvent("keydown", { key: "Tab", code: "Tab", cancelable: true });
  act(() => { window.dispatchEvent(tab); });
  expect(tab.defaultPrevented).toBe(false);
  expect(root.textContent).not.toContain("Press the keys");
  act(() => { button("Change").click(); });
  act(() => { document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
  expect(root.textContent).not.toContain("Press the keys");
  const letter = new KeyboardEvent("keydown", { key: "a", code: "KeyA", cancelable: true });
  act(() => { window.dispatchEvent(letter); });
  expect(letter.defaultPrevented).toBe(false);
});

it("does not take a key that something else has, and says what has it", async () => {
  act(() => render(h(ShortcutField, { value: "F9", onSave: async () => true, onReset: () => {} }), root));
  await settle();
  act(() => { button("Change").click(); });
  press({ key: "k", code: "KeyK", ctrlKey: true }); // the command bar
  expect(root.textContent).toMatch(/Ctrl\+K is the key for .+\. Press another\./);
  press({ key: "c", code: "KeyC", ctrlKey: true });
  expect(root.textContent).toContain("Ctrl+C belongs to ");
  expect(findButton("Save")).toBeUndefined();
  // The one it came with is always there to go back to.
  press({ key: " ", code: "Space", ctrlKey: true, shiftKey: true });
  expect(findButton("Save")).toBeDefined();
});
