// X-ray hold follows the page that the Browser actually installed, including a fast create whose load was buffered.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PageInfo } from "./pages";

const h = vi.hoisted(() => ({
  overlay: [] as [string, unknown][],
  listeners: [] as ((e: unknown) => void)[],
  wait: undefined as undefined | { id: string; promise: Promise<unknown> },
}));
vi.mock("./state", async () => ({ settings: (await import("@preact/signals")).signal({ labsXray: false }) }));
vi.mock("./pages", async () => ({ pages: (await import("@preact/signals")).signal<Record<string, PageInfo>>({}) }));
vi.mock("./webview", () => ({
  wv: {
    overlay: async (id: string, a: unknown) => {
      h.overlay.push([id, a]);
      if (h.wait?.id === id) { const waiting = h.wait.promise; h.wait = undefined; return waiting; }
      return {};
    },
    onEvent: (fn: (e: unknown) => void) => { h.listeners.push(fn); return () => {}; },
  },
}));

const { startXrayHold, resetXrayHoldForTests } = await import("./xrayHold");
const { settings } = await import("./state");
const { pages } = await import("./pages");
const enabled = (on: boolean) => { settings.value = { ...settings.peek(), labsXray: on }; };
const map = (all: Record<string, PageInfo>) => { pages.value = all; };
const report = (id: string, event: string) => { for (const f of h.listeners) f({ type: "webview.event", id, event }); };
const page = (wvId: string, loadCompletion?: number, loading = false): PageInfo => ({ wvId, loading, loadStart: 100, loadCompletion });
const command = (id: string, on: boolean): [string, unknown] => [id, { xrayHold: on }];
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const defer = () => {
  let resolve!: (v: unknown) => void, reject!: (e: Error) => void;
  const promise = new Promise((y, n) => { resolve = y; reject = n; });
  return { promise, resolve, reject };
};

beforeEach(() => {
  resetXrayHoldForTests();
  h.listeners.length = 0; h.overlay.length = 0; h.wait = undefined;
  enabled(false); map({});
});

describe("X-ray hold to see", () => {
  it("arms a fast create whose raw loaded event was buffered before the create reply installed the page", async () => {
    startXrayHold();
    enabled(true);
    const create = defer();
    // Same ordering as pages.ts: the Browser buffers a load for the unknown ID, waits for the reply,
    // installs the mapping, then directly replays only its own event handler.
    const buffered = ["loaded"];
    const installing = create.promise.then(() => {
      map({ t1: page("w1", undefined, false) });
      for (const event of buffered) if (event === "loaded") map({ t1: page("w1", 1) });
    });
    report("w1", "loaded"); // the other event subscriber hears this while no tab owns that ID
    expect(h.overlay).toEqual([]);
    create.resolve({});
    await installing;
    await settle();
    expect(h.overlay).toContainEqual(command("w1", true));
    expect(h.overlay.every(([id, a]) => id === "w1" && (a as { xrayHold: boolean }).xrayHold)).toBe(true);
  });

  it("arms already open and subsequently adopted settled pages, not unrelated progress or an unmapped raw event", async () => {
    map({ a: page("w1", 1), b: { loading: false } });
    startXrayHold();
    expect(h.overlay).toEqual([]);
    enabled(true);
    await settle();
    expect(h.overlay).toEqual([command("w1", true)]);
    h.overlay.length = 0;
    map({ a: { ...page("w1", 1), progress: 0.5 }, b: page("w2", undefined, false) });
    await settle();
    expect(h.overlay).toEqual([command("w2", true)]);
    report("retired", "loaded");
    report("w1", "loaded"); // old host event rejected by the pages owner; no accepted state change
    await settle();
    expect(h.overlay).toEqual([command("w2", true)]);
    enabled(false);
    await settle();
    expect(h.overlay).toEqual([command("w2", true), command("w1", false), command("w2", false)]);
    map({ a: page("w3", 1) });
    await settle();
    expect(h.overlay).toHaveLength(3); // no page-agent injection just for an ordinary new Off page
  });

  it("rearms each accepted document completion even on the same address and on a catch-up loading false", async () => {
    map({ a: page("w1", 1) });
    startXrayHold(); enabled(true); await settle();
    h.overlay.length = 0;
    map({ a: page("w1", 1, true) });
    await settle();
    expect(h.overlay).toEqual([]);
    map({ a: page("w1", 1, false) });
    await settle();
    expect(h.overlay).toEqual([command("w1", true)]);
    map({ a: page("w1", 2, false) }); // same loadStart, distinct accepted completion
    await settle();
    expect(h.overlay).toEqual([command("w1", true), command("w1", true)]);
  });

  it("orders an observed Off then On behind an in-flight arm, with no stale receipt rearming while Off", async () => {
    const held = defer();
    h.wait = { id: "w1", promise: held.promise };
    map({ a: page("w1", 1) });
    startXrayHold(); enabled(true);
    expect(h.overlay).toEqual([command("w1", true)]);
    enabled(false); enabled(true);
    await settle();
    expect(h.overlay).toEqual([command("w1", true)]);
    held.resolve({});
    await settle();
    expect(h.overlay).toEqual([command("w1", true), command("w1", false), command("w1", true)]);
    enabled(false);
    await settle();
    map({ a: page("w1", 2, false) });
    await settle();
    expect(h.overlay.at(-1)).toEqual(command("w1", false));
    expect(h.overlay).toHaveLength(4);
  });

  it("drops queued work for a retired mapping, while a replacement arms independently and stays current", async () => {
    const old = defer();
    h.wait = { id: "old", promise: old.promise };
    map({ a: page("old", 1) });
    startXrayHold(); enabled(true);
    enabled(false); enabled(true);
    map({ a: page("new", undefined, false) });
    await settle();
    expect(h.overlay).toEqual([command("old", true), command("new", true)]);
    old.reject(new Error("retired view"));
    await settle();
    expect(h.overlay).toEqual([command("old", true), command("new", true)]);
    enabled(false);
    await settle();
    expect(h.overlay.at(-1)).toEqual(command("new", false));
  });

  it("disarms a remapped same ID after a previously dispatched old arm settles while the Lab is Off", async () => {
    const held = defer();
    h.wait = { id: "w1", promise: held.promise };
    map({ a: page("w1", 1) });
    startXrayHold(); enabled(true);
    map({});
    enabled(false);
    map({ b: page("w1", 1) });
    held.resolve({});
    await settle();
    expect(h.overlay).toEqual([command("w1", true), command("w1", false)]);
  });
});
