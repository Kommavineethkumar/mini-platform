// X-ray, keep on (Labs): a tab the person chose to keep shows the outlines on each new page in it and in a new page view
// for it; a closed tab is forgotten; with the switch off every kept page is told to stop and nothing stays kept.
import { describe, expect, it, vi } from "vitest";
import type { Signal } from "@preact/signals";

const h = vi.hoisted(() => ({ overlay: [] as [string, unknown][], listeners: [] as ((e: unknown) => void)[] }));
vi.mock("./state", async () => ({ settings: (await import("@preact/signals")).signal({ labsXray: true }) }));
vi.mock("./pages", async () => ({ pages: (await import("@preact/signals")).signal<Record<string, { wvId?: string }>>({ t1: { wvId: "w1" }, t2: { wvId: "w2" } }) }));
vi.mock("./webview", () => ({
  wv: {
    overlay: async (id: string, a: unknown) => { h.overlay.push([id, a]); return {}; },
    onEvent: (fn: (e: unknown) => void) => { h.listeners.push(fn); return () => {}; },
  },
}));

const { startXrayKeep } = await import("./xrayKeep");
const { keepXray, xrayKept } = await import("./xrayKeepState");
const { keepWatch, watchKept } = await import("./xrayWatchKept");
const { keptWatchOf, watchBase, watchDelta } = await import("./core/xrayWatch");
const { settings } = (await import("./state")) as unknown as { settings: Signal<{ labsXray: boolean }> };
const { pages } = (await import("./pages")) as unknown as { pages: Signal<Record<string, { wvId?: string }>> };
const emit = (e: unknown) => { for (const f of h.listeners) f(e); };
const load = (id: string) => emit({ type: "webview.event", id, event: "loaded" });

describe("X-ray keep on", () => {
  it("shows nothing until a press keeps a tab, then shows its outlines on each new page there and nowhere else", () => {
    startXrayKeep();
    load("w1");
    expect(h.overlay, "nothing kept, nothing asked").toEqual([]);
    keepXray("t1", true);
    expect(h.overlay).toEqual([["w1", { xray: true }]]);
    h.overlay.length = 0;
    load("w1");
    emit({ type: "webview.event", id: "w1", event: "title" });
    load("w2");
    emit({ type: "webview.event", id: "w1", event: "loading", loading: false });
    expect(h.overlay, "a new document in the kept tab, not another tab's").toEqual([["w1", { xray: true }], ["w1", { xray: true }]]);
    h.overlay.length = 0;
    pages.value = { ...pages.value, t1: { wvId: "w1b" } };
    expect(h.overlay, "a new page view for the kept tab").toEqual([["w1b", { xray: true }]]);
    h.overlay.length = 0;
    keepXray("t1", false);
    load("w1b");
    expect(h.overlay, "unticked: no more").toEqual([]);
  });

  it("forgets a closed tab", () => {
    keepXray("t2", true);
    expect(xrayKept.value.has("t2")).toBe(true);
    const { t2: _gone, ...rest } = pages.value;
    pages.value = rest;
    expect(xrayKept.value.has("t2")).toBe(false);
    pages.value = { ...pages.value, t2: { wvId: "w2" } };
    h.overlay.length = 0;
    load("w2");
    expect(h.overlay, "the same tab id again starts unkept").toEqual([]);
  });

  it("tells every kept page to stop and keeps nothing when the switch goes off", () => {
    keepXray("t1", true);
    h.overlay.length = 0;
    settings.value = { labsXray: false };
    expect(h.overlay).toEqual([["w1b", { xray: false }]]);
    expect(xrayKept.value.size).toBe(0);
    h.overlay.length = 0;
    load("w1b");
    expect(h.overlay).toEqual([]);
    settings.value = { labsXray: true };
    expect(h.overlay, "back on: still nothing kept").toEqual([]);
  });

  it("forgets what a stopped watch saw for a closed tab, and all of it when the switch goes off", () => {
    const none = { sites: [], requests: 0, more: 0, complete: true };
    const k = (wvId: string) => keptWatchOf({ wvId, since: 1, forMs: 2000, delta: watchDelta(watchBase(none, 1), none), seen: {}, restarted: false });
    pages.value = { t1: { wvId: "w1" }, t2: { wvId: "w2" } };
    keepWatch("t1", k("w1"));
    keepWatch("t2", k("w2"));
    pages.value = { t1: { wvId: "w1" } };
    expect(Object.keys(watchKept.value)).toEqual(["t1"]);
    settings.value = { labsXray: false };
    expect(watchKept.value).toEqual({});
    settings.value = { labsXray: true };
  });
});
