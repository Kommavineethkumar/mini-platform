// Clearing the blank New Tab page you just left: when it closes, and every case where it must stay. Fake host, fake timers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const focusNote: { value: unknown; fail: boolean } = { value: undefined, fail: false };
const ctx: { workspace: string | undefined } = { workspace: "w1" };
const contextListeners = new Set<() => void>();
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, viewInstance: () => "me", viewId: () => "main", hostRole: async () => "server",
  mini: {
    get context() { return ctx; },
    on: (ev: string, fn: () => void) => { if (ev !== "context") return () => {}; contextListeners.add(fn); return () => { contextListeners.delete(fn); }; },
    kv: { get: vi.fn(async () => { if (focusNote.fail) throw new Error("busy"); return focusNote.value; }), set: async () => {}, delete: async () => {}, list: async () => [] },
  },
}));
vi.mock("./tabActions", () => ({ closeTab: vi.fn(async () => true) }));

const S = await import("./state");
const { startBlankClear, BLANK_CLEAR_DELAY_MS } = await import("./blankClear");
const W = await import("./startWidgets");
import type { Tab, TabsState } from "./core/types";

const web = (id: string): Tab => ({ id, url: `https://${id}.example/`, title: id, pinned: false, private: false, agent: false, lastActive: 0 });
const blank = (id: string, extra: Partial<Tab> = {}): Tab => ({ ...web(id), url: "mini://newtab", title: "New Tab", ...extra });
const show = (list: Tab[], activeId: string) => { S.tabs.value = { tabs: list, groups: [], activeId, rev: S.tabs.peek().rev + 1 } as TabsState; };
const close = vi.fn(async (_id: string) => true);
const pass = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); };
let stop: (() => void) | undefined;
const start = () => { stop = startBlankClear({ close }); return stop; };
/** Open a Start page, then move to a web page: the Start page has just been left. */
const leaveBlank = (extra: Partial<Tab> = {}) => {
  show([web("a"), blank("b", extra)], "b");
  start();
  show([web("a"), blank("b", extra)], "a");
};

beforeEach(() => {
  vi.useFakeTimers();
  close.mockClear(); close.mockImplementation(async () => true);
  focusNote.value = undefined; focusNote.fail = false; ctx.workspace = "w1"; contextListeners.clear();
  S.ready.value = true;
  S.settings.value = { ...S.settings.value, startWidgets: false };
  W.resetStartWidgets();
});
afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); });

describe("closing the blank page you left", () => {
  it("closes it 5 seconds after you leave", async () => {
    leaveBlank();
    await pass(BLANK_CLEAR_DELAY_MS - 100);
    expect(close).not.toHaveBeenCalled();
    await pass(200);
    expect(close).toHaveBeenCalledExactlyOnceWith("b");
  });

  it("does not close it when you come back within 5 seconds", async () => {
    leaveBlank();
    await pass(2000);
    show([web("a"), blank("b")], "b");
    await pass(BLANK_CLEAR_DELAY_MS * 2);
    expect(close).not.toHaveBeenCalled();
  });

  it("does not close a page you pass over and come back to", async () => {
    leaveBlank();
    show([web("a"), blank("b")], "b");
    show([web("a"), blank("b")], "a");
    await pass(BLANK_CLEAR_DELAY_MS - 100);
    show([web("a"), blank("b")], "b");
    await pass(1000);
    expect(close).not.toHaveBeenCalled();
  });

  it("does not close it when it was given an address during the wait", async () => {
    leaveBlank();
    show([web("a"), { ...web("b"), url: "https://b.example/" }], "a");
    await pass(BLANK_CLEAR_DELAY_MS + 100);
    expect(close).not.toHaveBeenCalled();
  });

  it("does not close it when it was named, pinned or grouped during the wait", async () => {
    leaveBlank();
    show([web("a"), blank("b", { name: "Reading" })], "a");
    await pass(BLANK_CLEAR_DELAY_MS + 100);
    expect(close).not.toHaveBeenCalled();
  });

  it("does not close it when it is gone already", async () => {
    leaveBlank();
    show([web("a")], "a");
    await pass(BLANK_CLEAR_DELAY_MS + 100);
    expect(close).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<Tab>]>([
    ["named", { name: "Reading" }], ["pinned", { pinned: true }], ["grouped", { group: "g" }], ["private", { private: true }],
    ["agent", { agent: true }], ["peek", { peek: true }], ["snoozed", { snoozedUntil: 5 }], ["opened from a link", { parentId: "a" }],
  ])("never closes a %s blank page", async (_n, extra) => {
    leaveBlank(extra);
    await pass(BLANK_CLEAR_DELAY_MS + 100);
    expect(close).not.toHaveBeenCalled();
  });

  it("never closes a page with an address", async () => {
    show([web("a"), web("b")], "b");
    start();
    show([web("a"), web("b")], "a");
    await pass(BLANK_CLEAR_DELAY_MS + 100);
    expect(close).not.toHaveBeenCalled();
  });

  it("only looks at the page just left: a blank you never visited stays", async () => {
    show([web("a"), blank("z")], "a");
    start();
    show([web("a"), blank("z")], "a");
    await pass(BLANK_CLEAR_DELAY_MS + 100);
    expect(close).not.toHaveBeenCalled();
  });

  it("does nothing before Browser has its tabs back", async () => {
    S.ready.value = false;
    leaveBlank();
    await pass(BLANK_CLEAR_DELAY_MS + 100);
    expect(close).not.toHaveBeenCalled();
  });

  it("does not close a page another view showed a moment ago", async () => {
    focusNote.value = { instance: "other", tabId: "b", at: Date.now() };
    leaveBlank();
    await pass(BLANK_CLEAR_DELAY_MS + 100);
    expect(close).not.toHaveBeenCalled();
  });

  it("closes it when the other view's note is old, is about another tab, or is this view's own", async () => {
    for (const note of [{ instance: "other", tabId: "b", at: Date.now() - 20_000 }, { instance: "other", tabId: "a", at: Date.now() }, { instance: "me", tabId: "b", at: Date.now() }]) {
      close.mockClear(); focusNote.value = note;
      leaveBlank();
      await pass(BLANK_CLEAR_DELAY_MS + 100);
      expect(close).toHaveBeenCalledWith("b");
      stop?.(); show([web("a")], "a");
    }
  });

  it("closes it when the other view's note cannot be read", async () => {
    focusNote.fail = true;
    leaveBlank();
    await pass(BLANK_CLEAR_DELAY_MS + 100);
    expect(close).toHaveBeenCalledWith("b");
  });

  it("swallows a failed close without a retry", async () => {
    close.mockRejectedValue(new Error("busy"));
    leaveBlank();
    await pass(BLANK_CLEAR_DELAY_MS * 5);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("stops its timers when stopped", async () => {
    leaveBlank();
    stop?.();
    await pass(BLANK_CLEAR_DELAY_MS + 100);
    expect(close).not.toHaveBeenCalled();
  });

  it("drops a waiting page on a workspace switch", async () => {
    leaveBlank();
    ctx.workspace = "w2";
    for (const fn of contextListeners) fn();
    await pass(BLANK_CLEAR_DELAY_MS + 100);
    expect(close).not.toHaveBeenCalled();
  });

  it("waits while the window is hidden and looks again when it is shown", async () => {
    const vis = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    leaveBlank();
    await pass(BLANK_CLEAR_DELAY_MS * 3);
    expect(close).not.toHaveBeenCalled();
    vis.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await pass(BLANK_CLEAR_DELAY_MS + 100);
    expect(close).toHaveBeenCalledWith("b");
    vis.mockRestore();
  });
});

describe("a Start page that shows Dashboard widgets", () => {
  const cardsOn = () => { S.settings.value = { ...S.settings.value, startWidgets: true }; };
  it("stays while the cards have not been read for this workspace", async () => {
    cardsOn();
    leaveBlank();
    await pass(BLANK_CLEAR_DELAY_MS + 100);
    expect(close).not.toHaveBeenCalled();
  });
  it("stays when it shows cards", async () => {
    cardsOn();
    W.startWidgets.value = { status: "ready", widgets: [{ id: "w", title: "t", lines: [] } as never], workspace: "w1" };
    leaveBlank();
    await pass(BLANK_CLEAR_DELAY_MS + 100);
    expect(close).not.toHaveBeenCalled();
  });
  it("stays when it shows the line asking to open the Dashboard", async () => {
    cardsOn();
    W.startWidgets.value = { status: "ready", widgets: [], workspace: "w1", stale: true };
    leaveBlank();
    await pass(BLANK_CLEAR_DELAY_MS + 100);
    expect(close).not.toHaveBeenCalled();
  });
  it("closes when it is ready and empty", async () => {
    cardsOn();
    W.startWidgets.value = { status: "ready", widgets: [], workspace: "w1" };
    leaveBlank();
    await pass(BLANK_CLEAR_DELAY_MS + 100);
    expect(close).toHaveBeenCalledWith("b");
  });
});
