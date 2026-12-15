// @vitest-environment happy-dom
// Board history with two editors on one board (useBoardHistory.tsx wired into App.tsx): two Canvases open on the same
// board room and the same history room, with the clock and the recorder's watch driven by hand. One of them records a
// moment, the other covers for a recorder that has stalled, two that record at once leave one moment, and a restore
// reaches the other person as one change that the restorer's undo takes back. The rooms are the SDK's real ones over
// teamNet.ts's relay; only time is faked (the date and the intervals, so the rooms' own timeouts still run).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, settings: {} as Record<string, unknown>,
  call: undefined as ((action: string) => Promise<unknown>) | undefined }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, get settings() { return mocks.settings; }, get call() { return mocks.call; },
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { COLLAB_LIMITS, collabScopeKey } from "@mini/types";
import type { CollabRoom, MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { FEEDBACK_ROOM, newThread, resolution, type Note } from "../src/feedback";
import { VERSIONS_ROOM } from "../src/nextVersion";
import { HISTORY_LIMITS, HISTORY_ROOM, readTimeline, type Moment, type Timeline } from "../src/history";
import { recordNow, WATCH_MS } from "../src/useBoardHistory";
import type { BoxShape, ShapeId } from "../src/model";
import { fakeCollab, relay, teamScope } from "./teamNet";


for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}),
  set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** The clock moved on by `ms`, a watch at a time, with what each watch started given the time to finish. */
const pass = async (ms: number) => {
  for (let t = 0; t < ms; t += WATCH_MS) {
    await act(async () => { vi.advanceTimersByTime(Math.min(WATCH_MS, ms - t)); });
    await tick(20);
  }
};

/** One person's Canvas: its place on the page, the board room it opened, and their hands on it. */
function person(scope: CollabScope) {
  const el = document.createElement("div");
  document.body.append(el);
  let room: CanvasRoom | undefined;
  let historyRoom: CollabRoom<Moment, never> | undefined;
  let bound = fakeCollab(scope, net);
  const scopeListeners = new Set<(scope: CollabScope) => void>();
  const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("no canvas"); return c; };
  /** The view starts at world (-40, -40), zoom 1, and the canvas sits at the page origin: client = world + 40. */
  const pointer = async (type: string, wx: number, wy: number) => {
    await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: wx + 40, clientY: wy + 40, bubbles: true, button: 0, pointerId: 1 })); });
  };
  /** A button of theirs by its accessible name or its text (the kit's dialogs may sit outside the app). */
  const button = (label: string) => [...el.querySelectorAll("button"), ...document.body.querySelectorAll("button")]
    .find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
  const me = {
    /** Opens their Canvas, keeping hold of the board's room as their Canvas has it. */
    async open() {
      const collab: MiniCollab = {
        ...bound.collab,
        scope: () => bound.collab.scope(),
        onScope(fn) { scopeListeners.add(fn); return () => { scopeListeners.delete(fn); }; },
        room: (async (name: string, opts?: never) => {
          const r = await bound.collab.room(name, opts);
          if (name === "canvas") room = r as unknown as CanvasRoom;
          if (name === HISTORY_ROOM) historyRoom = r as unknown as CollabRoom<Moment, never>;
          return r;
        }) as MiniCollab["room"],
      };
      mocks.collab = collab;
      await act(async () => { render(<App />, el); });
      await tick(40);
    },
    async switchTo(next: CollabScope, relayNet: ReturnType<typeof relay>) {
      await act(() => { bound = fakeCollab(next, relayNet); for (const listener of scopeListeners) listener(next); });
      await vi.waitFor(() => expect(historyRoom?.scope.key).toBe(next.key));
    },
    close() { render(null, el); el.remove(); },
    button,
    pinTransform(frame: string) {
      return [...el.querySelectorAll<HTMLButtonElement>(".fb-pin")].find(pin => pin.dataset.frame === frame)?.style.transform;
    },
    async selectLayer(id: string) {
      const row = () => [...el.querySelectorAll<HTMLButtonElement>("button[data-layer-id]")].find(button => button.dataset.layerId === id);
      if (!row()) await me.click("Layers");
      const target = row();
      if (!target) throw new Error("missing layer");
      await act(() => target.click());
      await tick();
    },
    onReplaced(fn: () => void) { if (!room) throw new Error("no room is open"); return room.subscribe("replaced", fn); },
    onHistoryReplaced(fn: () => void) { if (!historyRoom) throw new Error("no Canvas history room is open"); return historyRoom.subscribe("replaced", fn); },
    async pickHistoryShape(x: number, y: number, disabled = false) {
      const history = el.querySelector('section[aria-label="Board history"] canvas');
      if (!history) throw new Error("no history canvas");
      const at = { clientX: x + 40, clientY: y + 40, button: 0, bubbles: true };
      await act(() => {
        history.dispatchEvent(new MouseEvent("pointerdown", at));
        history.dispatchEvent(new MouseEvent("pointerup", at));
      });
      await vi.waitFor(() => expect(button("Copy 1 to board")?.disabled).toBe(disabled));
    },
    /** The ids on the board as this person's Canvas has it. */
    ids: () => { if (!room) throw new Error("no room is open"); return room.entries().map((e) => e.id as ShapeId).sort(); },
    /** How many times their board room has told them of a change. */
    heard() {
      if (!room) throw new Error("no room is open");
      const changes: number[] = [];
      room.subscribe("change", (e) => { if (e.entries.length || e.removed.length) changes.push(e.entries.length + e.removed.length); });
      return changes;
    },
    /** Draws a rectangle from `from` to `to`. */
    async draw(from: [number, number], to: [number, number]) {
      await me.click("Rectangle");
      await pointer("pointerdown", ...from);
      await pointer("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
      await pointer("pointermove", ...to);
      await pointer("pointerup", ...to);
      await tick();
    },
    async selectAt(x: number, y: number) {
      await pointer("pointerdown", x, y);
      await pointer("pointerup", x, y);
      await tick();
    },
    async selectAll() {
      await act(() => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true })); });
      await tick();
    },
    async click(label: string) {
      const b = button(label);
      if (!b) throw new Error(`no button "${label}"`);
      await act(async () => { b.click(); });
      await tick();
    },
    /** The history view's scrubber moved to the moment at `to`. */
    async scrub(to: number) {
      const input = el.querySelector<HTMLInputElement>('section[aria-label="Board history"] input[type="range"]');
      if (!input) throw new Error("no scrubber");
      await act(async () => { input.value = String(to); input.dispatchEvent(new Event("input", { bubbles: true })); });
      await tick(10);
    },
  };
  return me;
}

let net: ReturnType<typeof relay>;
const people: ReturnType<typeof person>[] = [];
const join = async (scope: CollabScope) => { const p = person(scope); people.push(p); await p.open(); return p; };
const ME = { id: "usr_me", name: "Me" }, ASHA = { id: "usr_asha", name: "Asha" };
/** The history room as the relay holds it: what any Canvas opening the board would read. */
const stored = () => [...net.room(HISTORY_ROOM).entries].filter(([, e]) => !e.tomb);
const timeline = (): Timeline => readTimeline(stored().map(([id, e]) => ({ id, value: e.value, seq: e.seq })));
/** Who wrote each moment into the room, oldest first. */
const writers = () => { const by = new Map(stored().map(([id, e]) => [id, e.by])); return timeline().moments.map((m) => by.get(m.id)); };
const shapesAt = (i: number) => { const t = timeline(), m = t.moments[i]; return m ? t.docAt(m.id)?.size ?? null : null; };
const L = HISTORY_LIMITS;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  net = relay();
});
afterEach(() => {
  for (const p of people.splice(0)) p.close();
  mocks.collab = undefined; mocks.settings = {}; mocks.call = undefined;
  vi.useRealTimers();
});

it("records an emptied destination board after queued watches from the previous board finish", async () => {
  const firstScope = teamScope("member", ME);
  if (firstScope.kind !== "workspace") throw new Error("expected a team workspace");
  const ids = { account: firstScope.account, orgId: firstScope.orgId, workspaceId: "ws_history_destination" };
  const nextScope = { ...firstScope, ...ids, key: collabScopeKey("workspace", ids) };
  const nextNet = relay(), origin = fakeCollab(firstScope, net), destination = fakeCollab(nextScope, nextNet);
  const other = { id: "usr_zz", name: "Teammate" };
  const sender = await fakeCollab({ ...firstScope, self: other }, net).collab.room<BoxShape, never>("canvas");
  const nextPeer = fakeCollab({ ...nextScope, self: other }, nextNet).collab;
  const nextBoard = await nextPeer.room<BoxShape, never>("canvas");
  const nextPast = await nextPeer.room<Moment, never>(HISTORY_ROOM);
  const A = "example:1" as ShapeId, B = "example:2" as ShapeId;
  const box: BoxShape = { kind: "rect", parent: { id: "root", pos: "a" }, x: 10, y: 10, w: 80, h: 50, rot: 0, fill: "accent", stroke: "accent" };
  const sourcePast = net.room(HISTORY_ROOM);
  const el = document.body.appendChild(document.createElement("div"));
  const readNext = () => readTimeline(nextPast.entries());
  let current = origin, openedHistory: CollabRoom<unknown, unknown> | undefined;
  const watchers = new Set<(scope: CollabScope) => void>();
  const switching: MiniCollab = {
    ...origin.collab,
    scope: () => current.collab.scope(),
    room: (async (name, opts) => {
      const r = await current.collab.room(name, opts);
      if (name === HISTORY_ROOM) openedHistory = r;
      return r;
    }) as MiniCollab["room"],
    onScope(fn) { watchers.add(fn); return () => { watchers.delete(fn); }; },
  };
  try {
    await nextBoard.update(B, box, { ifSeq: 0 });
    expect(await recordNow(nextPast, new Map([[B, box]]), { by: [other.name], client: "seed", limits: L, now: () => Date.now() - L.gapMs * 2 })).toBe("recorded");
    await nextBoard.remove(B);
    expect(readNext().moments).toHaveLength(1);
    mocks.collab = switching;
    await act(() => { render(<App />, el); });
    await tick(60);
    await vi.waitFor(() => expect(openedHistory?.scope.key).toBe(firstScope.key));

    sourcePast.pause();
    await act(async () => { await sender.update(A, box, { ifSeq: 0 }); });
    await pass(L.quietMs + WATCH_MS);
    expect(sourcePast.waiting).toBe(1); // First watch already issued a write to A, whose receipt is held.
    await act(async () => { await sender.update(A, { ...box, w: 120 }); });
    await pass(L.gapMs + L.quietMs + WATCH_MS); // Clear the gap from the optimistic first moment before the later watch queues.
    expect(sourcePast.waiting).toBe(1);

    await act(() => { current = destination; for (const fn of watchers) fn(nextScope); });
    await vi.waitFor(() => expect(openedHistory?.scope.key).toBe(nextScope.key));
    await tick(60);
    expect(readNext().moments).toHaveLength(1);
    sourcePast.resume();
    await tick(100);
    await pass(L.quietMs + 2 * WATCH_MS);

    const then = readNext();
    expect(then.moments, "the destination’s empty-board change must still be recorded").toHaveLength(2);
    expect(then.docAt(then.moments[1]!.id)?.size).toBe(0);
    expect(then.docAt(then.moments[0]!.id)?.get(B)).toEqual(box);
    expect(sourcePast.log).toHaveLength(1);
  } finally {
    sourcePast.resume();
    await act(() => { render(null, el); });
    el.remove();
    sender.close();
    nextBoard.close();
    nextPast.close();
  }
});

describe("recording with two editors on the board", () => {
  it("only the one whose id sorts first records a moment, with both their names on it", async () => {
    const mine = await join(teamScope("member", ME)), asha = await join(teamScope("member", ASHA));
    // A presence beat goes by, so each knows the other by name (the first one in said hello before the second came).
    await pass(COLLAB_LIMITS.presenceMs);
    await mine.draw([10, 20], [130, 100]);
    await asha.draw([300, 20], [420, 100]);
    expect(asha.ids()).toHaveLength(2);
    expect(mine.ids()).toEqual(asha.ids());
    // Not yet quiet for long enough: nobody records.
    await pass(L.quietMs - WATCH_MS);
    expect(timeline().moments).toHaveLength(0);
    await pass(2 * WATCH_MS);
    expect(writers()).toEqual(["usr_asha"]);
    expect([...(timeline().moments[0]?.by ?? [])].sort()).toEqual(["Asha", "Me"]);
    expect(shapesAt(0)).toBe(2);
    // The other's turn comes and goes: the board is in a moment already, so there is nothing for them to add.
    await pass(L.standbyMs + 2 * WATCH_MS);
    expect(writers()).toEqual(["usr_asha"]);
  });

  it("the other one records once the recorder has been quiet for the standby time, and not before", async () => {
    const mine = await join(teamScope("member", ME));
    // Asha is on the board and can write, but her Canvas is not recording: a room of hers with no Canvas behind it.
    const hers = await fakeCollab(teamScope("member", ASHA), net).collab.room("canvas");
    await tick(40);
    await mine.draw([10, 20], [130, 100]);
    await pass(L.quietMs + L.standbyMs - WATCH_MS);
    expect(timeline().moments).toHaveLength(0);
    await pass(2 * WATCH_MS);
    expect(writers()).toEqual(["usr_me"]);
    expect(shapesAt(0)).toBe(1);
    hers.close();
  });

  it("someone who can only view is not waited for", async () => {
    const mine = await join(teamScope("member", ME));
    const hers = await fakeCollab(teamScope("viewer", ASHA), net).collab.room("canvas");
    await tick(40);
    await mine.draw([10, 20], [130, 100]);
    await pass(L.quietMs + 2 * WATCH_MS);
    expect(writers()).toEqual(["usr_me"]);
    hers.close();
  });

  it("two who record at the same watch leave one moment", async () => {
    // One person on two devices: both lead, and both watches fall due in the same tick.
    const mine = await join(teamScope("member", ME)), other = await join(teamScope("member", ME));
    await mine.draw([10, 20], [130, 100]);
    expect(other.ids()).toHaveLength(1);
    await pass(L.quietMs + 2 * WATCH_MS);
    // Both wrote, neither having heard the other; the one the room took second took its own off the timeline.
    expect(stored()).toHaveLength(2);
    expect(timeline().moments).toHaveLength(1);
    expect(shapesAt(0)).toBe(1);
    await pass(L.gapMs + L.standbyMs);
    expect(timeline().moments).toHaveLength(1);
    // The next moment is built on the one that stayed, and holds the whole board.
    await other.draw([300, 20], [420, 100]);
    await pass(L.quietMs + 2 * WATCH_MS);
    expect([shapesAt(0), shapesAt(1)]).toEqual([1, 2]);
    expect(timeline().broken).toEqual([]);
  });
});

it.each(["queued", "confirmed"] as const)("waits for Canvas History Copy to reach teammates (%s)", async result => {
  const open = net.driver;
  let intercept = false, requests = 0;
  let release!: () => void;
  const reply = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(net, "driver").mockImplementation(ctx => {
    const driver = open(ctx);
    return { ...driver, send: async ops => {
      if (intercept && ctx.scope.self?.id === ASHA.id && ops.some(op => op.op === "set")) {
        requests++;
        await reply;
        if (result === "queued") return { head: net.log.at(-1)?.seq ?? 0, applied: [], rejected: [], queued: true };
      }
      return driver.send(ops);
    } };
  });
  const mine = await join(teamScope("member", ME)), asha = await join(teamScope("member", ASHA));
  await asha.draw([10, 20], [130, 100]);
  await pass(L.quietMs + 2 * WATCH_MS);
  const original = mine.ids();
  expect(original).toHaveLength(1);
  const history = () => document.querySelector('section[aria-label="Board history"]');
  const copied = "1 shape copied to the board.";
  try {
    await asha.click("Board history");
    await asha.pickHistoryShape(70, 60);
    intercept = true;
    const copy = asha.button("Copy 1 to board")!;
    await act(() => { copy.click(); copy.click(); });
    await vi.waitFor(() => expect(requests).toBe(1));
    expect(mine.ids()).toEqual(original);
    expect(document.body.textContent).not.toContain(copied);
    expect(history()).not.toBeNull();
    await act(() => { release(); });
    if (result === "queued") {
      await vi.waitFor(() => expect(document.body.textContent).toContain("Mini could not confirm the copy"));
      expect(document.body.textContent).not.toContain(copied);
      expect(history()).not.toBeNull();
      expect(mine.ids()).toEqual(original);
      await act(() => { copy.click(); });
    } else {
      await vi.waitFor(() => expect(document.body.textContent).toContain(copied));
      expect(history()).toBeNull();
      expect(mine.ids()).toHaveLength(2);
      intercept = false;
      await asha.click("Undo");
      await vi.waitFor(() => expect(mine.ids()).toEqual(original));
    }
    expect(requests).toBe(1);
  } finally { release(); }
});

it.each([false, true])("distinguishes offline Board History from an empty live timeline (cached: %s)", async cached => {
  await join(teamScope("member", ME));
  const asha = await join(teamScope("member", ASHA));
  if (cached) {
    await asha.draw([10, 20], [130, 100]);
    await pass(L.quietMs + 2 * WATCH_MS);
    expect(shapesAt(0)).toBe(1);
  }
  const before = net.room(HISTORY_ROOM).log.length;
  const history = () => document.querySelector('section[aria-label="Board history"]');
  const liveText = cached ? "Moment 1 of 1" : "No history yet";
  await asha.click("Board history");
  await vi.waitFor(() => expect(history()?.textContent).toContain(liveText));
  await act(() => net.room(HISTORY_ROOM).status("offline"));
  await vi.waitFor(() => expect(history()?.textContent).toContain("Reconnect to check this board’s history."));
  expect(history()?.textContent).not.toContain("No history yet");
  if (cached) expect(history()?.textContent).toContain(liveText);
  await act(() => net.room(HISTORY_ROOM).status("live"));
  await vi.waitFor(() => expect(history()?.textContent).toContain(liveText));
  expect(history()?.textContent).not.toContain("Reconnect to check");
  expect(net.room(HISTORY_ROOM).log).toHaveLength(before);
});

it.each(["closed", "replaced", "already copied"] as const)("does not write a second or stale history copy when the view is %s", async situation => {
  const mine = await join(teamScope("member", ME)), asha = await join(teamScope("member", ASHA));
  await asha.draw([10, 20], [130, 100]);
  await pass(L.quietMs + 2 * WATCH_MS);
  expect(shapesAt(0)).toBe(1);
  const before = asha.ids();
  await asha.click("Board history");
  await asha.pickHistoryShape(70, 60);
  const copy = asha.button("Copy 1 to board")!;
  const logBefore = net.log.length;

  if (situation === "replaced") {
    let pressed = false;
    // The SDK has notified Canvas, but its stale control can still receive input before repaint.
    const off = asha.onReplaced(() => { pressed = true; copy.click(); });
    try {
      net.replace();
      await vi.waitFor(() => expect(pressed).toBe(true));
    } finally { off(); }
  } else {
    await act(() => {
      (situation === "closed" ? asha.button("Close history") : copy)?.click();
      copy.click();
    });
  }
  await vi.waitFor(() => expect(document.querySelector('section[aria-label="Board history"]')).toBeNull());
  await tick(0);
  const allowed = situation === "already copied" ? 1 : 0;
  expect(net.log.length - logBefore, "one deliberate history copy at most, and no writes from a retired view").toBe(allowed);
  expect(asha.ids()).toHaveLength(before.length + allowed);
  expect(mine.ids()).toEqual(asha.ids());

  await asha.click("Board history");
  await asha.pickHistoryShape(70, 60);
  await asha.click("Copy 1 to board");
  await vi.waitFor(() => expect(mine.ids()).toHaveLength(before.length + allowed + 1));
  expect(net.log.length - logBefore).toBe(allowed + 1);
  expect(mine.ids()).toEqual(asha.ids());
});


it("requires picking the shapes again when the shared history replica replaces their moment", async () => {
  const mine = await join(teamScope("member", ME)), asha = await join(teamScope("member", ASHA));
  await asha.draw([10, 20], [130, 100]);
  await pass(L.quietMs + 2 * WATCH_MS);
  expect(shapesAt(0)).toBe(1);
  const original = mine.ids(), id = original[0]!;
  const [row] = stored();
  if (!row) throw new Error("Expected a history snapshot");
  const [moment, old] = row, value = old.value as Moment;
  const shape = value.set[id]!;
  await asha.click("Board history");
  await asha.pickHistoryShape(70, 60);
  expect(asha.button("Copy 1 to board")?.disabled).toBe(false);

  const history = net.room(HISTORY_ROOM);
  // The recovered history has the same moment and shape IDs but different picture data.
  const before = [net.log.length, history.log.length];
  let replaced = false;
  const off = asha.onHistoryReplaced(() => { replaced = true; });
  try {
    await act(() => {
      if (!("replace" in history) || typeof history.replace !== "function") throw new Error("Fixture cannot replace history");
      history.entries.set(moment, { ...old, value: { ...value, set: { ...value.set, [id]: { ...shape, w: 150 } } } });
      history.replace();
    });
    await vi.waitFor(() => expect(replaced).toBe(true));
    await tick();
  } finally { off(); }
  expect(timeline().docAt(moment)?.get(id)).toMatchObject({ w: 150 });
  // Interact after repaint, the way someone uses a still-visible Copy button.
  const carriedPick = asha.button("Copy 1 to board");
  if (carriedPick && !carriedPick.disabled) await asha.click("Copy 1 to board");
  expect(mine.ids(), "reviewing the old picture is not a choice to copy the recovered picture").toEqual(original);
  expect([net.log.length, history.log.length]).toEqual(before);
  expect(asha.button("Copy to board")?.disabled).toBe(true);

  await asha.pickHistoryShape(70, 60);
  await asha.click("Copy 1 to board");
  await vi.waitFor(() => expect(mine.ids()).toHaveLength(2));
  const added = mine.ids().find(shapeId => shapeId !== id);
  expect(net.entries.get(added!)?.value).toMatchObject({ w: 150 });
  expect([net.log.length, history.log.length]).toEqual([before[0]! + 1, before[1]]);
});
describe("restoring with two editors on the board", () => {
  it("does not overwrite a teammate edit made while the before-restore moment is being recorded", async () => {
    const mine = await join(teamScope("member", ME)), asha = await join(teamScope("member", ASHA));
    await asha.draw([10, 20], [130, 100]);
    await pass(L.quietMs + 2 * WATCH_MS);
    expect(shapesAt(0)).toBe(1);
    await asha.draw([300, 20], [420, 100]);
    expect(mine.ids()).toHaveLength(2);

    await asha.click("Board history");
    await asha.scrub(0);
    await asha.click("Restore this moment");

    const history = net.room(HISTORY_ROOM);
    history.pause();
    let reviewed: ShapeId[] = [];
    try {
      await asha.click("Restore");
      await vi.waitFor(() => expect(history.waiting).toBe(1));
      await mine.draw([300, 200], [420, 300]);
      reviewed = mine.ids();
      expect(reviewed).toHaveLength(3);
      await vi.waitFor(() => expect(asha.ids()).toEqual(reviewed));
    } finally { history.resume(); }
    await tick(120);
    expect(shapesAt(1)).toBe(2);
    expect(mine.ids()).toEqual(reviewed);
    expect(asha.ids()).toEqual(reviewed);
  });


  it("does not apply a restore reviewed against a replaced shared board generation", async () => {
    const mine = await join(teamScope("member", ME)), asha = await join(teamScope("member", ASHA));
    await asha.draw([10, 20], [130, 100]);
    await pass(L.quietMs + 2 * WATCH_MS);
    expect(shapesAt(0)).toBe(1);
    await asha.draw([300, 20], [420, 100]);
    const reviewed = asha.ids();
    expect(reviewed).toHaveLength(2);

    await asha.click("Board history");
    await asha.scrub(0);
    await asha.click("Restore this moment");
    const history = net.room(HISTORY_ROOM);
    history.pause();
    try {
      await asha.click("Restore");
      await vi.waitFor(() => expect(history.waiting).toBe(1));
      // A board can be recreated with the same entries, but it is a different
      // generation. The SDK delivers that exact distinction to the open view.
      net.replace();
      await vi.waitFor(() => expect(document.body.textContent).toContain("This canvas was replaced"));
      expect(asha.ids()).toEqual(reviewed);
      expect(mine.ids()).toEqual(reviewed);
    } finally { history.resume(); }
    await tick(120);
    expect(shapesAt(1)).toBe(2);
    expect(asha.ids()).toEqual(reviewed);
    expect(mine.ids()).toEqual(reviewed);
    expect(document.querySelector('section[aria-label="Board history"]')).toBeNull();

    await asha.click("Board history");
    await asha.scrub(0);
    await asha.click("Restore this moment");
    await asha.click("Restore");
    await vi.waitFor(() => expect(asha.ids()).toEqual(reviewed.slice(0, 1)));
    expect(mine.ids()).toEqual(asha.ids());
  });

  it.each(["board", "history", "board before repaint"] as const)("requires a fresh shared restore review when %s disconnects", async channel => {
    const mine = await join(teamScope("member", ME)), asha = await join(teamScope("member", ASHA));
    await asha.draw([10, 20], [130, 100]);
    await pass(L.quietMs + 2 * WATCH_MS);
    await asha.draw([300, 20], [420, 100]);
    await pass(L.gapMs + L.quietMs + WATCH_MS);
    expect([shapesAt(0), shapesAt(1)]).toEqual([1, 2]);
    const original = mine.ids();
    await asha.click("Board history");
    await asha.scrub(0);
    await asha.click("Restore this moment");
    const stale = asha.button("Restore");
    expect(stale).toBeTruthy();
    const connection = channel === "history" ? net.room(HISTORY_ROOM) : net;
    const writes = () => [net.log.length, net.room(HISTORY_ROOM).log.length];
    const baseline = writes();
    if (channel === "board before repaint") {
      await act(() => {
        connection.status("offline");
        connection.status("live");
        expect(stale?.isConnected).toBe(true);
        stale?.click();
      });
      await vi.waitFor(() => expect(asha.button("Restore")).toBeUndefined());
    } else {
      await act(() => connection.status("offline"));
      await vi.waitFor(() => expect(asha.button("Restore")).toBeUndefined());
      expect(asha.button("Restore this moment")?.disabled).toBe(true);
      expect(document.querySelector('section[aria-label="Board history"]')?.textContent).toContain("Reconnect to restore the shared board.");
      expect(document.querySelector('section[aria-label="Board history"]')?.textContent).toContain("Moment 1 of 2");
      await act(() => { stale?.click(); connection.status("live"); stale?.click(); });
    }
    await vi.waitFor(() => expect(asha.button("Restore this moment")?.disabled).toBe(false));
    expect(asha.button("Restore")).toBeUndefined();
    expect(mine.ids()).toEqual(original);
    expect(writes()).toEqual(baseline);
    await asha.click("Restore this moment");
    await asha.click("Restore");
    await vi.waitFor(() => expect(mine.ids()).toEqual(original.slice(0, 1)));
  });

  it("requires a fresh shared restore review when only the history replica is replaced", async () => {
    const mine = await join(teamScope("member", ME)), asha = await join(teamScope("member", ASHA));
    await asha.draw([10, 20], [130, 100]);
    await pass(L.quietMs + 2 * WATCH_MS);
    await asha.draw([300, 20], [420, 100]);
    await pass(L.gapMs + L.quietMs + WATCH_MS);
    expect([shapesAt(0), shapesAt(1)]).toEqual([1, 2]);
    const original = mine.ids();
    await asha.click("Board history");
    await asha.scrub(0);
    await asha.click("Restore this moment");
    const stale = asha.button("Restore");
    if (!stale) throw new Error("Missing old Restore review");
    const history = net.room(HISTORY_ROOM);
    const writes = () => [net.log.length, history.log.length];
    const baseline = writes();
    let replaced = false, clickWasAttached = false;
    const off = asha.onHistoryReplaced(() => {
      replaced = true;
      clickWasAttached = stale.isConnected;
      stale.click();
    });
    try {
      await act(() => {
        if (!("replace" in history) || typeof history.replace !== "function") throw new Error("Fixture cannot replace the history replica");
        history.replace();
      });
      await vi.waitFor(() => expect(replaced).toBe(true));
    } finally { off(); }
    await tick(120);
    expect(clickWasAttached).toBe(true);
    expect(mine.ids()).toEqual(original);
    expect(writes()).toEqual(baseline);
    expect(asha.button("Restore")).toBeUndefined();
    expect(document.querySelector('section[aria-label="Board history"]')?.textContent).toContain("Moment 1 of 2");
    await asha.click("Restore this moment");
    await asha.click("Restore");
    await vi.waitFor(() => expect(mine.ids()).toEqual(original.slice(0, 1)));
  });

  it("stops a shared restore at the backup boundary after history is replaced", async () => {
    const mine = await join(teamScope("member", ME)), asha = await join(teamScope("member", ASHA));
    await asha.draw([10, 20], [130, 100]);
    await pass(L.quietMs + 2 * WATCH_MS);
    expect(shapesAt(0)).toBe(1);
    await asha.draw([300, 20], [420, 100]);
    const original = mine.ids();
    await asha.click("Board history");
    await asha.scrub(0);
    await asha.click("Restore this moment");
    const history = net.room(HISTORY_ROOM);
    const before = net.log.length;
    let replaced = false;
    const off = asha.onHistoryReplaced(() => { replaced = true; });
    history.pause();
    try {
      await asha.click("Restore");
      await vi.waitFor(() => expect(history.waiting).toBe(1));
      await act(() => {
        if (!("replace" in history) || typeof history.replace !== "function") throw new Error("Fixture cannot replace the history replica");
        history.replace();
      });
      await vi.waitFor(() => expect(replaced).toBe(true));
    } finally { off(); history.resume(); }
    await tick(120);
    expect(mine.ids()).toEqual(original);
    expect(net.log).toHaveLength(before);
    expect(asha.button("Restore")).toBeUndefined();
    expect(shapesAt(1)).toBe(2);
  });

  it.each(["retired", "same snapshot"] as const)("checks the exact confirmed history target after holding its backup (%s)", async outcome => {
    const history = net.room(HISTORY_ROOM), open = history.driver;
    let saved = false;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(history, "driver").mockImplementation(ctx => {
      const driver = open(ctx);
      return { ...driver, send: async ops => {
        const response = await driver.send(ops);
        if (ctx.scope.self?.id === ASHA.id && ops.some(op =>
          op.op === "set" && (op.value as { note?: string }).note === "before-restore")) {
          saved = response.applied.length > 0;
          await held;
        }
        return response;
      } };
    });
    const mine = await join(teamScope("member", ME)), asha = await join(teamScope("member", ASHA));
    const peer = await fakeCollab(teamScope("member", ME), net).collab.room<Moment, never>(HISTORY_ROOM);
    try {
      await asha.draw([10, 20], [130, 100]);
      await pass(L.quietMs + 2 * WATCH_MS);
      const id = timeline().moments[0]!.id;
      expect(shapesAt(0)).toBe(1);
      await asha.draw([300, 20], [420, 100]);
      const original = mine.ids(), writes = net.log.length;
      expect(original).toHaveLength(2);

      await asha.click("Board history");
      await asha.scrub(0);
      await asha.click("Restore this moment");
      await asha.click("Restore");
      await vi.waitFor(() => expect(saved).toBe(true));
      const target = peer.get(id)!;
      const next = outcome === "retired" ? { ...target.value, hidden: Date.now() } : { ...target.value, by: ["Teammate"] };
      await act(async () => { await peer.update(id, next, { ifSeq: target.seq }); });
      expect((peer.get(id)?.seq ?? 0)).toBeGreaterThan(target.seq);
      expect(timeline().moments.some(moment => moment.id === id)).toBe(outcome === "same snapshot");
      const backup = timeline().moments.find(moment => moment.note === "before-restore");
      expect(backup && timeline().docAt(backup.id)?.size).toBe(2);
      if (outcome === "retired") await vi.waitFor(() => expect(document.body.textContent).toContain("selected moment is no longer"));
      await act(() => release());
      if (outcome === "retired") {
        await tick(120);
        expect(mine.ids(), "a retired history target must not overwrite the board").toEqual(original);
        expect(net.log).toHaveLength(writes);
        expect(document.body.textContent).toContain("Nothing was restored: the reviewed moment changed or is no longer available.");
        expect(document.body.textContent).not.toContain("Board restored. Undo takes it back.");
      } else {
        await vi.waitFor(() => expect(mine.ids()).toHaveLength(1));
        expect(document.body.textContent).toContain("Board restored. Undo takes it back.");
      }
    } finally { release(); peer.close(); }
  });

  it("does not restore the shared board when its recovery snapshot was only queued", async () => {
    const history = net.room(HISTORY_ROOM);
    const open = history.driver;
    let queued = 0;
    vi.spyOn(history, "driver").mockImplementation(ctx => {
      const driver = open(ctx);
      return { ...driver, send: async ops => {
        if (ctx.scope.self?.id === ASHA.id && ops.some(op =>
          op.op === "set" && (op.value as { note?: string }).note === "before-restore")) {
          queued++;
          return { head: history.log.at(-1)?.seq ?? 0, applied: [], rejected: [], queued: true };
        }
        return driver.send(ops);
      } };
    });
    const mine = await join(teamScope("member", ME)), asha = await join(teamScope("member", ASHA));
    await asha.draw([10, 20], [130, 100]);
    await pass(L.quietMs + 2 * WATCH_MS);
    expect(shapesAt(0)).toBe(1);
    await asha.draw([300, 20], [420, 100]);
    const original = asha.ids();
    expect(original).toHaveLength(2);

    await asha.click("Board history");
    await asha.scrub(0);
    await asha.click("Restore this moment");
    await asha.click("Restore");
    await vi.waitFor(() => expect(queued).toBe(1));
    await tick(120);
    expect(timeline().moments).toHaveLength(1);
    expect(asha.ids()).toEqual(original);
    expect(mine.ids()).toEqual(original);
    expect(document.body.textContent).toContain("Nothing was restored: Mini could not confirm a backup");
  });

  it.each(["queued", "confirmed"] as const)("waits for a shared Canvas restore receipt, then handles %s", async result => {
    const open = net.driver;
    let release!: () => void, requests = 0;
    const reply = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(net, "driver").mockImplementation(ctx => {
      const driver = open(ctx);
      return { ...driver, send: async ops => {
        if (ctx.room === "canvas" && ctx.scope.self?.id === ASHA.id && ops.some(op => op.op === "del")) {
          requests++;
          await reply;
          if (result === "queued") return { head: net.log.at(-1)?.seq ?? 0, applied: [], rejected: [], queued: true };
        }
        return driver.send(ops);
      } };
    });
    const mine = await join(teamScope("member", ME)), asha = await join(teamScope("member", ASHA));
    await asha.draw([10, 20], [130, 100]);
    await pass(L.quietMs + 2 * WATCH_MS);
    expect(shapesAt(0)).toBe(1);
    await asha.draw([300, 20], [420, 100]);
    const original = mine.ids(), sent = net.log.length;
    expect(original).toHaveLength(2);
    const history = () => document.querySelector('section[aria-label="Board history"]');
    const restored = "Board restored. Undo takes it back.";
    try {
      await asha.click("Board history");
      await asha.scrub(0);
      await asha.click("Restore this moment");
      await asha.click("Restore");
      await vi.waitFor(() => expect(requests).toBe(1));
      expect(shapesAt(1), "the backup was already confirmed").toBe(2);
      expect(mine.ids()).toEqual(original);
      expect(document.body.textContent).not.toContain(restored);
      expect(history(), "the exact restore is still awaiting a board receipt").not.toBeNull();

      await act(() => { release(); });
      if (result === "queued") {
        await vi.waitFor(() => expect(document.body.textContent).toContain("Mini could not confirm the whole restore"));
        expect(document.body.textContent).not.toContain(restored);
        expect(history()).not.toBeNull();
        expect(mine.ids()).toEqual(original);
        expect(net.log).toHaveLength(sent);
      } else {
        await vi.waitFor(() => expect(document.body.textContent).toContain(restored));
        expect(history()).toBeNull();
        expect(mine.ids()).toEqual(original.slice(0, 1));
        await asha.click("Undo");
        await vi.waitFor(() => expect(mine.ids()).toEqual(original));
      }
      expect(requests).toBe(1);
    } finally { release(); }
  });

  it.each(["confirmed", "queued", "another board"] as const)("does not offer a competing History write after reopening during a dispatched restore (%s)", async outcome => {
    const open = net.driver;
    let release!: () => void, requests = 0;
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(net, "driver").mockImplementation(ctx => {
      const driver = open(ctx);
      return { ...driver, send: async ops => {
        if (ctx.room === "canvas" && ctx.scope.self?.id === ASHA.id && ops.some(op => op.op === "del")) {
          requests++;
          await gate;
          if (outcome === "queued") return { head: net.log.at(-1)?.seq ?? 0, applied: [], rejected: [], queued: true };
        }
        return driver.send(ops);
      } };
    });
    const mine = await join(teamScope("member", ME)), asha = await join(teamScope("member", ASHA));
    await asha.draw([10, 20], [130, 100]);
    await pass(L.quietMs + 2 * WATCH_MS);
    expect(shapesAt(0)).toBe(1);
    await asha.draw([300, 20], [420, 100]);
    const original = mine.ids();
    const history = () => document.querySelector('section[aria-label="Board history"]');
    const restore = () => asha.button("Restore this moment");
    let nextBoard, nextPast;
    try {
      await asha.click("Board history");
      await asha.scrub(0);
      await asha.click("Restore this moment");
      await asha.click("Restore");
      await vi.waitFor(() => expect(requests).toBe(1));
      await asha.click("Close history");
      expect(history()).toBeNull();
      if (outcome === "another board") {
        const firstScope = teamScope("member", ASHA);
        if (firstScope.kind !== "workspace") throw new Error("expected a workspace");
        const ids = { account: firstScope.account, orgId: firstScope.orgId, workspaceId: "ws_history_unblocked" };
        const next = { ...firstScope, ...ids, key: collabScopeKey("workspace", ids) };
        const nextNet = relay(), peer = fakeCollab({ ...next, self: ME }, nextNet);
        const box: BoxShape = { kind: "rect", parent: { id: "root", pos: "a" }, x: 10, y: 20, w: 120, h: 80, rot: 0, fill: "accent", stroke: "accent" };
        const id = "next:1" as ShapeId;
        nextBoard = await peer.collab.room<BoxShape, never>("canvas");
        nextPast = await peer.collab.room<Moment, never>(HISTORY_ROOM);
        await nextBoard.update(id, { ...box, w: 200 });
        expect(await recordNow(nextPast, new Map([[id, box]]), { by: [ME.name], client: "seed", limits: L })).toBe("recorded");
        await asha.switchTo(next, nextNet);
      }
      await asha.click("Board history");
      await asha.scrub(outcome === "another board" ? 0 : 1);
      const reopened = history();
      expect(reopened).not.toBeNull();
      const same = outcome !== "another board";
      expect(restore()?.disabled, "only another view of the exact same board must keep the previous restore gate").toBe(same);
      await asha.pickHistoryShape(70, 60, same);
      expect(reopened?.textContent?.includes("Waiting for the board to confirm the restore")).toBe(same);
      expect(asha.button("Close history")?.disabled).toBe(false);
      expect(mine.ids()).toEqual(original);
      await act(() => release());
      if (outcome === "queued") {
        await vi.waitFor(() => expect(reopened?.textContent).toContain("Mini could not confirm the whole restore"));
        expect(restore()?.disabled).toBe(true);
        expect(asha.button("Copy 1 to board")?.disabled).toBe(true);
      } else {
        await vi.waitFor(() => expect(mine.ids()).toEqual(original.slice(0, 1)));
        await vi.waitFor(() => expect(restore()?.disabled).toBe(false));
        expect(asha.button("Copy 1 to board")?.disabled).toBe(false);
      }
      expect(history()).toBe(reopened);
      expect(document.body.textContent).not.toContain("Board restored. Undo takes it back.");
      expect(requests).toBe(1);
    } finally { release(); nextBoard?.close(); nextPast?.close(); }
  });

  it("reaches the other person as one change, and the restorer's undo takes it back for both", async () => {
    const mine = await join(teamScope("member", ME)), asha = await join(teamScope("member", ASHA));
    await asha.draw([10, 20], [130, 100]);
    await pass(L.quietMs + 2 * WATCH_MS);
    await asha.draw([300, 20], [420, 100]);
    await asha.draw([300, 200], [420, 300]);
    await pass(L.gapMs + L.quietMs);
    expect([shapesAt(0), shapesAt(1)]).toEqual([1, 3]);
    const all = mine.ids();
    expect(all).toHaveLength(3);

    const heard = mine.heard();
    await asha.click("Board history");
    await asha.scrub(0);
    await asha.click("Restore this moment");
    await asha.click("Restore");
    await tick(120);
    expect(asha.ids()).toHaveLength(1);
    expect(mine.ids()).toEqual(asha.ids());
    // Both shapes went in one change, not one after the other.
    expect(heard).toEqual([2]);
    // The board was already in the newest moment, so no "before restore" moment was needed.
    expect(timeline().moments).toHaveLength(2);

    await asha.click("Undo");
    await tick(60);
    expect(asha.ids()).toEqual(all);
    expect(mine.ids()).toEqual(all);
    expect(heard).toEqual([2, 2]);
  });
});

it.each(["pending", "ready"] as const)("retires a %s Next Version draft when Canvas replaces the same board handle", async status => {
  mocks.settings = { labsReviewRound: true };
  const finish: ((value: unknown) => void)[] = [];
  const call = vi.fn(async (action: string) => {
    expect(action).toBe("agent.ask.v1");
    return new Promise(resolve => { finish.push(resolve); });
  });
  mocks.call = call;
  const answer = (summary: string) => ({ text: JSON.stringify({
    summary, shapes: [{ kind: "text", x: 20, y: 20, w: 100, h: 20, text: "Hello" }],
    answers: [{ comment: "c1", done: true, note: "Added the greeting" }],
  }) });
  const peer = fakeCollab(teamScope("member", ME), net).collab;
  const board = await peer.room("canvas"), comments = await peer.room(FEEDBACK_ROOM);
  const frame = "seed:1" as ShapeId;
  const opening = () => [net.log.length, net.room(VERSIONS_ROOM).log.length, net.room(FEEDBACK_ROOM).log.length];
  try {
    await board.update(frame, { kind: "frame", parent: { id: "root", pos: "V" }, x: 10, y: 20, w: 300, h: 250,
      rot: 0, fill: "neutral", stroke: "none", text: "Sign up" }, { ifSeq: 0 });
    await comments.update("t:aaaaaaaaaaaa", newThread(frame, ME, "Add a greeting", Date.now()), { ifSeq: 0 });
    const a = await join(teamScope("member", ASHA));
    const before = opening();
    await a.selectAll();
    await a.click("Inspect");
    await vi.waitFor(() => expect(a.button("Draft next version")?.disabled).toBe(false));
    const oldStart = a.button("Draft next version")!;
    await a.click("Draft next version");
    expect(call).toHaveBeenCalledTimes(1);
    if (status === "ready") {
      await act(() => finish[0]?.(answer("Old board's draft")));
      await vi.waitFor(() => expect(a.button("Place beside Sign up")).toBeTruthy());
    }
    const oldPlace = a.button("Place beside Sign up");
    let replaced = false;
    const off = a.onReplaced(() => {
      replaced = true;
      // The SDK has told Canvas the old board is gone, before the panel has repainted.
      if (status === "ready") oldPlace?.click(); else oldStart.click();
    });
    try {
      net.replace();
      await vi.waitFor(() => expect(replaced).toBe(true));
    } finally { off(); }
    await tick(0);
    expect(opening(), "a ready draft from the retired board must not place or write receipts").toEqual(before);
    expect(call).toHaveBeenCalledTimes(1);
    expect(a.ids()).toEqual([frame]);

    await a.selectAll();
    if (status === "pending") await act(() => finish[0]?.(answer("Old board's draft")));
    await tick(0);
    expect(document.body.textContent, "a retired answer must not land on the replacement board").not.toContain("Old board's draft");
    expect(a.button("Place beside Sign up")).toBeUndefined();
    await a.click("Draft next version");
    expect(call).toHaveBeenCalledTimes(2);
    await act(() => finish[1]?.(answer("Fresh review on the replacement")));
    await vi.waitFor(() => expect(document.body.textContent).toContain("Fresh review on the replacement"));
    expect(a.button("Place beside Sign up")?.disabled).toBe(false);
    expect(opening()).toEqual(before);
  } finally {
    for (const resolve of finish) resolve(answer("Fixture cleanup"));
    comments.close(); board.close();
  }
});

it("can discard a private unplaced draft for a removed frame without writing to the board", async () => {
  mocks.settings = { labsReviewRound: true };
  const answer = { text: JSON.stringify({
    summary: "Local review draft",
    shapes: [{ kind: "text", x: 20, y: 20, w: 100, h: 20, text: "Hello" }],
  }) };
  const call = vi.fn(async (action: string) => {
    expect(action).toBe("agent.ask.v1");
    return answer;
  });
  mocks.call = call;
  const peer = fakeCollab(teamScope("member", ME), net).collab;
  const board = await peer.room("canvas"), comments = await peer.room(FEEDBACK_ROOM);
  const gone = "seed:1" as ShapeId, kept = "seed:2" as ShapeId;
  const observed = () => [net.log.length, net.room(VERSIONS_ROOM).log.length, net.room(FEEDBACK_ROOM).log.length];
  const discard = "Discard local draft for removed frame";
  try {
    for (const [id, x, text, pos] of [[gone, 10, "Sign up", "V"], [kept, 410, "Settings", "a"]] as const) {
      await board.update(id, { kind: "frame", parent: { id: "root", pos }, x, y: 20, w: 280, h: 250,
        rot: 0, fill: "neutral", stroke: "none", text }, { ifSeq: 0 });
    }
    await comments.update("t:aaaaaaaaaaaa", newThread(gone, ME, "Review first frame", Date.now()), { ifSeq: 0 });
    await comments.update("t:bbbbbbbbbbbb", newThread(kept, ME, "Review surviving frame", Date.now()), { ifSeq: 0 });
    const a = await join(teamScope("member", ASHA));
    await a.selectAt(75, 100);
    await a.click("Inspect");
    await vi.waitFor(() => expect(a.button("Draft next version")?.disabled).toBe(false));
    await a.click("Draft next version");
    await vi.waitFor(() => expect(a.button("Place beside Sign up")).toBeTruthy());
    await a.selectAt(500, 100);
    expect(a.button("Draft next version")?.disabled).toBe(true);
    expect(a.button(discard)).toBeUndefined();

    await act(async () => { await board.remove(gone); });
    await vi.waitFor(() => expect(a.ids()).toEqual([kept]));
    const beforeDiscard = observed();
    expect(a.button("Draft next version")?.disabled).toBe(true);
    const oldDiscard = a.button(discard);
    expect(oldDiscard?.disabled).toBe(false);
    await a.click(discard);
    expect(observed()).toEqual(beforeDiscard);
    expect(call).toHaveBeenCalledTimes(1);
    expect(a.button("Draft next version")?.disabled).toBe(false);

    await a.click("Draft next version");
    await vi.waitFor(() => expect(a.button("Place beside Settings")).toBeTruthy());
    await act(() => oldDiscard?.click());
    expect(a.button("Place beside Settings")?.disabled).toBe(false);
    expect(call).toHaveBeenCalledTimes(2);
    expect(observed()).toEqual(beforeDiscard);
  } finally { comments.close(); board.close(); }
});

it.each(["quiet", "selection", "viewport"] as const)("keeps placement receipts exact and preserves a newer view (%s)", async change => {
  mocks.settings = { labsReviewRound: true };
  const call = vi.fn(async (action: string) => {
    if (action !== "agent.ask.v1") throw new Error("Unexpected fixture action: " + action);
    return { text: JSON.stringify({ summary: "Made two revisions", shapes: [{ kind: "text", x: 20, y: 20, w: 100, h: 20, text: "Hello" }],
      answers: [{ comment: "c1", done: true, note: "Added Hello" }, { comment: "c2", done: true, note: "Made spacing clearer" }] }) };
  });
  mocks.call = call;
  const peer = fakeCollab(teamScope("member", ME), net).collab;
  const board = await peer.room<BoxShape, never>("canvas"), comments = await peer.room<Note, never>(FEEDBACK_ROOM);
  const frame = "seed:1" as ShapeId, other = "seed:2" as ShapeId, closed = "t:aaaaaaaaaaaa", open = "t:bbbbbbbbbbbb";
  const versions = net.room(VERSIONS_ROOM);
  try {
    await board.update(frame, { kind: "frame", parent: { id: "root", pos: "V" }, x: 10, y: 20, w: 300, h: 250,
      rot: 0, fill: "neutral", stroke: "none", text: "Sign up" }, { ifSeq: 0 });
    await board.update(other, { kind: "frame", parent: { id: "root", pos: "a" }, x: 10, y: 420, w: 300, h: 165,
      rot: 0, fill: "neutral", stroke: "none", text: "Another review" }, { ifSeq: 0 });
    await comments.update(closed, newThread(frame, ME, "Add a greeting", Date.now()), { ifSeq: 0 });
    await comments.update(open, newThread(frame, ME, "Review the spacing", Date.now() + 1), { ifSeq: 0 });
    const asha = await join(teamScope("member", ASHA)), mine = await join(teamScope("member", ME));
    await asha.selectLayer(frame);
    await asha.click("Inspect");
    await vi.waitFor(() => expect(asha.button("Draft next version")?.disabled).toBe(false));
    await asha.click("Draft next version");
    await vi.waitFor(() => expect(asha.button("Place beside Sign up")?.disabled).toBe(false));

    versions.pause();
    await asha.click("Place beside Sign up");
    await vi.waitFor(() => expect(versions.waiting).toBe(1));
    const placed = mine.ids();
    expect(placed).toHaveLength(4);
    const target = placed.find(id => id !== frame && id !== other && board.get(id)?.value.kind === "frame");
    expect(target).toBeTruthy();
    const ashaSelection = () => board.presence().find(p => p.id === ASHA.id)?.selection;
    const beforeTransform = asha.pinTransform(frame);
    expect(beforeTransform).toBeTruthy();
    if (change === "selection") await asha.selectLayer(other);
    if (change === "viewport") {
      await asha.click("Zoom out");
      await vi.waitFor(() => expect(asha.pinTransform(frame)).not.toBe(beforeTransform));
    }
    const latestTransform = asha.pinTransform(frame);
    const selected = change === "selection" ? other : frame;
    await vi.waitFor(() => expect(ashaSelection()).toEqual([selected]));
    const original = comments.get(closed);
    if (!original || original.value.kind !== "thread") throw new Error("Missing reviewed thread");
    const resolved = { ...original.value, ...resolution(ME, Date.now()) };
    await act(async () => { await comments.update(closed, resolved, { ifSeq: original.seq }); });
    const confirmed = comments.get(closed);
    expect(confirmed?.value).toEqual(resolved);
    expect(comments.entries()).toHaveLength(2);
    await act(() => versions.resume());
    await vi.waitFor(() => expect(comments.entries().some(row => row.value.kind === "reply" && row.value.thread === open)).toBe(true));
    const replies = comments.entries().filter(row => row.value.kind === "reply");
    expect(replies.map(row => row.value), "a closed original must not receive a new automated completion reply").toMatchObject([
      { kind: "reply", thread: open, text: "Done in “Sign up · v2”: Made spacing clearer" },
    ]);
    expect(replies).toHaveLength(1);
    expect(replies[0]?.seq).toBeGreaterThan(0);
    expect(comments.get(closed)).toEqual(confirmed);
    expect(mine.ids()).toEqual(placed);
    expect(versions.log).toHaveLength(1);
    expect(call).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("The version is on this board.");
    expect(document.body.textContent).toContain("Skipped 1 comment receipt because the original thread was already resolved.");
    if (change === "quiet") await vi.waitFor(() => expect(ashaSelection()).toEqual([target]));
    else {
      await tick();
      expect(ashaSelection()).toEqual([selected]);
      expect(asha.pinTransform(frame)).toBe(latestTransform);
    }
  } finally { versions.resume(); comments.close(); board.close(); }
});

it.each(["complete", "partial", "record refused", "source removed", "target removed", "target removed with final reply held", "target removed then offline with final reply held"] as const)("shares an exact review binding only after confirmed Canvas placement and version history (%s)", async (outcome) => {
  const afterDispatch = outcome === "target removed with final reply held" || outcome === "target removed then offline with final reply held";
  mocks.settings = { labsReviewRound: true };
  mocks.call = async action => {
    if (action !== "agent.ask.v1") throw new Error(`Unexpected fixture action: ${action}`);
    return { text: JSON.stringify({ summary: "Added the greeting", shapes: [{ kind: "text", x: 20, y: 20, w: 100, h: 20, text: "Hello" }],
      answers: [{ comment: "c1", done: true, note: "Added Hello" }] }) };
  };
  const peer = fakeCollab(teamScope("member", ME), net).collab;
  const board = await peer.room("canvas"), comments = await peer.room(FEEDBACK_ROOM);
  const frame = "seed:1" as ShapeId;
  try {
    await board.update(frame, { kind: "frame", parent: { id: "root", pos: "V" }, x: 10, y: 20, w: 300, h: 250,
      rot: 0, fill: "neutral", stroke: "none", text: "Sign up" }, { ifSeq: 0 });
    await comments.update("t:aaaaaaaaaaaa", newThread(frame, ME, "Add a greeting", Date.now()), { ifSeq: 0 });
    const mine = await join(teamScope("member", ME)), asha = await join(teamScope("member", ASHA));
    await asha.selectAll();
    await asha.click("Inspect");
    await vi.waitFor(() => expect(document.body.textContent).toContain("Draft next version"));
    await asha.click("Draft next version");
    await vi.waitFor(() => expect(document.body.textContent).toContain("Place beside Sign up"));

    const versions = net.room(VERSIONS_ROOM);
    const feedback = net.room(FEEDBACK_ROOM);
    if (afterDispatch) feedback.pause();
    if (outcome === "record refused") versions.refuseAfter(0);
    else if (outcome !== "partial") versions.pause();
    net.pause();
    try {
      await asha.click("Place beside Sign up");
      await vi.waitFor(() => expect(net.waiting).toBe(1));
      expect.soft(versions.entries.size).toBe(0);
      expect.soft(feedback.entries.size).toBe(1);
      expect(mine.ids()).toEqual([frame]);
      if (outcome === "partial") net.refuseAfter(1);
    } finally { net.resume(); }

    await vi.waitFor(() => expect(mine.ids()).toHaveLength(outcome === "partial" ? 2 : 3));
    if (outcome === "partial") {
      await vi.waitFor(() => expect(document.body.textContent).toContain("comment receipts were not shared"));
      expect(versions.entries.size).toBe(0);
      expect(feedback.entries.size).toBe(1);
      return;
    }
    let logAfterPeerDeletion: number | undefined;
    if (outcome === "complete" || outcome === "source removed" || outcome === "target removed" || afterDispatch) {
      try {
        await vi.waitFor(() => expect(versions.waiting).toBe(1));
        expect(versions.entries.size).toBe(0);
        expect(feedback.entries.size).toBe(1);
        if (outcome === "source removed") {
          await act(async () => { await board.remove(frame); });
          await vi.waitFor(() => expect(mine.ids()).not.toContain(frame));
        } else if (outcome === "target removed") {
          const additions = mine.ids().filter(id => id !== frame);
          const target = additions.find(id => (net.entries.get(id)?.value as { kind?: string })?.kind === "frame");
          expect(target).toBeDefined();
          const children = additions.filter(id => id !== target);
          await act(async () => { await board.batch([...children, target!].map(id => ({ op: "del", id }))); });
          await vi.waitFor(() => expect(asha.ids()).toEqual([frame]));
          logAfterPeerDeletion = net.log.length;
        }
      } finally { versions.resume(); }
    }
    if (afterDispatch) {
      await vi.waitFor(() => expect(feedback.waiting).toBe(1));
      expect(feedback.log).toHaveLength(1);
      expect(versions.log).toHaveLength(1);
      const additions = mine.ids().filter(id => id !== frame);
      const target = additions.find(id => (net.entries.get(id)?.value as { kind?: string })?.kind === "frame");
      if (!target) throw new Error("Missing confirmed destination");
      const record = [...versions.entries.entries()][0];
      expect(record?.[1]?.value).toMatchObject({ frame: target, of: frame });
      expect(record?.[1]?.seq).toBeGreaterThan(0);
      await act(async () => { await board.batch(additions.map(id => ({ op: "del", id }))); });
      await vi.waitFor(() => expect(asha.ids()).toEqual([frame]));
      expect(mine.ids()).toEqual([frame]);
      if (outcome === "target removed then offline with final reply held") await act(() => net.status("offline"));
      const writesAfterPeerDeletion = net.log.length;
      await act(() => feedback.resume());

      await vi.waitFor(() => expect(feedback.log).toHaveLength(2));
      await vi.waitFor(() => expect(asha.button("Place beside Sign up")).toBeUndefined());
      const completed = comments.entries().find(row => (row.value as { kind: string })?.kind === "reply");
      expect(completed?.seq).toBeGreaterThan(0);
      expect(completed?.value).toHaveProperty("reviewRevision", { version: record?.[0], source: frame, target });
      expect(versions.log).toHaveLength(1);
      expect(versions.entries.get(record![0])).toEqual(record![1]);
      expect(net.log.length).toBe(writesAfterPeerDeletion);
      expect(asha.ids()).toEqual([frame]);
      if (outcome === "target removed with final reply held") {
        await vi.waitFor(() => expect(document.body.textContent, "the live board must report losing the destination after the final reply began")
          .toContain("The new version frame is no longer available."));
        expect(document.body.textContent).not.toContain("Skipped 1 comment receipt");
        expect(board.presence().find(p => p.id === ASHA.id)?.selection).toEqual([frame]);
      } else {
        expect(document.body.textContent).not.toContain("The new version frame is no longer available.");
      }
      return;
    }
    if (outcome === "target removed") {
      await vi.waitFor(() => expect(versions.log).toHaveLength(1));
      await tick(120);
      expect(feedback.log, "a deleted new frame cannot support a positive automatic receipt").toHaveLength(1);
      expect(comments.entries().map(row => row.value)).toMatchObject([{ kind: "thread", frame }]);
      expect(asha.ids()).toEqual([frame]);
      expect(mine.ids()).toEqual([frame]);
      await vi.waitFor(() => expect(document.body.textContent).toContain("The new version frame is no longer available."));
      expect(document.body.textContent).toContain("Skipped 1 comment receipt because the new version frame could not be confirmed.");
      expect(document.body.textContent).not.toContain("The version is on this board.");
      expect(logAfterPeerDeletion).toBeDefined();
      expect(net.log.length, "no replacement or other writes after the explicit teammate deletion").toBe(logAfterPeerDeletion);
      return;
    }
    await vi.waitFor(() => expect(feedback.entries.size).toBe(2));
    const reply = comments.entries().find(row => row.value && (row.value as { kind: string }).kind === "reply");
    expect(reply?.seq).toBeGreaterThan(0);
    expect(reply?.value).toMatchObject({ thread: "t:aaaaaaaaaaaa", text: "Done in “Sign up · v2”: Added Hello" });
    if (outcome === "complete") {
      const record = [...versions.entries.entries()][0];
      const target = (record?.[1]?.value as { frame: ShapeId }).frame;
      expect(record?.[1]?.seq).toBeGreaterThan(0);
      expect(mine.ids()).toContain(target);
      expect(reply?.value).toHaveProperty("reviewRevision", { version: record?.[0], source: frame, target });
    } else {
      expect(reply?.value).not.toHaveProperty("reviewRevision");
    }
    expect(versions.log).toHaveLength(outcome === "record refused" ? 0 : 1);
    expect(feedback.log).toHaveLength(2);
  } finally { net.room(FEEDBACK_ROOM).resume(); comments.close(); board.close(); }
});

it("rejoins after a teammate restores and recovers an exact shape from the new before-restore moment", async () => {
  const recipient = await join(teamScope("member", ME)), author = await join(teamScope("member", ASHA));
  await author.draw([10, 20], [130, 100]);
  await pass(L.quietMs + 2 * WATCH_MS);
  expect(timeline().moments).toHaveLength(1);
  const originalIds = author.ids();
  await recipient.draw([300, 200], [420, 300]);
  const lateId = author.ids().find(id => !originalIds.includes(id));
  expect(lateId).toBeDefined();
  const late = net.entries.get(lateId!)?.value;
  expect(late).toMatchObject({ x: 300, y: 200, w: 120, h: 100 });
  expect(timeline().moments).toHaveLength(1);
  await act(() => recipient.close());

  await author.click("Board history");
  await author.click("Restore this moment");
  await author.click("Restore");
  await vi.waitFor(() => expect(author.ids()).toEqual(originalIds));
  const history = timeline();
  const backup = history.moments.find(moment => moment.note === "before-restore");
  expect(backup).toBeDefined();
  expect(history.docAt(backup!.id)?.get(lateId!)).toEqual(late);

  const writes = [net.log.length, net.room(HISTORY_ROOM).log.length];
  const seen = author.heard();
  const returned = await join(teamScope("member", ME));
  expect(returned.ids()).toEqual(originalIds);
  await returned.click("Board history");
  await returned.scrub(history.moments.indexOf(backup!));
  await returned.pickHistoryShape(350, 250);
  expect([net.log.length, net.room(HISTORY_ROOM).log.length]).toEqual(writes);
  expect(seen).toEqual([]);

  await returned.click("Copy 1 to board");
  await vi.waitFor(() => expect(author.ids()).toHaveLength(2));
  const copiedId = author.ids().find(id => !originalIds.includes(id));
  expect(copiedId).toBeDefined();
  expect(copiedId).not.toBe(lateId);
  expect(net.entries.get(copiedId!)?.value).toMatchObject({ x: 300, y: 200, w: 120, h: 100 });
  expect(returned.ids()).toEqual(author.ids());
  expect(seen).toEqual([1]);
  expect([net.log.length, net.room(HISTORY_ROOM).log.length]).toEqual([writes[0] + 1, writes[1]]);
});
