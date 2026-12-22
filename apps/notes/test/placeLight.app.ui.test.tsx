// @vitest-environment happy-dom
// Gravity, Pins as places in Notes: going back to a pinned note's place lights the paragraph (placeLight.ts), end to end through the view.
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
  spotRead: { next: undefined as { key: string; read: Promise<unknown> } | undefined },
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
      get: async (k: string) => {
        const held = sdk.spotRead.next;
        if (held?.key === k) { sdk.spotRead.next = undefined; return held.read; }
        return sdk.kv.get(k);
      },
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
  vi.clearAllMocks(); sdk.sidebar.clear(); sdk.kv.clear(); sdk.spotRead.next = undefined; sdk.order.length = 0; sdk.params = {};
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
import { endPlaceLight } from "../src/placeLight";

afterEach(() => { endPlaceLight(); gravityLab.set(false); });
const lit = () => host.querySelector(".preview [data-place-lit]");
const split = async () => { sdk.params = { noteId: "n_2", mode: "split" }; await mount(); };

describe("going back to a pinned note's place, with Gravity on", () => {
  it("lights the paragraph that holds the kept spot in the preview, and says so", async () => {
    gravityLab.set(true);
    await split();
    const pos = QUEUE_TEXT.indexOf("More words");
    sdk.kv.set(spotKey("n_1"), spotAt(QUEUE_TEXT, pos));
    expect(await command("action", { id: "n_1", action: "place" })).toEqual({ done: true, found: "exact", lit: true });
    expect(lit()?.textContent).toContain("Fsync every batch of 64 entries.");
    expect(lit()?.getAttribute("data-place-lit")).toBe("on");
    // It only shows: the kept spot comes back as before and nothing is written.
    expect([ta().selectionStart, ta().selectionEnd]).toEqual([pos, pos]);
    expect(apiMocks.update).not.toHaveBeenCalled();
  });

  it("another place in the note lights its own paragraph", async () => {
    gravityLab.set(true);
    await split();
    sdk.kv.set(spotKey("n_1"), spotAt(QUEUE_TEXT, QUEUE_TEXT.indexOf("Fsync")));
    sdk.kv.set(placesKey("n_1"), addMorePlace(null, "p1", spotAt(QUEUE_TEXT, QUEUE_TEXT.indexOf("oldest"))));
    expect(await command("action", { id: "n_1", action: "place:p1" })).toMatchObject({ done: true, lit: true });
    expect(lit()?.textContent).toContain("A ring buffer drops the oldest entry");
  });

  it("keeps the newer of two places in the same note when the older read lands late", async () => {
    gravityLab.set(true);
    sdk.params = { noteId: "n_1", mode: "split" };
    await mount();
    expect(ta().value).toBe(QUEUE_TEXT);
    const first = spotAt(QUEUE_TEXT, QUEUE_TEXT.indexOf("Fsync"));
    const latest = QUEUE_TEXT.indexOf("oldest");
    const key = spotKey("n_1");
    sdk.kv.set(key, first);
    sdk.kv.set(placesKey("n_1"), addMorePlace(null, "p1", spotAt(QUEUE_TEXT, latest)));
    const callsBefore = [...sdk.order];
    let release!: (spot: typeof first) => void;
    const read = new Promise<typeof first>((resolve) => { release = resolve; });
    sdk.spotRead.next = { key, read };
    const action = sdk.sidebar.get("action");
    if (!action) throw new Error("missing sidebar action");
    const older = action({ id: "n_1", action: "place" });
    try {
      expect(sdk.spotRead.next).toBeUndefined();
      expect(await command("action", { id: "n_1", action: "place:p1" })).toEqual({ done: true, found: "exact", lit: true });
      expect([ta().selectionStart, ta().selectionEnd]).toEqual([latest, latest]);
      expect(lit()?.textContent).toContain("A ring buffer");
    } finally {
      await act(async () => { release(first); await older; });
      await tick();
    }
    expect(ta().value).toBe(QUEUE_TEXT);
    expect(sdk.order).toEqual(callsBefore);
    expect(apiMocks.update).not.toHaveBeenCalled();
    expect(apiMocks.remove).not.toHaveBeenCalled();
    expect([ta().selectionStart, ta().selectionEnd]).toEqual([latest, latest]);
    expect(lit()?.textContent).toContain("A ring buffer");
  });

  it("starts fading the place highlight when the person scrolls a preview-only note", async () => {
    gravityLab.set(true);
    sdk.params = { noteId: "n_2", mode: "preview" };
    await mount();
    expect(ta()).toBeNull();
    sdk.kv.set(spotKey("n_1"), spotAt(QUEUE_TEXT, QUEUE_TEXT.indexOf("Fsync")));
    expect(await command("action", { id: "n_1", action: "place" })).toMatchObject({ done: true, lit: true });
    expect(lit()?.getAttribute("data-place-lit")).toBe("on");
    const preview = host.querySelector(".preview");
    if (!preview) throw new Error("Expected a note preview to scroll");
    preview.dispatchEvent(new Event("scroll")); // programmatic restore scroll does not dismiss it
    expect(lit()?.getAttribute("data-place-lit")).toBe("on");
    preview.dispatchEvent(new WheelEvent("wheel", { deltaY: 60, bubbles: true }));
    expect(lit()?.getAttribute("data-place-lit")).toBe("out");
  });

  it("lights nothing when the spot moved, was only the top of the view, or Gravity is off", async () => {
    gravityLab.set(true);
    await split();
    const spot = spotAt(QUEUE_TEXT, QUEUE_TEXT.indexOf("Fsync"));
    sdk.kv.set(spotKey("n_1"), { ...spot, heading: { slug: "gone", nth: 0, text: "Gone" }, before: "gone gone gone gone", after: "never written anywhere at all" });
    expect(await command("action", { id: "n_1", action: "place" })).toEqual({ done: true, found: "moved" });
    expect(lit()).toBeNull();
    sdk.kv.set(spotKey("n_1"), { ...spot, view: true });
    expect(await command("action", { id: "n_1", action: "place" })).toEqual({ done: true, found: "exact" });
    expect(lit()).toBeNull();
    gravityLab.set(false);
    sdk.kv.set(spotKey("n_1"), spot);
    expect(await command("action", { id: "n_1", action: "place" })).toEqual({ done: true, found: "exact" });
    expect(lit()).toBeNull();
  });
});
