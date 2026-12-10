// Clipboard history, the safe parts (SRC-10): reading and saving "Keep clipboard history".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  saved: [] as Record<string, unknown>[],
  failSave: false,
  failRead: false,
  taps: new Set<(ev: { type: string; keys?: unknown }) => void>(),
  posted: [] as unknown[],
  invalidated: 0,
}));

vi.mock("../api/client", () => ({
  api: {
    coreSettings: vi.fn(async () => { if (h.failRead) throw new Error("offline"); return h.settings; }),
    saveCoreSettings: vi.fn(async (s: Record<string, unknown>) => { if (h.failSave) throw new Error("no"); h.saved.push(s); h.settings = { ...h.settings, ...s }; }),
  },
  invalidateCoreSettingsCache: () => { h.invalidated++; },
}));
vi.mock("./store", () => ({
  eventTaps: h.taps,
  failToast: vi.fn(),
  readSetting: (s: Record<string, unknown> | null, k: string, f: unknown) => (s && k in s ? s[k] : f),
}));
vi.mock("./popWindows", () => ({ postDesktop: (m: unknown) => { h.posted.push(m); }, isDesktop: () => true }));

import { failToast } from "./store";
import { CLIP_KEEP_KEY } from "./clipKeep";
import { __resetClipKeepForTests, loadClipKeep, setKeepClipboard, wireClipKeep } from "./clipKeepStore";
import { clipboardHistory, clipboardKeep, receiveClipboardHistory, shownClipboard } from "./desktopBridge";

const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

beforeEach(() => {
  h.settings = {}; h.saved = []; h.failSave = false; h.failRead = false; h.taps.clear(); h.posted = []; h.invalidated = 0;
  __resetClipKeepForTests();
  clipboardHistory.value = [];
});
afterEach(() => { vi.clearAllMocks(); });

describe("reading the choice", () => {
  it("nothing saved reads as on, as Mini has always been", async () => {
    await loadClipKeep();
    expect(clipboardKeep.value).toEqual({ keep: true, from: 0 });
  });
  it("a saved Off is applied", async () => {
    h.settings = { [CLIP_KEEP_KEY]: { keep: false } };
    await loadClipKeep();
    expect(clipboardKeep.value).toEqual({ keep: false, from: 0 });
  });
  it("offline: a window that read nothing takes the default; one that read Off keeps it", async () => {
    h.failRead = true;
    await loadClipKeep();
    expect(clipboardKeep.value).toEqual({ keep: true, from: 0 });
    clipboardKeep.value = { keep: false, from: 0 };
    await loadClipKeep();
    expect(clipboardKeep.value).toEqual({ keep: false, from: 0 });
  });
  it("fresh (the floating palette) skips the settings cache", async () => {
    await loadClipKeep(true);
    expect(h.invalidated).toBe(1);
  });
  it("the main window reads again when another window changes it", async () => {
    wireClipKeep();
    await flush();
    expect(clipboardKeep.value?.keep).toBe(true);
    h.settings = { [CLIP_KEEP_KEY]: { keep: false } };
    for (const tap of h.taps) tap({ type: "settings.changed", keys: ["appearance"] });
    await flush();
    expect(clipboardKeep.value?.keep).toBe(true); // another key: not read again
    for (const tap of h.taps) tap({ type: "settings.changed", keys: [CLIP_KEEP_KEY] });
    await flush();
    expect(clipboardKeep.value?.keep).toBe(false);
  });
});

describe("turning it off and on", () => {
  it("off clears the history and what is copied now, saves, and drops later copies", async () => {
    await loadClipKeep();
    receiveClipboardHistory([{ id: "c1", text: "hello", copiedAt: 10 }]);
    expect(shownClipboard.value).toHaveLength(1);
    expect(await setKeepClipboard(false, 500)).toBe(true);
    expect(shownClipboard.value).toEqual([]);
    expect(h.posted).toContainEqual({ type: "clipboard.clear" });
    expect(h.saved).toEqual([{ [CLIP_KEEP_KEY]: { keep: false } }]);
    receiveClipboardHistory([{ id: "c2", text: "later", copiedAt: 600 }]);
    expect(clipboardHistory.value).toEqual([]);
  });
  it("on starts from that moment, so copies the desktop kept while off are not shown", async () => {
    h.settings = { [CLIP_KEEP_KEY]: { keep: false } };
    await loadClipKeep();
    expect(await setKeepClipboard(true, 1000)).toBe(true);
    expect(h.saved).toEqual([{ [CLIP_KEEP_KEY]: { keep: true, from: 1000 } }]);
    expect(h.posted).toEqual([]); // turning on clears nothing
    receiveClipboardHistory([{ id: "new", text: "after", copiedAt: 1200 }, { id: "old", text: "while off", copiedAt: 800 }]);
    expect(shownClipboard.value.map((e) => e.id)).toEqual(["new"]);
  });
  it("a failed save brings the earlier choice back and says so", async () => {
    h.settings = { [CLIP_KEEP_KEY]: { keep: false } };
    await loadClipKeep();
    h.failSave = true;
    expect(await setKeepClipboard(true, 1000)).toBe(false);
    expect(clipboardKeep.value).toEqual({ keep: false, from: 0 });
    expect(failToast).toHaveBeenCalledTimes(1);
  });
  it("a read still in flight does not undo a press made meanwhile", async () => {
    h.settings = { [CLIP_KEEP_KEY]: { keep: true } };
    const reading = loadClipKeep();
    await setKeepClipboard(false, 5);
    await reading;
    expect(clipboardKeep.value?.keep).toBe(false);
  });
});
