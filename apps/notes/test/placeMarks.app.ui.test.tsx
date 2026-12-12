// @vitest-environment happy-dom
// Gravity, Pins as places in Notes: the view tells the shell how far down each pinned note its kept spots are (placeMarks.ts), so
// Mini's Places section draws the small page with the spot marked, end to end through the view. Only while Gravity is on, only a
// share of the note, and nothing is written.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { addMorePlace, placesKey, spotAt, spotKey } from "../src/place";

const QUEUE_TEXT = "Queue notes\nIntro.\n\n## Ring buffers\nA ring buffer drops the oldest entry when full.\n\n## Durable queues\nFsync every batch of 64 entries.\nMore words here.";
const QUEUE = { id: "n_1", text: QUEUE_TEXT, title: "Queue notes", pinned: true, createdAt: 1, updatedAt: 3_000 };
const OTHER = { id: "n_2", text: "Other\nbody", title: "Other", pinned: false, createdAt: 1, updatedAt: 2_000 };

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]),
  search: vi.fn(async () => []),
  create: vi.fn(),
  update: vi.fn(async (id: string, patch: { text?: string; pinned?: boolean }) => ({ id, text: "Other\nbody", title: "Other", pinned: patch.pinned ?? false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(async () => true),
  restore: vi.fn(),
  trash: vi.fn(async () => [] as unknown[]),
  revisions: vi.fn(async () => [] as unknown[]),
  restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({
  sidebar: new Map<string, (a: unknown) => unknown>(),
  kv: new Map<string, unknown>(),
  order: [] as string[],
  toast: vi.fn(),
  upsert: vi.fn(async (_e: unknown[]) => 1),
  list: vi.fn(async () => [] as unknown[]),
  params: {} as Record<string, unknown>,
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: () => () => {}, handle: () => () => {},
    sidebar: { on: (c: string, fn: (a: unknown) => unknown) => { sdk.sidebar.set(c, fn); return () => {}; }, list: sdk.list, upsert: sdk.upsert },
    kv: {
      get: async (k: string) => sdk.kv.get(k),
      set: async (k: string, v: unknown) => { sdk.order.push(`kv.set ${k}`); sdk.kv.set(k, structuredClone(v)); },
      delete: async (k: string) => { sdk.kv.delete(k); },
    },
    ui: { setTitle: vi.fn(), toast: sdk.toast, openView: vi.fn() },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
beforeEach(() => {
  vi.clearAllMocks(); sdk.sidebar.clear(); sdk.kv.clear(); sdk.order.length = 0; sdk.params = {};
  apiMocks.list.mockResolvedValue([QUEUE, OTHER]);
  apiMocks.update.mockImplementation(async (id: string, patch: { pinned?: boolean }) => { sdk.order.push(`update ${id}`); return { ...(id === "n_1" ? QUEUE : OTHER), ...patch, updatedAt: 4_000 }; });
  sdk.list.mockImplementation(async () => [{ id: "n_1", kind: "item", title: "Queue notes", subtitle: "Intro.", lastActiveAt: 3_000, actions: [{ id: "unpin", label: "Unpin" }, { id: "spot", label: "Remember this spot" }], from: [{ rel: "cites", id: "n_2" }] }]);
});
afterEach(() => render(null, host));
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };
// Called the way the bridge calls it: outside act, so renders happen between the view's own steps.
const command = async (c: string, args: unknown) => { const fn = sdk.sidebar.get(c); if (!fn) throw new Error(`no sidebar handler for ${c}`); const p = fn(args); for (let i = 0; i < 20; i++) await tick(1); const out = await p; await tick(); return out; };
const ta = () => host.querySelector("textarea") as HTMLTextAreaElement;
import { gravityLab } from "../src/gravityFront";
import { MARKS_SETTLE_MS } from "../src/placeMarks";

type Spots = { mini: 1; type: string; marks: { row: string; place: string | null; at: number }[] };
const spots = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((c) => c[0] as Spots).filter((m) => m?.type === "gravity.spots");
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
afterEach(() => { gravityLab.set(false); vi.restoreAllMocks(); });

describe("the kept spots of pinned notes, told to the shell", () => {
  it("says nothing and reads no spot while Gravity is off", async () => {
    const posted = vi.spyOn(window, "postMessage");
    const read = vi.spyOn((await import("@mini/sdk")).mini.kv, "get");
    sdk.kv.set(spotKey("n_1"), spotAt(QUEUE_TEXT, QUEUE_TEXT.indexOf("Fsync")));
    await mount();
    await wait(MARKS_SETTLE_MS + 50);
    expect(spots(posted)).toEqual([]);
    expect(read.mock.calls.map((c) => c[0])).not.toContain(spotKey("n_1"));
  });

  it("marks each place of a pinned note while Gravity is on, never its words, and nothing once it goes off", async () => {
    const posted = vi.spyOn(window, "postMessage");
    sdk.kv.set(spotKey("n_1"), spotAt(QUEUE_TEXT, QUEUE_TEXT.indexOf("Fsync")));
    sdk.kv.set(placesKey("n_1"), addMorePlace(null, "p1", spotAt(QUEUE_TEXT, QUEUE_TEXT.indexOf("A ring buffer"))));
    // The unpinned note keeps a spot too (left from before): it has no row, so no mark.
    sdk.kv.set(spotKey("n_2"), spotAt(OTHER.text, 6));
    gravityLab.set(true);
    await mount();
    await tick();
    expect(spots(posted).at(-1)).toEqual({ mini: 1, type: "gravity.spots", marks: [{ row: "n_1", place: null, at: 0.9 }, { row: "n_1", place: "p1", at: 0.5 }] });
    expect(JSON.stringify(spots(posted))).not.toMatch(/Fsync|ring|Durable/);
    const before = spots(posted).length;
    await act(() => { gravityLab.set(false); });
    await tick();
    expect(spots(posted).at(-1)).toEqual({ mini: 1, type: "gravity.spots", marks: [] });
    expect(spots(posted)).toHaveLength(before + 1);
    // Nothing was written to the note or to storage.
    expect(apiMocks.update).not.toHaveBeenCalled();
    expect(sdk.order.filter((o) => o.startsWith("kv.set"))).toEqual([]);
  });

  it("follows a spot kept again from the sidebar, and a spot forgotten", async () => {
    const posted = vi.spyOn(window, "postMessage");
    sdk.params = { noteId: "n_1" };
    sdk.kv.set(spotKey("n_1"), spotAt(QUEUE_TEXT, QUEUE_TEXT.indexOf("Fsync")));
    gravityLab.set(true);
    await mount();
    await tick();
    expect(spots(posted).at(-1)?.marks).toEqual([{ row: "n_1", place: null, at: 0.9 }]);
    // Remember this spot with the caret at the top of the note: the mark moves to the top.
    ta().setSelectionRange(0, 0);
    await command("action", { id: "n_1", action: "spot" });
    await tick();
    expect(spots(posted).at(-1)?.marks).toEqual([{ row: "n_1", place: null, at: 0 }]);
    await command("action", { id: "n_1", action: "forgetSpot" });
    await tick();
    expect(spots(posted).at(-1)?.marks).toEqual([]);
  });

  it("follows the open note's spot as lines are typed above it, once typing rests", async () => {
    const posted = vi.spyOn(window, "postMessage");
    sdk.params = { noteId: "n_1" };
    sdk.kv.set(spotKey("n_1"), spotAt(QUEUE_TEXT, QUEUE_TEXT.indexOf("A ring buffer")));
    gravityLab.set(true);
    await mount();
    await tick();
    expect(spots(posted).at(-1)?.marks).toEqual([{ row: "n_1", place: null, at: 0.5 }]);
    const grown = QUEUE_TEXT.replace("Intro.", "Intro.\none\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten");
    await act(async () => { ta().value = grown; ta().dispatchEvent(new Event("input", { bubbles: true })); });
    await wait(MARKS_SETTLE_MS + 100);
    await tick();
    expect(spots(posted).at(-1)?.marks).toEqual([{ row: "n_1", place: null, at: 0.8 }]);
  });
});
