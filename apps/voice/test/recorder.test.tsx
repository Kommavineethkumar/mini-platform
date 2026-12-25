// @vitest-environment happy-dom
// Flow VOI-08 (settings.html#flow=VOI-08): a new talk shortcut is not kept on the key press. It shows how macOS, Windows and Linux
// say it; Save keeps it and says how to try it; Cancel leaves the old one; a refused save keeps the chord on offer.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_SHORTCUT, shortcutLabel, detectPlatform } from "@mini/sdk/shortcut";
import { ShortcutRecorder } from "../src/ui/Recorder";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });
const findButton = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === name);
const button = (name: string): HTMLButtonElement => { const b = findButton(name); if (!b) throw new Error(`no ${name} button`); return b; };
const press = (init: KeyboardEventInit) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { cancelable: true, ...init })); });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

it("shows the new chord on each platform and keeps nothing until Save", async () => {
  const onChange = vi.fn(async () => true);
  await act(() => render(<ShortcutRecorder value="Shift+Super+Space" onChange={onChange} />, root));
  await act(() => { button("Change").click(); });
  press({ key: "M", code: "KeyM", ctrlKey: true, altKey: true });
  expect(onChange).not.toHaveBeenCalled();
  const group = root.querySelector('fieldset[aria-label="How each platform says it"]');
  expect(group?.textContent).toContain("macOS⌃⌥M");
  expect(group?.textContent).toContain("WindowsCtrl+Alt+M");
  expect(group?.textContent).toContain("LinuxCtrl+Alt+M");
  await act(() => { button("Save").click(); });
  await flush();
  expect(onChange).toHaveBeenCalledWith("Ctrl+Alt+KeyM");
  expect(root.querySelector(".rec-note.ok")?.textContent).toBe(`Saved. Hold ${shortcutLabel("Ctrl+Alt+KeyM", detectPlatform())} and speak to try it.`);
  expect(root.querySelector('fieldset[aria-label="How each platform says it"]')).toBeNull();
});

it("Cancel leaves the old shortcut, and a chord with no modifier is refused before any preview", async () => {
  const onChange = vi.fn(async () => true);
  await act(() => render(<ShortcutRecorder value="Shift+Super+Space" onChange={onChange} />, root));
  await act(() => { button("Change").click(); });
  press({ key: " ", code: "Space" });
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("Add a modifier key");
  expect(root.querySelector('fieldset[aria-label="How each platform says it"]')).toBeNull();
  press({ key: " ", code: "Space", ctrlKey: true, shiftKey: true });
  expect(root.querySelector('fieldset[aria-label="How each platform says it"]')).not.toBeNull();
  await act(() => { button("Cancel").click(); });
  expect(onChange).not.toHaveBeenCalled();
  expect(root.querySelector(".rec-row")?.textContent).toContain(shortcutLabel("Shift+Super+Space", detectPlatform()));
});

it("a save that was not kept says nothing about saving and keeps the chord on offer", async () => {
  const onChange = vi.fn(async () => false);
  await act(() => render(<ShortcutRecorder value="Shift+Super+Space" onChange={onChange} />, root));
  await act(() => { button("Change").click(); });
  press({ key: "F8", code: "F8" });
  await act(() => { button("Save").click(); });
  await flush();
  expect(onChange).toHaveBeenCalledWith("F8");
  expect(root.querySelector(".rec-note.ok")).toBeNull();
  expect(findButton("Save")).toBeDefined();
});

it("says the chord it took, and Cancel keeps the keyboard in the row", async () => {
  await act(() => render(<ShortcutRecorder value={DEFAULT_SHORTCUT} onChange={async () => true} />, root));
  button("Change").focus();
  await act(() => { button("Change").click(); });
  press({ key: "M", code: "KeyM", ctrlKey: true, altKey: true });
  expect(root.querySelector('.sr-only[role="status"]')?.textContent).toBe(`${shortcutLabel("Ctrl+Alt+KeyM", detectPlatform())}. Press Save to keep it, or Esc to keep your old shortcut.`);
  button("Cancel").focus();
  await act(() => { button("Cancel").click(); });
  await flush();
  expect(document.activeElement).toBe(button("Change"));
});
