// @vitest-environment happy-dom
// Board history in the running Canvas: the view opens on the newest moment, scrubs and plays through the rest, restores
// one after a confirmation (as one undoable change, the board as it was kept first), copies picked shapes back, and
// for someone who can only view plays back without offering either. The rooms are the SDK's real personal ones over
// a fake kv.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, kv: undefined as unknown, params: {} as Record<string, unknown> }));
const listeners = vi.hoisted(() => new Map<string, Set<(c: unknown) => void>>());
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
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
      surface: real.makeSurface(() => {}, handle),
      ui: { setTitle: vi.fn(), toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { HISTORY_ENTRY_MAX, HISTORY_LIMITS, HISTORY_ROOM, momentId, readTimeline, recordEntries, thinStep, validMoment, type Moment, type Timeline } from "../src/history";
import { HistoryMode } from "../src/HistoryMode";
import { WayBar } from "../src/WayBar";
import { validShape, type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";
import { reach } from "./fixtures/boardMenus";
import { forgetPast, historyRoomName, recordNow, requests, type HistoryRoom } from "../src/useBoardHistory";
import { loadEvery } from "../src/late";

// What is fetched when it is first used is here already; its coming has a test of its own (late.ui.test.tsx).
beforeAll(loadEvery, 60_000);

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
/** A button by its accessible name or its text, wherever it is drawn (the kit's dialogs may sit outside the app). */
const button = (label: string) => document.body.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) ?? null;
const click = async (label: string) => {
  const b = button(label) ?? await reach(label, document.body);
  await act(async () => { need(b, `button ${label}`).click(); });
  await tick(20);
};
const mount = async () => { await act(async () => { render(<App />, el); }); await tick(40); };
const view = () => el.querySelector<HTMLElement>('section[aria-label="Board history"]');
const status = () => need(view(), "the history view").querySelector('[role="status"]')?.textContent ?? "";
const pastCanvas = () => need(need(view(), "the history view").querySelector("canvas"), "the history canvas");
const scrub = async (to: number) => {
  const input = need(view()?.querySelector<HTMLInputElement>('input[type="range"]'), "the scrubber");
  await act(async () => { input.value = String(to); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick(10);
};
const key = async (k: string, o: KeyboardEventInit = {}, at: Element = document.body) => {
  await act(async () => { at.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
  await tick(10);
};

beforeEach(async () => {
  kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  mocks.params = {};
  mocks.kv = kv;
  listeners.clear();
});
afterEach(() => { render(null, el); handlers.clear(); });

const F1 = "s1:1" as ShapeId, F2 = "s1:2" as ShapeId, R = "s1:3" as ShapeId;
const shape = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const frame1 = shape({ kind: "frame", parent: { id: "root", pos: "a" }, w: 400, h: 300 });
const frame2 = shape({ kind: "frame", parent: { id: "root", pos: "c" }, x: 1000, w: 400, h: 300 });
const rect = shape({ parent: { id: "root", pos: "e" }, x: 2000, y: 2000 });
const docOf = (entries: [ShapeId, Shape][]): Doc => new Map(entries);
const ONE = docOf([[F1, frame1]]), TWO = docOf([[F1, frame1], [F2, frame2]]), THREE = docOf([[F1, frame1], [F2, frame2], [R, rect]]);

const openBoard = () => createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" }) as unknown as Promise<CanvasRoom>;
const openHistory = () => createCollabRoom<Moment, never>(host, HISTORY_ROOM, { validate: validMoment, maxEntryBytes: HISTORY_ENTRY_MAX }) as Promise<HistoryRoom>;
/** The board as another connection left it, and the moments recorded on the way there. */
const seed = async (board: Doc, moments: Doc[]) => {
  const r = await openBoard();
  await r.batch([...board].map(([id, value]) => ({ op: "set" as const, id, value, ifSeq: 0 })));
  r.close();
  const h = await openHistory();
  let at = Date.now() - 3_600_000;
  for (const doc of moments) {
    expect(await recordNow(h, doc, { by: ["Asha"], client: "seed", limits: HISTORY_LIMITS, now: () => at })).toBe("recorded");
    at += 60_000;
  }
  h.close();
};
const ids = async () => { const r = await openBoard(); const out = r.entries().map((e) => e.id).sort(); r.close(); return out; };
const moments = async (): Promise<Timeline> => { const h = await openHistory(); const t = readTimeline(h.entries()); h.close(); return t; };

describe("opening the history view", () => {
  it.each([false, true])("reopens history without changing the board or stealing focus (outside: %s)", async outside => {
    await seed(THREE, [ONE, TWO, THREE]);
    const collab = mocks.collab as MiniCollab;
    const openRoom = collab.room;
    let attempts = 0;
    let finishRetry: (() => void) | undefined;
    collab.room = (async (name: string, opts: CollabRoomOptions<unknown>) => {
      if (name === HISTORY_ROOM) {
        attempts++;
        if (attempts === 1) throw new Error("temporary history outage");
        await new Promise<void>(resolve => { finishRetry = resolve; });
      }
      return openRoom(name, opts);
    }) as MiniCollab["room"];
    await mount();

    await click("Board history");
    await vi.waitFor(() => expect(view()?.textContent).toContain("temporary history outage"));
    await click("Close history");
    await click("Board history");
    expect(attempts).toBe(1);

    const retry = need(button("Retry opening history"), "retry after a history open failure");
    const other = document.body.appendChild(document.createElement("button"));
    try {
      (outside ? other : retry).focus();
      await act(async () => { retry.click(); retry.click(); });
      expect(document.activeElement).toBe(outside ? other : view());
    } finally { other.remove(); }
    expect(attempts).toBe(2);
    expect(view()?.textContent).toContain("Opening this board's history");
    expect(button("Retry opening history")).toBeNull();
    await act(async () => { need(finishRetry, "pending history retry")(); });
    await vi.waitFor(() => expect(status()).toContain("Version 3 of 3"));
    expect(view()?.textContent).not.toContain("temporary history outage");
    expect(await ids()).toEqual([F1, F2, R]);
    expect((await moments()).moments).toHaveLength(3);
  });

  it("opens from the toolbar on the newest moment and closes on Escape, the board untouched", async () => {
    await seed(THREE, [ONE, TWO, THREE]);
    await mount();
    expect(view()).toBeNull();
    await click("Board history");
    expect(view()).not.toBeNull();
    expect(status()).toContain("Version 3 of 3");
    expect(status()).toContain("Asha");
    expect(status()).toContain("1 added");
    expect(pastCanvas().getAttribute("aria-label")).toContain("3 shapes");
    // The board is already as it was at the newest moment: there is nothing to restore.
    expect(need(button("Restore this version"), "restore").disabled).toBe(true);
    await key("Escape");
    expect(view()).toBeNull();
    expect(await ids()).toEqual([F1, F2, R]);
  });
  it.each(["Escape", "Close history", "external focus"] as const)("restores only the focus taken by Board history after %s", async how => {
    await seed(THREE, [ONE, TWO, THREE]);
    await mount();
    // Board history is a row of the More menu: the More button is what had the keyboard.
    const trigger = need(button("More"), "the More button");
    const outside = document.createElement("button");
    outside.textContent = "Another control";
    document.body.append(outside);
    try {
      trigger.focus();
      await click("Board history");
      expect(document.activeElement).toBe(view());
      if (how === "Close history") {
        need(button(how), "close control").focus();
        await click(how);
      } else {
        const active = how === "external focus" ? outside : need(view()?.querySelector<HTMLInputElement>('input[type="range"]'), "moment slider");
        active.focus();
        await act(() => { active.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
      }
      expect(view()).toBeNull();
      expect(document.activeElement?.tagName).toBe("BUTTON");
      expect(document.activeElement).toBe(how === "external focus" ? outside : trigger);
      expect(await ids()).toEqual([F1, F2, R]);
    } finally { outside.remove(); }
  });

  it("opens from the command menu", async () => {
    await seed(THREE, [ONE, THREE]);
    await mount();
    await key("j", { ctrlKey: true });
    const input = need(el.querySelector<HTMLInputElement>('input[role="combobox"]'), "the menu's field");
    await act(async () => { input.value = "history"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await tick(10);
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await tick(30);
    expect(status()).toContain("Version 2 of 2");
  });
  it("keeps the command menu on both its keys, and offers nothing there that changes the board", async () => {
    await seed(THREE, [ONE, TWO, THREE]);
    await mount();
    // A change of this visit first, so Undo has something to offer, then a selection for the commands that need one.
    await key("a", { ctrlKey: true });
    await key("d", { ctrlKey: true });
    await tick(50);
    const board = async () => { const r = await openBoard(); const out = JSON.stringify(r.entries().map((e) => [e.id, e.value]).sort()); r.close(); return out; };
    const options = () => [...document.body.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? "");
    // Escape as the menu gets it: in its own field, which is where the focus is while it is open.
    const closeMenu = async () => {
      const field = document.body.querySelector<HTMLInputElement>('input[role="combobox"]');
      if (!field) return;
      await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
      await tick(10);
    };
    const before = await board();
    await key("/");
    expect(options().some((o) => o.startsWith("Undo"))).toBe(true);
    await closeMenu();

    await click("Board history");
    await key("j", { ctrlKey: true });
    const listed = options();
    await key("j", { ctrlKey: true });
    expect(options()).toEqual([]);
    await key("/");
    expect(options()).toEqual(listed);
    await closeMenu();
    expect(options()).toEqual([]);
    expect(view()).not.toBeNull();
    for (const edit of ["Undo", "Redo", "Delete selection", "Duplicate selection", "Bring to front", "Send to back", "Tidy up", "Add a sticky note beside", "New mind map", "Paste as mind map", "Import Mermaid", "Rectangle tool", "Connector tool"]) {
      expect(listed.filter((o) => o.startsWith(edit))).toEqual([]);
    }
    // Whatever is offered, run: none of it writes to the board.
    expect(listed.length).toBeGreaterThan(3);
    for (const label of listed) {
      if (!view()) await click("Board history");
      await key("/");
      const option = need([...document.body.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === label), `the command ${label}`);
      await act(async () => { option.click(); });
      await tick(40);
      expect(await board(), label).toBe(before);
      await closeMenu();
      // Pressed where the focus is: a sheet that a command opened may have its own field, and closes from there.
      await key("Escape", {}, document.activeElement ?? document.body);
    }
  });
  it("says so when nothing has been recorded yet", async () => {
    await seed(THREE, []);
    await mount();
    await click("Board history");
    expect(view()?.textContent).toContain("No history yet");
    expect(button("Restore this version")).toBeNull();
    expect(view()?.querySelector('input[type="range"]')).toBeNull();
  });
  it("the board's own keys do not reach it underneath", async () => {
    await seed(THREE, [ONE, THREE]);
    await mount();
    await key("a", { ctrlKey: true });
    await click("Board history");
    await key("Backspace");
    await key("Delete");
    await key("z", { ctrlKey: true });
    await key("Escape");
    expect(await ids()).toEqual([F1, F2, R]);
  });
});

describe("scrubbing", () => {
  it.each(["Right then Later", "End then Left"] as const)("uses every rapid History action: %s", async (sequence) => {
    await seed(THREE, [ONE, TWO, THREE]);
    await mount();
    await click("Board history");
    const mixed = sequence === "Right then Later";
    await scrub(mixed ? 0 : 1);
    expect(status()).toContain(`Version ${mixed ? 1 : 2} of 3`);
    const pane = need(view(), "history pane");
    const advance = need(button("Later version"), "later moment");
    const cas = vi.spyOn(kv, "compareExchange");
    const set = vi.spyOn(kv, "set");
    const drop = vi.spyOn(kv, "delete");
    const press = (key: string) => pane.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await act(async () => {
      if (mixed) { press("ArrowRight"); advance.click(); }
      else { press("End"); press("ArrowLeft"); }
    });
    const expected = mixed ? 3 : 2;
    const scrubber = need(pane.querySelector<HTMLInputElement>('input[type="range"]'), "history scrubber");
    expect(status()).toContain(`Version ${expected} of 3`);
    expect(scrubber.getAttribute("aria-valuetext")).toContain(`Version ${expected} of 3`);
    expect(pastCanvas().getAttribute("aria-label")).toContain(`${expected} shapes`);
    expect({ cas: cas.mock.calls, set: set.mock.calls, drop: drop.mock.calls }).toEqual({ cas: [], set: [], drop: [] });
  });

  it("the scrubber and the arrow keys move between moments, each drawn as the board was", async () => {
    await seed(THREE, [ONE, TWO, THREE]);
    await mount();
    await click("Board history");
    await scrub(0);
    expect(status()).toContain("Version 1 of 3");
    expect(pastCanvas().getAttribute("aria-label")).toContain("1 shape");
    expect(need(button("Earlier version"), "earlier").disabled).toBe(true);
    await key("ArrowRight");
    expect(status()).toContain("Version 2 of 3");
    expect(pastCanvas().getAttribute("aria-label")).toContain("2 shapes");
    await click("Later version");
    expect(status()).toContain("Version 3 of 3");
    expect(need(button("Later version"), "later").disabled).toBe(true);
    await key("Home");
    expect(status()).toContain("Version 1 of 3");
    await key("End");
    expect(status()).toContain("Version 3 of 3");
    await key("ArrowLeft");
    expect(status()).toContain("Version 2 of 3");
    const input = need(view()?.querySelector<HTMLInputElement>('input[type="range"]'), "the scrubber");
    expect(input.getAttribute("aria-valuetext")).toContain("Version 2 of 3");
    // Looking is all it did.
    expect(await ids()).toEqual([F1, F2, R]);
    expect((await moments()).moments).toHaveLength(3);
  });
});

describe("restoring", () => {
  it("asks first, then makes the board the moment again as one undoable change, keeping the board as it was", async () => {
    // The board has moved on since the newest moment: R is on it and in no moment yet.
    await seed(THREE, [ONE, TWO]);
    await mount();
    await click("Board history");
    await scrub(0);
    await click("Restore this version");
    expect(document.body.textContent).toContain("Restore this version?");
    // Nothing happens until it is confirmed.
    expect(await ids()).toEqual([F1, F2, R]);
    await click("Restore");
    await tick(120);
    expect(view()).toBeNull();
    expect(await ids()).toEqual([F1]);
    const t = await moments();
    expect(t.moments).toHaveLength(3);
    const kept = need(t.moments[2], "the third moment");
    expect(kept.note).toBe("before-restore");
    expect([...need(t.docAt(kept.id), "the kept board").keys()].sort()).toEqual([F1, F2, R]);
    // One undo takes the whole restore back.
    await click("Undo");
    await tick(60);
    expect(await ids()).toEqual([F1, F2, R]);
  });
  it("Cancel leaves the board and the history as they were", async () => {
    await seed(THREE, [ONE, TWO]);
    await mount();
    await click("Board history");
    await scrub(0);
    await click("Restore this version");
    await click("Cancel");
    expect(document.body.textContent).not.toContain("Restore this version?");
    expect(view()).not.toBeNull();
    expect(await ids()).toEqual([F1, F2, R]);
    expect((await moments()).moments).toHaveLength(2);
  });
});

describe("copying to the board", () => {
  it("adds the picked shapes of a moment to the board as it is now", async () => {
    await seed(TWO, [THREE, TWO]);
    await mount();
    await click("Board history");
    await scrub(0);
    expect([...document.body.querySelectorAll("button")].some((b) => b.textContent?.includes("to board"))).toBe(false);
    // The board's viewport starts at (-40, -40): the rectangle at 2000 is under 2090.
    const at = { clientX: 2090, clientY: 2090, button: 0, bubbles: true };
    await act(async () => { pastCanvas().dispatchEvent(new MouseEvent("pointerdown", at)); pastCanvas().dispatchEvent(new MouseEvent("pointerup", at)); });
    await tick(10);
    await click("Copy 1 to board");
    await tick(80);
    expect(view()).toBeNull();
    const after = await ids();
    expect(after).toHaveLength(3);
    expect(after).not.toContain(R);
    await click("Undo");
    await tick(60);
    expect(await ids()).toEqual([F1, F2]);
  });
});

describe("versions with names", () => {
  const field = () => need(view()?.querySelector<HTMLInputElement>(".hv-name input"), "the name's field");
  const write = async (text: string) => {
    await act(async () => { field().value = text; field().dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { need(view()?.querySelector("form.hv-name"), "the form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await tick(80);
  };
  const rows = () => [...need(view(), "history").querySelectorAll(".hv-row strong")].map((x) => x.textContent);

  it("saves the board as it is now under a name, and finds it again when the history is opened later", async () => {
    await seed(THREE, [ONE, TWO]);
    await mount();
    await click("Board history");
    await click("Save this version");
    await write("  Before the review ");
    expect(rows()[0]).toBe("Before the review");
    expect(view()?.textContent).toContain("Saved as “Before the review”");
    expect(status()).toContain("Version 3 of 3");
    expect((await moments()).moments).toHaveLength(3);
    await key("Escape");
    await click("Board history");
    await tick(40);
    expect(rows()[0]).toBe("Before the review");
    // The board itself was only looked at.
    expect(await ids()).toEqual([F1, F2, R]);
  });
  it("names, renames and takes the name off an earlier version, with Undo", async () => {
    await seed(THREE, [ONE, TWO, THREE]);
    await mount();
    await click("Board history");
    await scrub(0);
    const name = need([...document.body.querySelectorAll<HTMLButtonElement>('button[aria-label^="Name the version"]')].at(-1), "name the oldest");
    await act(async () => { name.click(); });
    await write("First sketch");
    expect(rows().at(-1)).toBe("First sketch");
    expect(status()).toContain("“First sketch”");
    await click("Rename First sketch");
    await write("Kick off");
    expect(rows().at(-1)).toBe("Kick off");
    await click("Take the name off Kick off");
    await tick(60);
    expect(rows()).not.toContain("Kick off");
    expect(rows()).toHaveLength(3);
    await act(async () => { need(view()?.querySelector<HTMLButtonElement>(".hv-toast button"), "Undo in the notice").click(); });
    await tick(60);
    expect(rows().at(-1)).toBe("Kick off");
    await click("Named only 1");
    expect(rows()).toEqual(["Kick off"]);
  });
  it("the arrows go through the list, and end there", async () => {
    await seed(THREE, [ONE, TWO, THREE]);
    await mount();
    await click("Board history");
    const press = async (k: string) => {
      const on = need(view()?.querySelector<HTMLElement>('.hv-pick[aria-current="true"]'), "the version on show");
      on.focus();
      await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
      await tick(20);
    };
    const heard = vi.fn();
    window.addEventListener("keydown", heard);
    try {
      await press("ArrowDown");
      expect(status()).toContain("Version 2 of 3");
      await press("End");
      expect(status()).toContain("Version 1 of 3");
      await press("ArrowRight");
      expect(status()).toContain("Version 2 of 3");
      await press("Home");
      expect(status()).toContain("Version 3 of 3");
      expect(heard).not.toHaveBeenCalled();
    } finally { window.removeEventListener("keydown", heard); }
  });
  it("Escape in the name's field leaves the field, not the history", async () => {
    await seed(ONE, [ONE]);
    await mount();
    await click("Board history");
    await click("Save this version");
    await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(view()).not.toBeNull();
    expect(view()?.querySelector(".hv-name")).toBeNull();
  });
  it("the versions are all there when the names cannot be read, and a press asks again", async () => {
    await seed(THREE, [ONE, THREE]);
    const collab = mocks.collab as MiniCollab, openRoom = collab.room;
    let down = true;
    collab.room = (async (name: string, opts: CollabRoomOptions<unknown>) => { if (down && name === "canvas-saved") throw new Error("no answer"); return openRoom(name, opts); }) as MiniCollab["room"];
    await mount();
    await click("Board history");
    await tick(30);
    expect(view()?.textContent).toContain("Names could not be loaded");
    expect(rows()).toHaveLength(2);
    expect(button("Save this version")).toBeNull();
    down = false;
    await click("Try again");
    await tick(40);
    expect(view()?.textContent).not.toContain("Names could not be loaded");
    expect(button("Save this version")).not.toBeNull();
  });
});

describe("putting back only what was picked", () => {
  it("brings one item back in its place, keeps what was added since, and one Undo takes it away", async () => {
    const S = "s1:9" as ShapeId, now = docOf([[F1, { ...frame1, x: 50 }], [S, shape({ parent: { id: "root", pos: "x" }, y: 700 })]]);
    await seed(now, [THREE, now]);
    await mount();
    await click("Board history");
    await scrub(0);
    await act(async () => { need([...need(view(), "history").querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.startsWith("Changes")), "changes").click(); });
    await act(async () => { need([...need(view(), "history").querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === "The board now"), "the board now").click(); });
    await tick(10);
    const boxes = [...need(view(), "history").querySelectorAll<HTMLInputElement>('.hv-change input[type="checkbox"]')];
    // Two frames and shapes went, one moved, one came.
    expect(boxes).toHaveLength(4);
    const lost = need(boxes.find((b) => b.closest("li")?.textContent?.includes("Rectangle") && b.closest("section")?.getAttribute("aria-label") === "Removed since"), "the rectangle that went");
    await act(async () => { lost.click(); });
    await tick(10);
    await click("Put back 1 item");
    await tick(120);
    expect(view()).toBeNull();
    expect(await ids()).toEqual([R, S, F1].sort());
    expect(document.body.textContent).toContain("Put back 1 item");
    const r = await openBoard();
    expect(r.get(R)?.value).toEqual(rect);
    expect((r.get(F1)?.value as BoxShape | undefined)?.x).toBe(50);
    r.close();
    await click("Undo");
    await tick(60);
    expect(await ids()).toEqual([F1, S].sort());
  });
});

describe("the view by itself", () => {
  const timelineOf = (docs: Doc[]): Timeline => {
    let raw: { id: string; value: Moment; seq: number }[] = [];
    let n = 0;
    docs.forEach((doc, i) => {
      const entries = recordEntries(readTimeline(raw), doc, { at: 1_000_000 + i * 60_000, by: ["Asha"], id: () => momentId(1_000_000 + i, "t", n++), limits: HISTORY_LIMITS });
      // Match room.entries(): each revision is a new snapshot, because readTimeline memoizes the array.
      raw = [...raw, ...entries.map(e => ({ ...e, seq: 1 }))];
    });
    return readTimeline(raw);
  };
  const show = async (o: { readOnly?: boolean; playMs?: number; live?: Doc; onRestore?: () => void; onCopy?: () => void; paused?: boolean; offline?: boolean; timeline?: Timeline; foot?: (m: { at: number }) => VNode; onExit?: () => void } = {}) => {
    await act(async () => {
      render(<HistoryMode timeline={o.timeline ?? timelineOf([ONE, TWO, THREE])} state="ready" live={o.live ?? new Map()} readOnly={o.readOnly ?? false} paused={o.paused ?? false} offline={o.offline ?? false}
        viewport={{ x: -40, y: -40, zoom: 1 }} zoom={{ min: 0.1, max: 8 }} playMs={o.playMs ?? 20} onRestore={o.onRestore ?? (() => {})} onCopy={o.onCopy ?? (() => {})} onExit={o.onExit ?? (() => {})} {...(o.foot ? { foot: o.foot } : {})} />, el);
    });
    await tick(10);
  };

  it("Escape in the box for another way closes the box and not the history, and arrows in it move no moment", async () => {
    const onExit = vi.fn(), host = { board: "canvas.session.44444444-aaaa-4bbb-8ccc-000000000004", running: null, go: () => {}, tell: () => {}, call: async () => ({ moments: [{ id: "m", task: "r", at: 1, text: "Drew the board", open: true }] }) };
    await show({ onExit, foot: (m) => <WayBar host={host} at={m.at} /> });
    await click("Try another way from here");
    const box = need(el.querySelector<HTMLInputElement>(".way-bar input"), "the box");
    expect(document.activeElement).toBe(box);
    const before = status();
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true })); });
    expect(status()).toBe(before);
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(onExit).not.toHaveBeenCalled();
    expect(el.querySelector(".way-bar input")).toBeNull();
    expect(document.activeElement?.textContent).toBe("Try another way from here");
  });

  it.each(["appends a moment", "removes the reviewed moment"])("never retargets a restore when a teammate %s", async (change) => {
    const timeline = timelineOf([ONE, TWO]);
    const reviewed = need(timeline.moments[1], "the reviewed moment").id;
    const onRestore = vi.fn();
    await show({ timeline, onRestore });
    await click("Restore this version");
    expect(button("Restore")).not.toBeNull();
    const updated = timelineOf(change === "appends a moment" ? [ONE, TWO, THREE] : [ONE]);
    await show({ timeline: updated, onRestore });
    if (change === "appends a moment") {
      expect(status()).toContain("Version 3 of 3");
      await click("Restore");
      expect(onRestore).toHaveBeenCalledExactlyOnceWith(reviewed);
    } else {
      expect(button("Restore")).toBeNull();
      expect(onRestore).not.toHaveBeenCalled();
    }
  });

  it("keeps the reviewed moment selected when the timeline gains another", async () => {
    const onRestore = vi.fn(), onCopy = vi.fn();
    await show({ timeline: timelineOf([ONE, TWO]), onRestore, onCopy });
    await scrub(0);
    await show({ timeline: timelineOf([ONE, TWO, THREE]), onRestore, onCopy });
    expect(status()).toContain("Version 1 of 3");
    expect(pastCanvas().getAttribute("aria-label")).toContain("1 shape");
    await key("ArrowRight");
    expect(status()).toContain("Version 2 of 3");
    expect(onRestore).not.toHaveBeenCalled();
    expect(onCopy).not.toHaveBeenCalled();
  });

  it.each([false, true])("does not substitute a later board when a teammate thins the selected moment (outside focus: %s)", async outside => {
    const before = timelineOf([ONE, TWO, THREE]), onRestore = vi.fn(), onCopy = vi.fn();
    await show({ timeline: before, onRestore, onCopy });
    await scrub(0);
    const selected = need(before.moments[0], "oldest selected moment").id;
    expect(status()).toContain("Version 1 of 3");
    const thinning = thinStep(before, 1_300_000, { ...HISTORY_LIMITS, moments: 2 }, n => momentId(1_300_000, "trim", n));
    if (thinning?.kind !== "rewrite" || thinning.value.hidden === undefined) throw new Error("expected the real history retention rule to hide the selected moment");
    expect(thinning.id).toBe(selected);
    const thinned = readTimeline([...before.entries.values()].map(e => e.id === thinning.id
      ? { id: e.id, value: thinning.value, seq: e.seq + 1 } : e));
    const pane = need(view(), "history pane");
    const slider = need(pane.querySelector<HTMLInputElement>('input[type="range"]'), "history scrubber");
    const other = document.body.appendChild(document.createElement("button"));
    try {
      (outside ? other : slider).focus();
      expect(document.activeElement).toBe(outside ? other : slider);
      await show({ timeline: thinned, onRestore, onCopy });
      expect(slider.isConnected).toBe(false);
      expect(view()).toBe(pane);
      expect(document.activeElement).toBe(outside ? other : pane);
    } finally { other.remove(); }
    expect(status()).toContain("The selected version is no longer in this history.");
    expect(button("Restore this version")).toBeNull();
    expect(button("Copy 1 to board")).toBeNull();
    expect(pastCanvas().getAttribute("aria-label")).toBe("No version to show");
    expect(onRestore).not.toHaveBeenCalled();
    expect(onCopy).not.toHaveBeenCalled();
    await click("Show latest version");
    expect(status()).toContain("Version 2 of 2");
    expect(pastCanvas().getAttribute("aria-label")).toContain("3 shapes");
    expect(onRestore).not.toHaveBeenCalled();
    expect(onCopy).not.toHaveBeenCalled();
    await click("Restore this version");
    await click("Restore");
    expect(onRestore).toHaveBeenCalledExactlyOnceWith(thinned.moments[1]?.id);
  });

  it("keeps copy picks on the exact reviewed moment when a teammate records another", async () => {
    const revised = docOf([[F1, frame1], [F2, frame2], [R, { ...rect, text: "Later revision" }]]);
    const timeline = timelineOf([ONE, THREE]), next = timelineOf([ONE, THREE, revised]);
    const reviewed = need(timeline.moments[1], "reviewed moment").id;
    const onCopy = vi.fn();
    const pick = async () => {
      const at = { clientX: 2090, clientY: 2090, button: 0, bubbles: true };
      await act(() => { pastCanvas().dispatchEvent(new MouseEvent("pointerdown", at)); pastCanvas().dispatchEvent(new MouseEvent("pointerup", at)); });
    };
    await show({ timeline, onCopy });
    await pick();
    expect(button("Copy 1 to board")).toBeTruthy();
    await show({ timeline: next, onCopy });
    expect(status()).toContain("Version 2 of 3");
    await click("Copy 1 to board");
    expect(onCopy).toHaveBeenCalledExactlyOnceWith(reviewed, [R]);
    await scrub(2);
    expect(button("Copy 1 to board")).toBeNull();
    await pick();
    await click("Copy 1 to board");
    expect(onCopy).toHaveBeenLastCalledWith(next.moments[2]?.id, [R]);
  });

  it("plays from the first moment when started at the last, and stops by itself at the newest", async () => {
    await show({ playMs: 20 });
    expect(status()).toContain("Version 3 of 3");
    await click("Play");
    await tick(150);
    expect(status()).toContain("Version 3 of 3");
    expect(button("Play")).not.toBeNull();
    expect(button("Pause")).toBeNull();
  });
  it("leaves History playing or paused while Space is held", async () => {
    await show({ playMs: 60_000 });
    await key(" ");
    expect(button("Pause")).not.toBeNull();
    await key(" ", { repeat: true });
    expect(button("Pause")).not.toBeNull();

    await key(" ");
    expect(button("Play")).not.toBeNull();
    await key(" ", { repeat: true });
    expect(button("Play")).not.toBeNull();
    expect(status()).toContain("Version 1 of 3");
  });

  it("pauses where it stands, and Space plays on from there", async () => {
    await show({ playMs: 150 });
    await click("Play");
    expect(status()).toContain("Version 1 of 3");
    expect(button("Pause")).not.toBeNull();
    await click("Pause");
    await tick(350);
    expect(status()).toContain("Version 1 of 3");
    await key(" ");
    expect(button("Pause")).not.toBeNull();
    await tick(220);
    expect(status()).toContain("Version 2 of 3");
    // Stepping by hand stops the playback.
    await key("ArrowLeft");
    expect(button("Play")).not.toBeNull();
    await tick(350);
    expect(status()).toContain("Version 1 of 3");
  });
  it("view-only access plays back and scrubs, and is offered neither restore nor copy", async () => {
    const onRestore = vi.fn(), onCopy = vi.fn();
    await show({ readOnly: true, onRestore, onCopy });
    await scrub(0);
    expect(status()).toContain("Version 1 of 3");
    const restore = need(button("Restore this version"), "restore");
    expect(restore.disabled).toBe(true);
    expect([...document.body.querySelectorAll("button")].some((b) => /to board|Put back|Save|Name the/.test(b.textContent ?? ""))).toBe(false);
    expect(restore.getAttribute("title")).toContain("view this board");
    await act(async () => { restore.click(); });
    expect(document.body.textContent).not.toContain("Restore this version?");
    await click("Play");
    await tick(120);
    expect(status()).toContain("Version 3 of 3");
    expect(onRestore).not.toHaveBeenCalled();
    expect(onCopy).not.toHaveBeenCalled();
  });
  it("says when part of the history is from a newer version, and says nothing when none is", async () => {
    await show();
    expect(el.querySelector(".canvas-history-newer")).toBeNull();
    const base = timelineOf([ONE]).moments[0]?.id ?? null;
    const newer = { id: momentId(2_000_000, "t", 9), value: { v: 2, at: 2_000_000, by: ["Bo"], base, set: {}, del: [] } as unknown as Moment, seq: 1 };
    const mine = [...timelineOf([ONE]).entries.values()];
    await show({ timeline: readTimeline([...mine, newer]) });
    expect(el.querySelector(".canvas-history-newer")?.textContent).toContain("recorded by a newer version of Canvas");
    expect(el.textContent).toContain("Version 1 of 1");
  });

  it("does not report an empty history while a retained recorded moment is missing its base", async () => {
    const complete = timelineOf([ONE, TWO]);
    const latest = need(complete.moments.at(-1), "latest moment");
    const partial = readTimeline([need(complete.entries.get(latest.id), "retained delta")]);
    const empty = () => view()?.querySelector(".canvas-history-empty")?.textContent;
    const onRestore = vi.fn(), onCopy = vi.fn();
    await show({ timeline: readTimeline([]), onRestore, onCopy });
    expect(empty()).toContain("No history yet");
    expect(partial.broken).toEqual([latest.id]);
    await show({ timeline: partial, onRestore, onCopy });
    expect(empty()).toBe("No versions are available to view here.");
    expect(button("Restore this version")).toBeNull();
    expect(button("Copy 1 to board")).toBeNull();

    await show({ timeline: partial, offline: true, onRestore, onCopy });
    expect(empty()).toBe("Reconnect to check this board’s history.");
    await show({ timeline: complete, onRestore, onCopy });
    expect(empty()).toBeUndefined();
    expect(status()).toContain("Version 2 of 2");
    expect(onRestore).not.toHaveBeenCalled();
    expect(onCopy).not.toHaveBeenCalled();
  });

  it("does not report an empty history when its only retained moment needs a newer Canvas", async () => {
    const newer = { id: momentId(2_000_000, "t", 9), value: { v: 2, at: 2_000_000, by: ["Bo"], base: null, set: {}, del: [] } };
    const timeline = readTimeline([newer]);
    await show({ timeline });
    expect(view()?.querySelector(".canvas-history-empty")?.textContent).toBe("No versions are available to view here.");
    expect(view()?.querySelector(".canvas-history-newer")?.textContent).toContain("recorded by a newer version of Canvas");
    expect(pastCanvas().getAttribute("aria-label")).toBe("No version to show");
  });

  it("says when the history is full", async () => {
    await show({ paused: true });
    expect(view()?.textContent).toContain("history is full");
  });
});

describe("the history room", () => {
  it("goes with an own board that was deleted for good, names and all, and with no other", async () => {
    for (const k of ["canvas.past.abc123/e/m1", "canvas.saved.abc123/e/m1", "canvas.past.abc1234/e/m1", "canvas-history/e/m1", "canvas.copy.abc123/meta"]) kv.store.set(`collab/v1/p/${k}`, 1);
    await forgetPast(kv, "canvas.copy.abc123");
    await forgetPast(kv, `canvas.team.${crypto.randomUUID()}`);
    expect([...kv.store.keys()].sort()).toEqual(["collab/v1/p/canvas-history/e/m1", "collab/v1/p/canvas.copy.abc123/meta", "collab/v1/p/canvas.past.abc1234/e/m1"]);
  });
  it("is named for the board: the shared one, or a copy board's own", () => {
    expect(historyRoomName(null)).toBe(HISTORY_ROOM);
    expect(historyRoomName("canvas.copy.abc123")).toBe("canvas.past.abc123");
    expect(historyRoomName("canvas.copy.")).toBeNull();
    expect(historyRoomName("something-else")).toBeNull();
  });
  it("splits a long write into requests the portal accepts", () => {
    const ops = Array.from({ length: 120 }, (_, i) => ({ op: "del" as const, id: momentId(i, "t", i) }));
    const parts = requests(ops);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.flat()).toEqual(ops);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(50);
  });
  it("records the board only when it differs from the newest moment", async () => {
    const h = await openHistory();
    const o = { by: ["Asha"], client: "abc", limits: HISTORY_LIMITS };
    expect(await recordNow(h, ONE, o)).toBe("recorded");
    expect(await recordNow(h, ONE, o)).toBe("same");
    expect(await recordNow(h, TWO, { ...o, note: "before-restore" })).toBe("recorded");
    const t = readTimeline(h.entries());
    expect(t.moments.map((m) => m.note)).toEqual([undefined, "before-restore"]);
    h.close();
  });
});
