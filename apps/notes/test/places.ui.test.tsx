// @vitest-environment happy-dom
// Pins as places in Notes: the view answers the sidebar's place commands for its pinned-note rows, and pinning keeps a spot.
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
  upsert: vi.fn(async (_e: any[]) => 1),
  list: vi.fn(async () => [] as unknown[]),
  params: {} as Record<string, unknown>,
  activeWorkspace: "local:ws_1",
  holdSpot: undefined as Promise<void> | undefined,
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    get context() { return { workspace: sdk.activeWorkspace }; }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: () => () => {}, handle: () => () => {},
    sidebar: { on: (c: string, fn: (a: unknown) => unknown) => { sdk.sidebar.set(c, fn); return () => {}; }, list: sdk.list, upsert: sdk.upsert },
    kv: {
      get: async (k: string) => sdk.kv.get(k),
      set: async (k: string, v: unknown) => { sdk.order.push(`kv.set ${k}`); if (sdk.holdSpot) await sdk.holdSpot; sdk.kv.set(k, structuredClone(v)); },
      delete: async (k: string) => { sdk.kv.delete(k); },
    },
    ui: { setTitle: vi.fn(), toast: sdk.toast, openView: vi.fn() },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;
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
const command = async (c: string, args: unknown) => { const p = sdk.sidebar.get(c)!(args); for (let i = 0; i < 20; i++) await tick(1); const out = await p; await tick(); return out; };
const ta = () => host.querySelector("textarea") as HTMLTextAreaElement;
type Row = { actions: { id: string; label: string }[] };
/** The row the view published last. */
const lastRow = (): Row => { const c = sdk.upsert.mock.calls.at(-1); if (!c) throw new Error("nothing published"); return c[0][0] as Row; };
/** The view's handler for a sidebar command, called directly (for the ones expected to throw). */
const handler = (c: string) => { const fn = sdk.sidebar.get(c); if (!fn) throw new Error(`no ${c} handler`); return fn; };
type KeptPlaces = { more: { id: string }[] };

describe("Notes answers the sidebar for its pinned-note rows", () => {
  it.each([QUEUE, OTHER])("does not confirm personal sidebar Unpin from an unrelated or still-pinned receipt ($id)", async receipt => {
    apiMocks.update.mockResolvedValueOnce(receipt);
    await mount();
    await command("activate", { id: "n_1" });
    const unpinLabel = 'button[aria-label="Unpin note"]';
    expect(host.querySelector(unpinLabel)).toBeTruthy();
    expect(await command("action", { id: "n_1", action: "unpin" })).toEqual({ done: false });
    expect(ta().value).toBe(QUEUE_TEXT);
    expect(host.querySelector(unpinLabel)).toBeTruthy();
    expect(host.textContent).toContain("Notes could not confirm the unpin.");
    expect(apiMocks.update).toHaveBeenCalledExactlyOnceWith("n_1", { pinned: false }, "local:ws_1");
  });

  it("confirms personal sidebar Unpin from the exact unpinned note", async () => {
    await mount();
    await command("activate", { id: "n_1" });
    expect(await command("action", { id: "n_1", action: "unpin" })).toEqual({ done: true });
    expect(host.querySelector('button[aria-label="Pin note"]')).toBeTruthy();
    expect(apiMocks.update).toHaveBeenCalledExactlyOnceWith("n_1", { pinned: false }, "local:ws_1");
  });

  it("activate opens that note", async () => {
    await mount();
    expect(await command("activate", { id: "n_1" })).toEqual({ opened: true });
    expect(ta().value).toBe(QUEUE_TEXT);
  });

  it("activate on a recent row (an unpinned note, flow TAB-30) opens that note too, and its menu pins it", async () => {
    await mount();
    expect(await command("activate", { id: "n_2" })).toEqual({ opened: true });
    expect(ta().value).toBe("Other\nbody");
    expect(await command("activate", { id: "n_gone" })).toEqual({ opened: false });
    expect(await command("action", { id: "n_2", action: "nothing-of-ours" })).toEqual({ done: false });
    expect(apiMocks.update).not.toHaveBeenCalled();
    apiMocks.update.mockResolvedValueOnce({ id: "n_2", text: "Other\nbody", title: "Other", pinned: true, createdAt: 1, updatedAt: 9_000 });
    expect(await command("action", { id: "n_2", action: "pin" })).toEqual({ done: true });
    expect(apiMocks.update).toHaveBeenCalledWith("n_2", { pinned: true }, "local:ws_1");
    // The note was open here, so where the person was in it is kept, as the editor's Pin does.
    expect(sdk.kv.has(spotKey("n_2"))).toBe(true);
  });

  it("Back to where you were opens the note at the kept spot, with the kept selection", async () => {
    await mount();
    await command("activate", { id: "n_2" });
    const pos = QUEUE_TEXT.indexOf("Fsync every");
    sdk.kv.set(spotKey("n_1"), spotAt(QUEUE_TEXT, pos, pos + 5));
    expect(await command("action", { id: "n_1", action: "place" })).toEqual({ done: true, found: "exact" });
    expect(ta().value).toBe(QUEUE_TEXT);
    expect([ta().selectionStart, ta().selectionEnd]).toEqual([pos, pos + 5]);
    expect(sdk.toast).not.toHaveBeenCalled();
  });

  it("a kept spot whose heading is gone opens at the top with a quiet note, and the row says it moved", async () => {
    await mount();
    const spot = spotAt(QUEUE_TEXT, QUEUE_TEXT.indexOf("Fsync every"));
    sdk.kv.set(spotKey("n_1"), { ...spot, heading: { slug: "write-ahead-log", nth: 0, text: "Write-ahead log" }, before: "gone gone gone gone", after: "never written anywhere at all" });
    expect(await command("action", { id: "n_1", action: "place" })).toEqual({ done: true, found: "moved" });
    expect([ta().selectionStart, ta().selectionEnd]).toEqual([0, 0]);
    expect(sdk.toast).toHaveBeenCalledWith("The heading “Write-ahead log” is gone, so the note opens at the top.");
    const row = sdk.upsert.mock.calls.at(-1)![0][0];
    expect(row.actions.map((a: any) => a.id)).toEqual(["unpin", "rename", "spot", "forgetSpot"]);
    expect(row.subtitle).toMatch(/^Your spot here moved/);
    // What the row already carried (its cites) stays.
    expect(row.from).toEqual([{ rel: "cites", id: "n_2" }]);
  });

  it("with no spot kept, Back to where you were just opens the note", async () => {
    await mount();
    expect(await command("action", { id: "n_1", action: "place" })).toEqual({ done: true, found: "none" });
    expect(ta().value).toBe(QUEUE_TEXT);
  });

  it("Remember this spot keeps the caret in the open note, and only there", async () => {
    await mount();
    await command("activate", { id: "n_2" });
    await expect(sdk.sidebar.get("action")!({ id: "n_1", action: "spot" })).rejects.toThrow("Open this note first, then remember a spot in it.");
    expect(sdk.kv.size).toBe(0);
    await command("activate", { id: "n_1" });
    const pos = QUEUE_TEXT.indexOf("drops the oldest");
    ta().setSelectionRange(pos, pos);
    expect(await command("action", { id: "n_1", action: "spot" })).toEqual({ done: true });
    expect(sdk.kv.get(spotKey("n_1"))).toMatchObject({ heading: { slug: "ring-buffers" }, sel: 0 });
    expect(sdk.toast).toHaveBeenCalledWith("Mini will bring you back here in Queue notes");
    expect(lastRow().actions.map((a) => a.id)).toEqual(["place", "unpin", "rename", "spot", "addPlace"]);
    // Forgetting it takes it out of storage and the row's menu.
    expect(await command("action", { id: "n_1", action: "forgetSpot" })).toEqual({ done: true });
    expect(sdk.kv.has(spotKey("n_1"))).toBe(false);
    expect(sdk.upsert.mock.calls.at(-1)![0][0].actions.map((a: any) => a.id)).toEqual(["unpin", "rename", "spot"]);
  });

  it("pinning a note keeps its spot and applies rapid clicks only once", async () => {
    await mount();
    await command("activate", { id: "n_2" });
    ta().setSelectionRange(6, 6);
    const pin = [...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Pin note")!;
    await act(async () => { pin.click(); pin.click(); });
    await tick();
    expect(sdk.order).toEqual([`kv.set ${spotKey("n_2")}`, "update n_2"]);
    expect(sdk.kv.get(spotKey("n_2"))).toMatchObject({ after: "body", sel: 0 });
    const unpin = host.querySelector<HTMLButtonElement>('button[aria-label="Unpin note"]');
    if (!unpin) throw new Error("Missing Unpin note button");
    await act(() => unpin.click());
    await tick();
    expect(sdk.order).toEqual([`kv.set ${spotKey("n_2")}`, "update n_2", "update n_2"]);
  });

  it("does not publish a pin after leaving the workspace during its spot save", async () => {
    await mount();
    await command("activate", { id: "n_2" });
    let finish!: () => void;
    const wait = new Promise<void>(resolve => { finish = resolve; });
    const pin = host.querySelector<HTMLButtonElement>('button[aria-label="Pin note"]');
    if (!pin) throw new Error("Missing Pin note button");
    sdk.holdSpot = wait;
    try {
      await act(() => pin.click());
      await vi.waitFor(() => expect(sdk.order).toContain(`kv.set ${spotKey("n_2")}`));
      sdk.activeWorkspace = "local:ws_2";
      await act(() => finish());
      await tick();
      expect(apiMocks.update).not.toHaveBeenCalled();
    } finally {
      finish();
      sdk.holdSpot = undefined;
      sdk.activeWorkspace = "local:ws_1";
    }
    await act(() => pin.click());
    await tick();
    expect(apiMocks.update).toHaveBeenCalledExactlyOnceWith("n_2", { pinned: true }, "local:ws_1");
  });

  it("the preview marks each heading with its line, so a place can scroll back to it", async () => {
    sdk.params = { noteId: "n_1", mode: "preview" };
    await mount();
    expect([...host.querySelectorAll(".md [data-line]")].map((h) => [h.tagName, h.getAttribute("data-line")])).toEqual([["H2", "3"], ["H2", "6"]]);
    sdk.kv.set(spotKey("n_1"), spotAt(QUEUE_TEXT, QUEUE_TEXT.indexOf("Fsync every")));
    expect(await command("action", { id: "n_1", action: "place" })).toEqual({ done: true, found: "exact" });
  });
});

describe("more places in one note (Two pins on one page are two different places)", () => {
  it("Keep another place keeps where the person is now, beside the first spot, and only in the open note", async () => {
    await mount();
    await command("activate", { id: "n_2" });
    await expect(handler("action")({ id: "n_1", action: "addPlace" })).rejects.toThrow("Open this note first, then keep another place in it.");
    await command("activate", { id: "n_1" });
    // No first spot yet: remember one first.
    await expect(handler("action")({ id: "n_1", action: "addPlace" })).rejects.toThrow("Remember a spot in this note first, then keep another place.");
    sdk.kv.set(spotKey("n_1"), spotAt(QUEUE_TEXT, QUEUE_TEXT.indexOf("Intro")));
    const pos = QUEUE_TEXT.indexOf("Fsync every");
    ta().setSelectionRange(pos, pos);
    const out = await command("action", { id: "n_1", action: "addPlace" }) as { done: boolean; placeId: string };
    expect(out.done).toBe(true);
    expect(sdk.kv.get(placesKey("n_1"))).toMatchObject({ v: 1, more: [{ id: out.placeId, spot: { heading: { slug: "durable-queues" } } }] });
    expect(sdk.toast).toHaveBeenCalledWith("Mini will bring you back here too, as Queue notes, under Durable queues");
    const row = lastRow();
    expect(row.actions.find((a) => a.id === `place:${out.placeId}`)).toEqual({ id: `place:${out.placeId}`, label: "Back to Queue notes, under Durable queues" });
    // The same spot again keeps nothing new.
    expect(await command("action", { id: "n_1", action: "addPlace" })).toEqual({ done: false });
    expect(sdk.toast).toHaveBeenLastCalledWith("This note already keeps a place here.");
  });

  it("Back to another place opens the note at that place, with its selection", async () => {
    await mount();
    await command("activate", { id: "n_2" });
    const pos = QUEUE_TEXT.indexOf("drops the oldest");
    sdk.kv.set(spotKey("n_1"), spotAt(QUEUE_TEXT, QUEUE_TEXT.indexOf("Intro")));
    sdk.kv.set(placesKey("n_1"), addMorePlace(null, "p1", spotAt(QUEUE_TEXT, pos, pos + 5)));
    expect(await command("action", { id: "n_1", action: "place:p1" })).toEqual({ done: true, found: "exact" });
    expect(ta().value).toBe(QUEUE_TEXT);
    expect([ta().selectionStart, ta().selectionEnd]).toEqual([pos, pos + 5]);
    // One no longer kept says so and opens the note.
    expect(await command("action", { id: "n_1", action: "place:zz" })).toEqual({ done: true, found: "none" });
    expect(sdk.toast).toHaveBeenLastCalledWith("This place is no longer kept in this note.");
  });

  it("forgetting a place takes it out of the row, and restorePlace (the Places section's Undo) brings it back", async () => {
    await mount();
    sdk.kv.set(spotKey("n_1"), spotAt(QUEUE_TEXT, QUEUE_TEXT.indexOf("Intro")));
    sdk.kv.set(placesKey("n_1"), addMorePlace(null, "p1", spotAt(QUEUE_TEXT, QUEUE_TEXT.indexOf("Fsync"))));
    expect(await command("action", { id: "n_1", action: "forgetPlace:p1" })).toEqual({ done: true });
    expect((sdk.kv.get(placesKey("n_1")) as KeptPlaces).more).toEqual([]);
    expect(lastRow().actions.map((a) => a.id)).toEqual(["place", "unpin", "rename", "spot", "addPlace"]);
    expect(await command("action", { id: "n_1", action: "restorePlace:p1" })).toEqual({ done: true });
    expect((sdk.kv.get(placesKey("n_1")) as KeptPlaces).more.map((p) => p.id)).toEqual(["p1"]);
    expect(lastRow().actions.map((a) => a.id)).toContain("place:p1");
    // Only once: there is nothing left to bring back.
    await expect(handler("action")({ id: "n_1", action: "restorePlace:p1" })).rejects.toThrow("That place can't be brought back now.");
    await expect(handler("action")({ id: "n_1", action: "forgetPlace:nope" })).rejects.toThrow("This place is no longer kept in this note.");
  });
});
