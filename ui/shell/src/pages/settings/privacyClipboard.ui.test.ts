// @vitest-environment happy-dom
// Settings, Privacy and data: Clipboard history (flow SRC-10). "Keep clipboard history" is on until turned off; off clears
// the history and what is copied now and saves the choice; Clear history clears on the press. Only in the desktop app.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const m = vi.hoisted(() => ({ desktop: true, saved: [] as Record<string, unknown>[], posted: [] as unknown[] }));
vi.mock("../../state/popWindows", async (orig) => ({
  ...(await orig<typeof import("../../state/popWindows")>()),
  isDesktop: () => m.desktop,
  postDesktop: (msg: unknown) => { m.posted.push(msg); },
}));
vi.mock("../../api/client", async (orig) => {
  const o = await orig<typeof import("../../api/client")>();
  return { ...o, api: { ...o.api, coreSettings: async () => ({}), saveCoreSettings: async (s: Record<string, unknown>) => { m.saved.push(s); } } };
});

import { ClipboardSection } from "./PrivacyClipboard";
import { applyClipboardKeep, clipboardHistory, clipboardKeep, receiveClipboardHistory } from "../../state/desktopBridge";
import { CLIP_KEEP_KEY } from "../../state/clipKeep";
import { must } from "../../testSupport";

let root: HTMLElement;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const toggle = () => must(root.querySelector<HTMLButtonElement>('[aria-label="Keep clipboard history"]'), "the switch");
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);
const mount = () => act(() => render(h(ClipboardSection, {}), root));

beforeEach(() => {
  m.desktop = true; m.saved = []; m.posted = [];
  clipboardKeep.value = null; clipboardHistory.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); clipboardKeep.value = null; clipboardHistory.value = []; });

it("is not shown outside the desktop app", () => {
  m.desktop = false;
  mount();
  expect(root.textContent).toBe("");
});

it("waits for the choice to be read before the switch can be pressed", () => {
  mount();
  expect(toggle().disabled).toBe(true);
  act(() => applyClipboardKeep({ keep: true, from: 0 }));
  expect(toggle().disabled).toBe(false);
});

it("on by default: says what is never kept and how many copies are kept", () => {
  applyClipboardKeep({ keep: true, from: 0 });
  receiveClipboardHistory([{ id: "a", text: "hello", copiedAt: 1 }, { id: "b", text: "Your login code is 5521", copiedAt: 2 }]);
  mount();
  expect(root.textContent).toContain("Clipboard history");
  expect(toggle().getAttribute("aria-checked")).toBe("true");
  expect(root.textContent).toContain("On. Passwords, one-time codes and keys are never kept.");
  expect(root.textContent).toContain("1 copy kept.");
});

it("turning it off clears the history and what is copied now, and saves the choice", async () => {
  applyClipboardKeep({ keep: true, from: 0 });
  receiveClipboardHistory([{ id: "a", text: "hello", copiedAt: 1 }]);
  mount();
  act(() => toggle().click());
  await flush();
  expect(toggle().getAttribute("aria-checked")).toBe("false");
  expect(clipboardHistory.value).toEqual([]);
  expect(m.posted).toContainEqual({ type: "clipboard.clear" });
  expect(m.saved).toEqual([{ [CLIP_KEEP_KEY]: { keep: false } }]);
  expect(root.textContent).toContain("Off. Nothing new is kept.");
  expect(must(button("Clear history"), "Clear history").disabled).toBe(true);
  // Turned back on: saved with the moment, and nothing is cleared.
  m.posted = [];
  act(() => toggle().click());
  await flush();
  expect(toggle().getAttribute("aria-checked")).toBe("true");
  expect((must(m.saved[1], "the second save")[CLIP_KEEP_KEY] as { keep: boolean; from: number }).from).toBeGreaterThan(0);
  expect(m.posted).toEqual([]);
});

it("Clear history clears on the press and says so", () => {
  applyClipboardKeep({ keep: true, from: 0 });
  receiveClipboardHistory([{ id: "a", text: "hello", copiedAt: 1 }, { id: "b", text: "world", copiedAt: 2 }]);
  mount();
  expect(root.textContent).toContain("2 copies kept.");
  act(() => must(button("Clear history"), "Clear history").click());
  expect(clipboardHistory.value).toEqual([]);
  expect(m.posted).toContainEqual({ type: "clipboard.clear" });
  expect(root.textContent).toContain("Cleared. The history and what was copied are empty.");
});
