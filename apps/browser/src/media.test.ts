import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "./core/types";

vi.mock("./webview", () => ({ wv: { setMuted: vi.fn(), eval: vi.fn() } }));
vi.mock("./live", () => ({ quietToast: vi.fn() }));
const evalIn = vi.fn();
vi.mock("./pages", async () => {
  const { signal } = await import("@preact/signals");
  return { pages: signal({}), evalIn: (...a: unknown[]) => evalIn(...a) };
});

const { pages } = await import("./pages");
const { tabs } = await import("./state");
const A = await import("./pageAudio");
const M = await import("./media");
const { mediaScript } = await import("./core/scripts");

const page = (extra: Record<string, unknown> = {}) => ({ wvId: "wv1", loadStart: 10, loading: false, ...extra });
const tab = (id: string, extra: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/`, title: id, ...extra } as Tab);
const setPages = (v: Record<string, unknown>) => { pages.value = v as never; };
const answer = (found: number, changed: number, playing = false) => ({ found, changed, playing });

beforeEach(() => {
  vi.useFakeTimers();
  evalIn.mockReset();
  setPages({ t1: page() });
  A.audible.value = new Set(["t1"]);
  A.clearMediaPaused("t1"); A.clearMediaPaused("t2");
});
afterEach(() => { vi.useRealTimers(); });

describe("controlTabMedia", () => {
  it("pauses, remembers the pause, and the tab stops being audible", async () => {
    evalIn.mockResolvedValueOnce(answer(1, 1));
    await M.controlTabMedia("t1", "pause");
    expect(evalIn).toHaveBeenCalledWith("t1", mediaScript("pause"));
    expect(A.mediaPaused.value.has("t1")).toBe(true);
    expect(A.audible.value.has("t1")).toBe(false);
  });

  it("says so when nothing is playing, and marks nothing", async () => {
    evalIn.mockResolvedValueOnce(answer(0, 0));
    await expect(M.controlTabMedia("t1", "pause")).rejects.toThrow("Nothing is playing sound in this tab now.");
    expect(A.mediaPaused.value.has("t1")).toBe(false);
  });

  it("a second press on a page Mini already paused is not an error and keeps the mark", async () => {
    evalIn.mockResolvedValueOnce(answer(1, 1)).mockResolvedValueOnce(answer(0, 0));
    await M.controlTabMedia("t1", "pause");
    await expect(M.controlTabMedia("t1", "pause")).resolves.toBeUndefined();
    expect(A.mediaPaused.value.has("t1")).toBe(true);
  });

  it("marks nothing when the page was replaced while the script ran", async () => {
    evalIn.mockImplementationOnce(async () => { setPages({ t1: page({ wvId: "wv9" }) }); return answer(1, 1); });
    await M.controlTabMedia("t1", "pause");
    expect(A.mediaPaused.value.has("t1")).toBe(false);
  });

  it("plays, waits, checks the page really plays, and clears the mark", async () => {
    A.markMediaPaused("t1", "wv1", 10, Date.now());
    evalIn.mockResolvedValueOnce(answer(1, 1)).mockResolvedValueOnce(answer(1, 0, true));
    const done = M.controlTabMedia("t1", "play");
    await vi.advanceTimersByTimeAsync(M.PLAY_CHECK_MS);
    await done;
    expect(evalIn.mock.calls.map((c) => c[1])).toEqual([mediaScript("play"), mediaScript("state")]);
    expect(A.mediaPaused.value.has("t1")).toBe(false);
  });

  it("keeps the mark and says so when the page refuses to play", async () => {
    A.markMediaPaused("t1", "wv1", 10, Date.now());
    evalIn.mockResolvedValueOnce(answer(1, 1)).mockResolvedValueOnce(answer(1, 0, false));
    const done = M.controlTabMedia("t1", "play").catch((e) => e);
    await vi.advanceTimersByTimeAsync(M.PLAY_CHECK_MS);
    expect(await done).toMatchObject({ name: "MediaError", message: "The page didn't let Mini start it. Press play in the page." });
    expect(A.mediaPaused.value.has("t1")).toBe(true);
  });

  it("clears the mark when the player is gone", async () => {
    A.markMediaPaused("t1", "wv1", 10, Date.now());
    evalIn.mockResolvedValueOnce(answer(0, 0));
    await expect(M.controlTabMedia("t1", "play")).rejects.toThrow("There's nothing to play in this tab.");
    expect(A.mediaPaused.value.has("t1")).toBe(false);
  });

  it("explains a tab it cannot reach: no page, an error, or an engine that returns no values", async () => {
    const reach = "Mini can't reach this tab's player. Use the page's own button.";
    setPages({});
    await expect(M.controlTabMedia("t1", "pause")).rejects.toThrow(reach);
    setPages({ t1: page() });
    evalIn.mockRejectedValueOnce(new Error("The page is not open yet."));
    await expect(M.controlTabMedia("t1", "pause")).rejects.toThrow(reach);
    evalIn.mockResolvedValueOnce(undefined);
    await expect(M.controlTabMedia("t1", "pause")).rejects.toThrow(reach);
  });

  it("takes an evaluate argument instead of the page layer", async () => {
    const own = vi.fn().mockResolvedValueOnce(answer(2, 2));
    await M.controlTabMedia("t1", "pause", own);
    expect(own).toHaveBeenCalledOnce();
    expect(evalIn).not.toHaveBeenCalled();
  });
});

describe("mediaStates", () => {
  const list: Tab[] = [tab("a"), tab("b"), tab("c"), tab("d", { private: true }), tab("e", { sleeping: true }), tab("f", { agent: true }), tab("g", { muted: true }), tab("h")];
  const map: Record<string, unknown> = Object.fromEntries(list.map((t) => [t.id, page()]));
  delete map.h; // this view runs no page for h

  it("says playing for sound, paused for a remembered pause, and nothing for tabs that cannot be controlled", () => {
    const s = M.mediaStates(map as never, list, new Set(["a", "d", "e", "f", "g", "h"]), new Set(["b", "d", "e", "h"]));
    expect(s).toEqual({ a: "playing", b: "paused" });
  });

  it("leaves out a tab whose page is still loading", () => {
    expect(M.mediaStates({ a: page({ loading: true }) } as never, [tab("a")], new Set(["a"]), new Set())).toEqual({});
  });
});

describe("toggleAllMedia", () => {
  beforeEach(() => {
    tabs.value = { ...tabs.value, tabs: [tab("t1"), tab("t2")] };
    setPages({ t1: page(), t2: page({ wvId: "wv2" }) });
  });

  it("pauses every playing tab", async () => {
    A.audible.value = new Set(["t1", "t2"]);
    evalIn.mockResolvedValue(answer(1, 1));
    await M.toggleAllMedia();
    expect(A.mediaPaused.value).toEqual(new Set(["t1", "t2"]));
  });

  it("resumes the tabs Mini paused when none plays", async () => {
    A.audible.value = new Set();
    A.markMediaPaused("t1", "wv1", 10, Date.now());
    evalIn.mockResolvedValueOnce(answer(1, 1)).mockResolvedValueOnce(answer(1, 0, true));
    const done = M.toggleAllMedia();
    await vi.advanceTimersByTimeAsync(M.PLAY_CHECK_MS);
    await done;
    expect(A.mediaPaused.value.has("t1")).toBe(false);
  });

  it("refuses with a plain sentence when there is nothing to pause or resume", async () => {
    A.audible.value = new Set();
    await expect(M.toggleAllMedia()).rejects.toThrow("Nothing is playing sound right now.");
  });

  it("carries on past one tab it cannot reach and counts the failures", async () => {
    A.audible.value = new Set(["t1", "t2"]);
    evalIn.mockRejectedValueOnce(new Error("x")).mockResolvedValueOnce(answer(1, 1));
    await expect(M.toggleAllMedia()).rejects.toThrow("Couldn't pause 1 of 2 tabs.");
    expect(A.mediaPaused.value).toEqual(new Set(["t2"]));
  });
});
