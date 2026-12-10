// @vitest-environment happy-dom
// Getting around a board in the running Canvas: the command menu opens from the keyboard and runs a command, frames
// are stepped through as slides with the editing chrome out of the way, and a link opens the board on its target
// (or says the target is gone). The room is the SDK's real personal one over a fake kv.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, kv: undefined as unknown, params: {} as Record<string, unknown> }));
const listeners = vi.hoisted(() => new Map<string, Set<(c: unknown) => void>>());
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
const posted = vi.hoisted(() => [] as { type: string; payload: Record<string, unknown> }[]);
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; };
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, settings: {},
      get kv() { return mocks.kv; },
      view: { get params() { return mocks.params; } }, handle,
      on: (name: string, fn: (c: unknown) => void) => { const set = listeners.get(name) ?? new Set(); listeners.set(name, set); set.add(fn); return () => set.delete(fn); },
      surface: real.makeSurface((type, payload) => { posted.push({ type, payload }); }, handle),
      ui: { setTitle: vi.fn(), toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { validShape, type BoxShape, type Shape } from "../src/model";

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
const button = (label: string) => el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) ?? null;
const canvasLabel = () => el.querySelector("canvas")?.getAttribute("aria-label");
const mount = async () => { await act(async () => { render(<App />, el); }); await tick(40); };

beforeEach(async () => {
  kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  mocks.params = {};
  mocks.kv = kv;
  listeners.clear();
  posted.length = 0;
});
afterEach(() => { render(null, el); handlers.clear(); });

import { RECENTS_KEY } from "../src/navigation";
import { LINK_GONE, encodeLink, linkParams } from "../src/links";
import { PresentMode } from "../src/PresentMode";
import type { ShapeId } from "../src/model";

const F1 = "s1:1" as ShapeId, F2 = "s1:2" as ShapeId, R = "s1:3" as ShapeId;
const shape = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const open = () => createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" }) as unknown as Promise<CanvasRoom>;
/** Two frames and a rectangle, written by another connection before the Canvas opens. */
const seed = async () => {
  const r = await open();
  await r.batch([
    { op: "set", id: F1, value: shape({ kind: "frame", parent: { id: "root", pos: "a" }, w: 400, h: 300 }), ifSeq: 0 },
    { op: "set", id: F2, value: shape({ kind: "frame", parent: { id: "root", pos: "c" }, x: 1000, w: 400, h: 300 }), ifSeq: 0 },
    { op: "set", id: R, value: shape({ parent: { id: "root", pos: "e" }, x: 2000, y: 2000 }), ifSeq: 0 },
  ]);
  r.close();
};
const ids = async () => { const r = await open(); const out = r.entries().map((e) => e.id).sort(); r.close(); return out; };
const key = async (k: string, o: KeyboardEventInit = {}, on: EventTarget = document.body) => {
  await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
  await tick(10);
};
const field = () => el.querySelector<HTMLInputElement>('input[role="combobox"]');
const rows = () => [...el.querySelectorAll('[role="option"]')].map((o) => need(o.querySelector(".canvas-cmd-label"), "row label").textContent);
const type = async (text: string) => {
  const input = need(field(), "the menu's field");
  await act(async () => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick(10);
};
const zoom = () => need(el.querySelector(".bar .num"), "zoom readout").textContent;
const root = () => need(el.querySelector(".canvas-app"), "the Canvas");
const slideSaid = () => need(el.querySelector(".canvas-present [role='status']"), "slide status").textContent;

describe("command menu", () => {
  it("opens from the keyboard, lists what applies, and runs the chosen command", async () => {
    await seed();
    await mount();
    expect(field()).toBeNull();
    await key("k", { ctrlKey: true }); // the shell's palette key is left to the shell
    expect(field()).toBeNull();

    await key("j", { ctrlKey: true });
    expect(document.activeElement).toBe(field());
    expect(rows()).toEqual(expect.arrayContaining(["Zoom to fit", "Select all", "Go to frame: Frame 1", "Go to frame: Frame 2", "Present frames as slides"]));
    expect(rows()).not.toContain("Delete selection");
    expect(rows()).not.toContain("Copy link to selection");
    expect(el.querySelector(".canvas-cmd-recent")).toBeNull();

    await type("sel all");
    expect(rows()[0]).toBe("Select all");
    await key("Enter", {}, need(field(), "field"));
    expect(field()).toBeNull();
    expect(canvasLabel()).toContain("3 selected");

    // With a selection its commands are there, and the last command used leads the list.
    await key("j", { ctrlKey: true });
    expect(rows()[0]).toBe("Select all");
    expect(el.querySelectorAll(".canvas-cmd-recent")).toHaveLength(1);
    expect(rows()).toEqual(expect.arrayContaining(["Delete selection", "Duplicate selection", "Bring to front", "Copy link to selection"]));
    await key("Escape", {}, need(field(), "field"));
    expect(field()).toBeNull();
    expect(canvasLabel()).toContain("3 selected");

    // The other way in, and the arrows: "/" from the board, then down to the second match.
    await key("/");
    await type("go to frame");
    expect(rows().slice(0, 2)).toEqual(["Go to frame: Frame 1", "Go to frame: Frame 2"]);
    await key("ArrowDown", {}, need(field(), "field"));
    expect(need(el.querySelector('[role="option"][aria-selected="true"] .canvas-cmd-label'), "current row").textContent).toBe("Go to frame: Frame 2");
    await key("Enter", {}, need(field(), "field"));
    expect(canvasLabel()).toContain("1 selected");
    expect(await kv.get(RECENTS_KEY)).toEqual([`frame.go:${F2}`, "edit.selectAll"]);
  });

  it("deletes through the menu, as one undoable change", async () => {
    await seed();
    await mount();
    await key("j", { ctrlKey: true });
    await type("select all");
    await key("Enter", {}, need(field(), "field"));
    await key("j", { ctrlKey: true });
    await type("delete");
    expect(rows()[0]).toBe("Delete selection");
    await key("Enter", {}, need(field(), "field"));
    await tick(40);
    expect(await ids()).toEqual([]);
    await key("j", { ctrlKey: true });
    await type("undo");
    await key("Enter", {}, need(field(), "field"));
    await tick(40);
    expect(await ids()).toEqual([F1, F2, R]);
  });
});

describe("presenting", () => {
  it("steps through the frames as slides, skips one on request, and gives the view back", async () => {
    await seed();
    await mount();
    expect(zoom()).toBe("100%");
    await act(async () => { need(button("Present frames as slides"), "present button").click(); });
    await tick();
    expect(root().hasAttribute("data-presenting")).toBe(true);
    expect(slideSaid()).toBe("Slide 1 of 2: Frame 1");
    const fitted = zoom();
    expect(fitted).not.toBe("100%");

    await key("ArrowRight");
    expect(slideSaid()).toBe("Slide 2 of 2: Frame 2");
    await key("ArrowRight");
    expect(slideSaid()).toBe("Slide 2 of 2: Frame 2");
    await key("ArrowLeft");
    expect(slideSaid()).toBe("Slide 1 of 2: Frame 1");
    // Editing keys do nothing here: the board is only shown.
    await key("Delete");
    await key("a", { ctrlKey: true });
    expect(canvasLabel()).not.toContain("selected");

    await act(async () => { need(button("Slides"), "slides button").click(); });
    const skip = need(el.querySelector<HTMLInputElement>('input[aria-label="Show Frame 1"]'), "skip toggle");
    await act(async () => { skip.click(); });
    await tick();
    expect(slideSaid()).toBe("Slide 1 of 1: Frame 2");

    await key("Escape");
    expect(el.querySelector(".canvas-present")).toBeNull();
    expect(root().hasAttribute("data-presenting")).toBe(false);
    expect(zoom()).toBe("100%");
    expect(await ids()).toEqual([F1, F2, R]);
  });

  it("keeps a skipped frame on the board: for the next show and after a reload, until it is turned back on", async () => {
    await seed();
    await mount();
    const present = async () => { await act(async () => { need(button("Present frames as slides"), "present button").click(); }); await tick(); };
    await present();
    await act(async () => { need(button("Slides"), "slides button").click(); });
    await act(async () => { need(el.querySelector<HTMLInputElement>('input[aria-label="Show Frame 1"]'), "skip toggle").click(); });
    await tick();
    expect(slideSaid()).toBe("Slide 1 of 1: Frame 2");
    await key("Escape");
    const r = await open();
    expect(r.entries().find((e) => e.id === F1)?.value).toMatchObject({ kind: "frame", skip: true });
    r.close();

    await present();
    expect(slideSaid()).toBe("Slide 1 of 1: Frame 2");
    await key("Escape");
    await act(async () => { render(null, el); });
    await mount();
    await present();
    expect(slideSaid()).toBe("Slide 1 of 1: Frame 2");
    await key("Escape");

    // The reload dropped the undo history, so the way back is the same toggle.
    await present();
    await act(async () => { need(button("Slides"), "slides button").click(); });
    const toggle = need(el.querySelector<HTMLInputElement>('input[aria-label="Show Frame 1"]'), "skip toggle");
    expect(toggle.checked).toBe(false);
    await act(async () => { toggle.click(); });
    await tick();
    // The frame being shown stays the slide; the one turned back on is in the deck again, before it.
    expect(slideSaid()).toBe("Slide 2 of 2: Frame 2");
  });

  it("shows someone who cannot edit which frames are skipped, without letting them change it", async () => {
    const onSkipless = document.createElement("div");
    document.body.append(onSkipless);
    await act(async () => {
      render(<PresentMode order={[F1, F2]} skipped={new Set([F1])} name={(id) => (id === F1 ? "One" : "Two")} onSlide={() => {}} onExit={() => {}} />, onSkipless);
    });
    await act(async () => { need(onSkipless.querySelector<HTMLButtonElement>('button[aria-label="Slides"]'), "slides button").click(); });
    const boxes = [...onSkipless.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((b) => [b.checked, b.disabled])).toEqual([[false, true], [true, true]]);
    const note = need(onSkipless.querySelector(`#${need(boxes[0], "box").getAttribute("aria-describedby")}`), "the reason");
    expect(note.textContent).toContain("not change it");
    expect(need(onSkipless.querySelector("[role='status']"), "status").textContent).toBe("Slide 1 of 1: Two");
    await act(async () => { render(null, onSkipless); });
    onSkipless.remove();
  });

  it("starts on the selected frame", async () => {
    await seed();
    mocks.params = need(linkParams([F2]), "link params");
    await mount();
    await key("j", { ctrlKey: true });
    await type("present");
    await key("Enter", {}, need(field(), "field"));
    await tick();
    expect(slideSaid()).toBe("Slide 2 of 2: Frame 2");
  });
});

describe("links", () => {
  it("opens the board on the linked frame, which can be linked to again", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await seed();
    mocks.params = need(linkParams([F2]), "link params");
    await mount();
    expect(canvasLabel()).toContain("1 selected");
    expect(el.querySelector(".toast-wrap")).toBeNull();
    await key("j", { ctrlKey: true });
    await type("copy link frame");
    expect(rows()[0]).toBe("Copy link to this frame");
    await key("Enter", {}, need(field(), "field"));
    await tick();
    expect(writeText).toHaveBeenCalledWith(encodeLink([F2]));
    expect(writeText).toHaveBeenCalledWith("mini://open?app=dev.mini.canvas&view=main&go=s1:2");
  });

  it("opens the board as usual with a notice when the target was deleted", async () => {
    await seed();
    mocks.params = need(linkParams(["s1:99" as ShapeId]), "link params");
    await mount();
    expect(need(el.querySelector(".toast-wrap"), "notice").textContent).toContain(LINK_GONE);
    expect(canvasLabel()).not.toContain("selected");
    expect(zoom()).toBe("100%");
    expect(await ids()).toEqual([F1, F2, R]);
  });

  it("follows a link that arrives while the Canvas is open", async () => {
    await seed();
    await mount();
    expect(canvasLabel()).not.toContain("selected");
    await act(async () => { for (const fn of listeners.get("command") ?? []) fn({ name: "view.params", args: linkParams([R, F1]) }); });
    await tick();
    expect(canvasLabel()).toContain("2 selected");
  });
});
