// @vitest-environment happy-dom
// One surface in Canvas (labs `surface`): the shell asks the canvas to take a note (`surface.take`) and it becomes a sticky on the
// open board, the same object; a selected linked sticky says where else it lives and opens it there; it follows the note's edits,
// sends its own back, can become a separate copy, and a delete here takes it off this board only and says the note stays.
// The rooms are the SDK's real personal ones over a fake kv.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";
import type { SurfaceState } from "@mini/types/oneSurface";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, params: {} as Record<string, unknown> }));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
const commands = vi.hoisted(() => new Set<(command: unknown) => void>());
const posted = vi.hoisted(() => [] as { type: string; payload: Record<string, unknown> }[]);
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; };
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: {},
      view: { get params() { return mocks.params; } }, handle,
      on: (event: string, fn: (command: unknown) => void) => {
        if (event === "command") commands.add(fn);
        return () => { commands.delete(fn); };
      },
      surface: real.makeSurface((type, payload) => { posted.push({ type, payload }); }, handle),
      ui: { setTitle: vi.fn(), toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { validShape, type Shape } from "../src/model";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async compareExchange(key: string, expected: unknown, replacement: unknown) {
      if (JSON.stringify(store.get(key)) !== JSON.stringify(expected)) return false;
      if (replacement === undefined) store.delete(key); else store.set(key, copy(replacement));
      return true;
    },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}

/** The value, or a failed test that says what was missing. */
function need<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`missing: ${what}`);
  return v;
}
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "Launch" });
let kv: ReturnType<typeof fakeKv>;
let host: CollabHost;
const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const call = async (name: string, input: unknown) => { let out: unknown; await act(async () => { out = await (handlers.get(name) as (i: unknown) => unknown)(input); }); await tick(); return out; };
const sent = (type: string) => posted.filter((p) => p.type === type).map((p) => p.payload);
const button = (label: string) => el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) ?? null;
const canvasLabel = () => el.querySelector("canvas")?.getAttribute("aria-label");
const mount = async () => { await act(async () => { render(<App />, el); }); await tick(40); };
/** What the board holds, read from a second connection to the same room. */
const stickies = async () => {
  const r = await (createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" }) as unknown as Promise<CanvasRoom>);
  const out = r.entries().filter((e) => e.value.kind === "text").map((e) => ({ id: e.id, text: e.value.text }));
  r.close();
  return out;
};

beforeEach(async () => {
  kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  mocks.params = {};
  posted.length = 0;
});
afterEach(() => { render(null, el); handlers.clear(); });

/** The note taken onto the board, and the state that says it lives in Notes too. */
async function takeNote(): Promise<{ id: string; key: string; state: (text: string, rev: number, seen: number) => SurfaceState }> {
  await mount();
  const out = (await call("surface.take", { id: "obj_abcd1", text: "Plan\nfirst line" })) as { place: { scope: string; item: string; where: string; params: Record<string, string> } };
  const { item: id, scope: key } = out.place;
  const state = (text: string, rev: number, seen: number): SurfaceState => ({
    on: true,
    objects: [{ id: "obj_abcd1", text, rev, here: [{ scope: key, item: id, rev: seen }], elsewhere: [{ app: "dev.mini.notes", appName: "Notes", where: "Notes" }] }],
  });
  await call("surface.state", state("Plan\nfirst line", 1, 1));
  return { id, key, state };
}

describe("One surface in Canvas", () => {
  it("says hello once a board is open, and with the lab off shows nothing new", async () => {
    await mount();
    expect(sent("surface.hello").length).toBeGreaterThanOrEqual(1);
    await call("surface.state", { on: false, objects: [] });
    expect(el.querySelector(".surface-strip")).toBeNull();
  });

  it("takes a note as a sticky on the open board and answers where it is", async () => {
    await mount();
    const out = await call("surface.take", { id: "obj_abcd1", text: "Plan\nfirst line" });
    expect(out).toMatchObject({ place: { scope: scope.key, where: "Launch canvas" } });
    const { place } = out as { place: { item: string; params: Record<string, string> } };
    expect(place.params).toEqual({ surfaceShape: place.item });
    expect(await stickies()).toEqual([{ id: place.item, text: "Plan\nfirst line" }]);
    expect(canvasLabel()).toContain("1 selected");
  });

  it("refuses a linked sticky after the open pane navigates to a local board copy", async () => {
    const board = "canvas.copy.fixture";
    const copyRoom = () => createCollabRoom<Shape, never>(host, board, { validate: validShape, scope: "personal" });
    const seed = await copyRoom();
    await seed.update("copy:1", {
      kind: "text", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 220, h: 140,
      rot: 0, fill: "progress", stroke: "progress", text: "Existing copy",
    });
    seed.close();
    await mount();
    const hellos = sent("surface.hello").length;
    await act(async () => {
      for (const fn of commands) fn({ name: "view.params", args: { board, go: "copy:1" } });
    });
    await vi.waitFor(() => expect(sent("surface.hello")).toHaveLength(hellos + 1));
    await tick(60);
    expect(canvasLabel()).toContain("1 selected");

    expect(await call("surface.take", { id: "obj_copy", text: "Link requested from Notes" }))
      .toEqual({ refused: "This is a copy of a board." });
    const after = await copyRoom();
    try {
      expect(after.entries().map(entry => entry.id)).toEqual(["copy:1"]);
      expect(await stickies()).toEqual([]);
    } finally { after.close(); }
  });

  it("a selected linked sticky says where else it lives and opens it there", async () => {
    await takeNote();
    expect(el.querySelector(".surface-strip")?.textContent).toContain("Also on: Notes");
    await act(async () => { need(button("Open in Notes"), "Open in Notes").click(); });
    expect(sent("surface.open")).toEqual([{ id: "obj_abcd1", app: "dev.mini.notes" }]);
  });

  it("follows an edit made in Notes and says it has seen it", async () => {
    const { id, state } = await takeNote();
    await call("surface.state", state("Plan\nchanged in Notes", 2, 1));
    await tick(60);
    expect(await stickies()).toEqual([{ id, text: "Plan\nchanged in Notes" }]);
    expect(sent("surface.seen")).toContainEqual({ id: "obj_abcd1", rev: 2 });
    expect(sent("surface.edit")).toEqual([]);
  });

  it("sends its own edit back once the sticky is done being typed in", async () => {
    await takeNote();
    // The sticky sits at the centre of the stage (800 by 600, at the page origin).
    await act(async () => { need(el.querySelector("canvas"), "canvas").dispatchEvent(new MouseEvent("dblclick", { clientX: 400, clientY: 300, bubbles: true })); });
    await tick();
    const field = need(el.querySelector<HTMLTextAreaElement>("textarea.text-edit"), "the sticky's text field");
    await act(async () => { field.value = "Plan\ntyped on the canvas"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await tick();
    expect(sent("surface.edit")).toEqual([]);
    await act(async () => { field.dispatchEvent(new FocusEvent("blur")); });
    await tick(80);
    expect(sent("surface.edit")).toEqual([{ id: "obj_abcd1", text: "Plan\ntyped on the canvas" }]);
  });

  it("'Make a separate copy' breaks the link and keeps the sticky", async () => {
    const { id } = await takeNote();
    await act(async () => { need(button("Make a separate copy"), "Make a separate copy").click(); });
    await tick();
    expect(sent("surface.unlink")).toEqual([{ id: "obj_abcd1", why: "copy" }]);
    expect(el.querySelector('[aria-label="Where else this sticky lives"]')).toBeNull();
    // it is an ordinary sticky now, so it can be put in Notes again (as a new note)
    expect(button("Put in Notes")).not.toBeNull();
    expect(await stickies()).toEqual([{ id, text: "Plan\nfirst line" }]);
  });

  it("deleting the sticky takes it off this board only and says the note stays", async () => {
    await takeNote();
    await act(async () => { need(button("Delete"), "Delete").click(); });
    await tick(80);
    expect(await stickies()).toEqual([]);
    expect(sent("surface.unlink")).toEqual([{ id: "obj_abcd1", why: "deleted" }]);
    expect(el.textContent).toContain("Removed from this board only. It is still in Notes, which no longer follows this sticky. Undo puts it back, linked as before.");
  });

  it("Undo of that delete brings the same sticky back and asks the shell to link it again, once", async () => {
    const { id, key, state } = await takeNote();
    await act(async () => { need(button("Delete"), "Delete").click(); });
    await tick(80);
    // the shell holds the deleted place: the canvas is told about no linked sticky now
    await call("surface.state", { on: true, objects: [] });
    expect(sent("surface.restore")).toEqual([]);
    await act(async () => { need(button("Undo"), "Undo").click(); });
    await tick(80);
    expect(await stickies()).toEqual([{ id, text: "Plan\nfirst line" }]);
    expect(sent("surface.restore")).toEqual([{ id: "obj_abcd1", place: { scope: key, item: id, where: "Launch canvas", params: { surfaceShape: id } } }]);
    // the shell answers with the object again (the note changed meanwhile): the sticky follows, and is not restored twice
    await call("surface.state", state("Plan\nchanged in Notes", 2, 1));
    await tick(60);
    expect(await stickies()).toEqual([{ id, text: "Plan\nchanged in Notes" }]);
    expect(sent("surface.restore")).toHaveLength(1);
    expect(sent("surface.edit")).toEqual([]);
  });

  it("Undo of deleting a sticky that was never linked asks nothing of the shell", async () => {
    await mount();
    await call("surface.state", { on: true, objects: [] });
    const out = (await call("surface.take", { id: "obj_abcd1", text: "Plan" })) as { place: { item: string } };
    // the shell never linked it (the put was forgotten): the state names no object
    await call("surface.state", { on: true, objects: [] });
    await act(async () => { need(button("Delete"), "Delete").click(); });
    await tick(80);
    await act(async () => { need(button("Undo"), "Undo").click(); });
    await tick(80);
    expect((await stickies()).map((x) => x.id)).toEqual([out.place.item]);
    expect(sent("surface.restore")).toEqual([]);
  });

  it("'Put in Notes' on a selected sticky asks the shell to put this same sticky in Notes", async () => {
    await mount();
    await call("surface.state", { on: false, objects: [] });
    const out = (await call("surface.take", { id: "obj_abcd1", text: "Plan" })) as { place: { item: string; scope: string } };
    // the lab off: the sticky is selected and nothing is offered
    expect(button("Put in Notes")).toBeNull();
    await call("surface.state", { on: true, objects: [] });
    await act(async () => { need(button("Put in Notes"), "Put in Notes").click(); });
    expect(sent("surface.put")).toEqual([{ place: { scope: out.place.scope, item: out.place.item, where: "Launch canvas", params: { surfaceShape: out.place.item } }, text: "Plan", to: "dev.mini.notes" }]);
    // on its way: the strip says so and offers it no second time
    await call("surface.state", { on: true, objects: [{ id: "obj_abcd1", text: "Plan", rev: 1, here: [{ scope: out.place.scope, item: out.place.item, rev: 1 }], elsewhere: [], pending: { app: "dev.mini.notes", appName: "Notes" } }] });
    expect(el.querySelector(".surface-strip")?.textContent).toContain("On its way to Notes…");
    expect(button("Put in Notes")).toBeNull();
  });

  it("a sticky linked only to a card can be put in Notes too; one already in Notes is not offered it", async () => {
    const { id, key } = await takeNote();
    expect(button("Put in Notes")).toBeNull();
    await call("surface.state", { on: true, objects: [{ id: "obj_abcd1", text: "Plan\nfirst line", rev: 1, here: [{ scope: key, item: id, rev: 1 }], elsewhere: [{ app: "dev.mini.teamboard", appName: "Team board", where: "Personal board" }] }] });
    expect(el.querySelector(".surface-strip")?.textContent).toContain("Also on: Personal board");
    await act(async () => { need(button("Put in Notes"), "Put in Notes").click(); });
    expect(sent("surface.put")).toEqual([{ place: { scope: key, item: id, where: "Launch canvas", params: { surfaceShape: id } }, text: "Plan\nfirst line", to: "dev.mini.notes" }]);
  });
});
