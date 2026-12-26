// @vitest-environment happy-dom
// Clipboard history, the safe parts (flow SRC-10), in the palette: copies that look like a password, a one-time code or a
// key are never listed (only how many were left out is said), and with "Keep clipboard history" off the Clipboard scope
// says so and offers Turn on, and no copy is listed anywhere.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, paletteOpen } from "../state/store";
import { clipboardHistory, clipboardKeep, paletteSession, receiveClipboardHistory } from "../state/desktopBridge";
import { CLIP_KEEP_KEY } from "../state/clipKeep";
import { __resetClipKeepForTests } from "../state/clipKeepStore";
import { Palette } from "./Palette";
import { must } from "../testSupport";

const h2 = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, saved: [] as Record<string, unknown>[] }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      actions: async () => [], coreSettings: async () => h2.settings, iconUrl: () => "",
      saveCoreSettings: async (s: Record<string, unknown>) => { h2.saved.push(s); h2.settings = { ...h2.settings, ...s }; },
      usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}),
    },
  };
});

const PUSH = [
  { id: "c1", text: "dark-mode tokens v2", copiedAt: Date.now() - 4 * 60_000 },
  { id: "c2", text: "Your verification code is 482913", copiedAt: Date.now() - 6 * 60_000 },
  { id: "c3", text: "https://harbour.dev/release", copiedAt: Date.now() - 11 * 60_000 },
  { id: "c4", text: "correct-horse", copiedAt: Date.now() - 12 * 60_000, concealed: true },
];

let root: HTMLElement;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const rows = () => [...root.querySelectorAll<HTMLElement>('[role="option"] .tl .a')].map((e) => e.textContent);
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const mount = async () => { act(() => render(h(Palette, { standalone: true }), root)); await flush(); };
const toClipboard = async () => { act(() => must(button("Clipboard"), "the Clipboard scope").click()); await flush(); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  h2.settings = {}; h2.saved = [];
  __resetClipKeepForTests();
  clipboardHistory.value = [];
  apps.value = [];
  paletteSession.value = { shown: true, locked: false, seq: 1 };
  paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  paletteOpen.value = false;
  clipboardHistory.value = [];
  __resetClipKeepForTests();
  vi.unstubAllGlobals();
});

describe("SRC-10 in the palette", () => {
  it("lists ordinary copies, never a code or a concealed copy, and says how many were left out", async () => {
    receiveClipboardHistory(PUSH);
    await mount();
    await toClipboard();
    // A copied link is shown without its scheme: the row has room for the part that tells links apart.
    expect(rows()).toEqual(["dark-mode tokens v2", "harbour.dev/release"]);
    expect(root.textContent).toContain("2 copies that looked like passwords, codes or keys were not kept.");
    expect(root.textContent).not.toContain("482913");
    expect(root.textContent).not.toContain("correct-horse");
    expect(button("Clear clipboard history")).toBeTruthy();
  });

  it("off: the Clipboard scope says so, lists nothing anywhere, and Turn on saves the choice from now", async () => {
    h2.settings = { [CLIP_KEEP_KEY]: { keep: false } };
    receiveClipboardHistory(PUSH);
    await mount();
    expect(clipboardKeep.value).toEqual({ keep: false, from: 0 });
    expect(rows()).not.toContain("dark-mode tokens v2"); // the All scope
    await toClipboard();
    expect(rows()).toEqual([]);
    expect(root.textContent).toContain("Clipboard history is off.");
    expect(root.textContent).toContain("Passwords, one-time codes and keys are never kept.");
    expect(button("Clear clipboard history")).toBeUndefined();
    const before = Date.now();
    act(() => must(button("Turn on"), "Turn on").click());
    await flush();
    const saved = h2.saved[0]?.[CLIP_KEEP_KEY] as { keep: boolean; from: number };
    expect(saved.keep).toBe(true);
    expect(saved.from).toBeGreaterThanOrEqual(before);
    expect(root.textContent).not.toContain("Clipboard history is off.");
    // What the desktop kept while it was off is not shown; a copy made after Turn on is.
    receiveClipboardHistory([{ id: "n1", text: "after turning on", copiedAt: Date.now() + 1000 }, ...PUSH]);
    await flush();
    expect(rows()).toEqual(["after turning on"]);
  });

  it("the choice is read afresh each time the floating palette is shown", async () => {
    receiveClipboardHistory(PUSH);
    await mount();
    await toClipboard();
    expect(rows()).toHaveLength(2);
    h2.settings = { [CLIP_KEEP_KEY]: { keep: false } };
    act(() => { paletteSession.value = { shown: true, locked: false, seq: 2 }; });
    await flush();
    await toClipboard();
    expect(rows()).toEqual([]);
    expect(root.textContent).toContain("Clipboard history is off.");
  });
});
