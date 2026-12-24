// @vitest-environment happy-dom
// One key to the newest notification's button and back (frame/toastKey.ts), so an Undo can be pressed before it goes: from the page,
// an app's frame and a native web page, and the notification waits while the keyboard is on it.
import { Dialog } from "@mini/kit";
import { signal } from "@preact/signals";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { politeText } from "../state/announce";
import { resetShortcutsForTest, shortcutKey, shortcutOs, shortcutPrefs } from "../state/shortcuts";
import { assign, bindingOf, formatChord, TOAST_GO } from "../state/shortcutsModel";
import { focusedId, layout, toast, toasts } from "../state/store";
import { must } from "../testSupport";
import { Toasts } from "./Overlays";
import { runPageRunKey } from "./runKeys";
import { goToToast } from "./toastKey";

vi.mock("./commandsLoader", async (orig) => ({ ...(await orig<Record<string, unknown>>()), runCommandSoon: (n: string) => { if (n === "toasts.go") goToToast(); return true; } }));

const at = () => document.activeElement as HTMLElement | null;
const settle = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const KEY: KeyboardEventInit = { key: "<", code: "Comma", shiftKey: true, ...(shortcutOs === "mac" ? { metaKey: true } : { ctrlKey: true }), bubbles: true, cancelable: true };
const press = async (init: KeyboardEventInit = KEY) => { let r = ""; await act(async () => { r = shortcutKey(new KeyboardEvent("keydown", init)); }); await settle(); return r; };

let page: HTMLElement;
let root: HTMLElement;
beforeEach(async () => {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  page = document.createElement("main");
  page.innerHTML = `<section class="pane" id="pane-a"><input id="field"></section>`;
  root = document.createElement("div");
  document.body.append(page, root);
  layout.value = { mode: 1, items: [{ id: "a", appId: "core", viewId: "settings", slot: "pane" }] };
  focusedId.value = "a";
  await act(async () => { render(h(Toasts, {}), root); });
  must(document.getElementById("field")).focus();
});
afterEach(async () => {
  await act(async () => { toasts.value = []; });
  act(() => { render(null, root); });
  page.remove(); root.remove();
  resetShortcutsForTest();
  document.querySelector("[aria-modal]")?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("goes to Undo, which waits there past its time, and back to the field once it is pressed", async () => {
  const undone = vi.fn();
  await act(async () => { toast("Note deleted", { action: "Undo", onAction: undone, ttl: 60 }); });
  expect(await press()).toBe("run");
  expect(at()?.textContent).toBe("Undo");
  await settle(200);
  expect(at()?.textContent).toBe("Undo");
  await act(async () => { at()?.click(); });
  await settle();
  expect(undone).toHaveBeenCalledTimes(1);
  expect(at()?.id).toBe("field");
});

it("the same key goes back and leaves the notification up; Escape puts it away and goes back", async () => {
  await act(async () => { toast("Note deleted", { action: "Undo", onAction: () => {} }); });
  await press();
  await press();
  expect(at()?.id).toBe("field");
  expect(toasts.value).toHaveLength(1);
  await press();
  act(() => { at()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await settle(200);
  expect(toasts.value).toHaveLength(0);
  expect(at()?.id).toBe("field");
});

it("goes back into the app's frame it was pressed in", async () => {
  const frame = document.createElement("iframe");
  frame.id = "app";
  page.append(frame);
  frame.focus();
  expect(at()?.id).toBe("app");
  await act(async () => { toast("Card moved", { action: "Undo", onAction: () => {} }); });
  await act(async () => { goToToast(); });
  expect(at()?.textContent).toBe("Undo");
  await act(async () => { at()?.click(); });
  await settle();
  expect(at()?.id).toBe("app");
});

it("gives a native web page the keyboard back when the key was pressed there", async () => {
  const posted: Record<string, unknown>[] = [];
  vi.stubGlobal("ipc", { postMessage: (m: string) => { posted.push(JSON.parse(m)); } });
  vi.stubGlobal("__MINI__", { desktop: true, platform: "linux" });
  await act(async () => { toast("Tab closed", { action: "Undo", onAction: () => {} }); });
  const name = must(bindingOf({}, TOAST_GO, "key", { os: shortcutOs, hyper: false }));
  await act(async () => { expect(runPageRunKey(name)).toBe(true); });
  expect(at()?.textContent).toBe("Undo");
  expect(posted).toContainEqual({ type: "runtime.focus", windowId: "main" });
  await act(async () => { at()?.click(); });
  await settle();
  expect(posted).toContainEqual({ type: "window", op: "pageKeyboard", instance: "a" });
});

it("waits for a dialog on its way out, and says so when one stays or there is nothing to go to", async () => {
  await act(async () => { goToToast(); });
  expect(politeText.value).toBe("There is no notification to go to.");
  expect(at()?.id).toBe("field");
  await act(async () => { toast("Note deleted", { action: "Undo", onAction: () => {} }); });
  const dialog = document.createElement("div");
  dialog.setAttribute("aria-modal", "true");
  document.body.append(dialog);
  await act(async () => { goToToast(); });
  await settle();
  expect(at()?.id).toBe("field");
  dialog.remove();
  await settle();
  expect(at()?.textContent).toBe("Undo");
  await press();
  document.body.append(dialog);
  await act(async () => { goToToast(); });
  await settle(1100);
  expect(at()?.id).toBe("field");
  expect(politeText.value).toBe("Close what is open first, then go to the notification.");
});

it("goes to a notification drawn over an open dialog, and back into that dialog", async () => {
  const closed = vi.fn(), box = document.createElement("div");
  document.body.append(box);
  const rules = signal(["Rule one", "Rule two"]);
  const Rules = () => h(Dialog, { title: "Team rules", onClose: closed, children: rules.value.map((r) => h("button", { key: r, type: "button" }, r)) });
  await act(async () => { render(h(Rules, {}), box); });
  await settle();
  const one = must([...box.ownerDocument.querySelectorAll<HTMLElement>(".mini-dialog button")].find((b) => b.textContent === "Rule one"));
  one.focus();
  await act(async () => { toast("Rule added", { action: "Undo", onAction: () => { rules.value = ["Rule two"]; } }); });
  await press();
  expect(at()?.textContent).toBe("Undo");
  // Escape is for the notification: it goes, the dialog stays, and the keyboard is where it was.
  const key = (k: string, shiftKey = false) => act(async () => { at()?.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true })); });
  await key("Escape");
  await settle(200);
  expect([toasts.value.length, closed.mock.calls.length, at()?.textContent]).toEqual([0, 0, "Rule one"]);
  // Undo takes the button away that the keyboard came from: it stays in the dialog.
  await act(async () => { toast("Rule added", { action: "Undo", onAction: () => { rules.value = ["Rule two"]; } }); });
  await press();
  await act(async () => { at()?.click(); });
  await settle(200);
  expect(at()?.textContent).toBe("Rule two");
  // Tab from its last button goes back into the dialog, not to the page behind.
  await act(async () => { toast("Rule added", { action: "Undo", onAction: () => {} }); });
  await press();
  must(at()?.closest(".mini-toast")?.querySelector<HTMLElement>("button.tx")).focus();
  await key("Tab");
  expect(!!at()?.closest(".mini-dialog")).toBe(true);
  act(() => { render(null, box); });
  box.remove();
});

it("the button names the key, and follows it when it is moved in Settings", async () => {
  await act(async () => { toast("Note deleted", { action: "Undo", onAction: () => {} }); });
  const undo = () => must([...root.querySelectorAll<HTMLElement>(".mini-toast button")].find((b) => b.textContent === "Undo"));
  expect(undo().title).toContain(formatChord("Mod+Shift+,", shortcutOs));
  await act(async () => { shortcutPrefs.value = { overrides: assign({}, TOAST_GO, "key", "Mod+Alt+U", { os: shortcutOs, hyper: false }), capsHyper: false }; });
  expect(undo().title).toContain(formatChord("Mod+Alt+U", shortcutOs));
  expect(undo().getAttribute("aria-keyshortcuts")).toMatch(/\+U$/);
  await act(async () => { shortcutPrefs.value = { overrides: assign({}, TOAST_GO, "key", null, { os: shortcutOs, hyper: false }), capsHyper: false }; });
  expect(undo().hasAttribute("aria-keyshortcuts")).toBe(false);
});
