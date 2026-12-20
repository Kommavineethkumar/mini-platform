// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabEntry, type CollabScope } from "@mini/types";
import type { MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import type { Shape, ShapeId } from "../src/model";
import { FIXED_PALETTE, recorder, rect } from "./fixtures/boards";

const fixture = vi.hoisted(() => ({ scope: undefined as CollabScope | undefined, collab: undefined as MiniCollab | undefined, title: vi.fn() }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return { ...real, mini: {
    get collab() { return fixture.collab; },
    get context() { return { workspace: fixture.scope?.workspaceId }; },
    settings: { labsTallies: true },
    view: { params: {} },
    on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
    ui: { setTitle: fixture.title, toast: vi.fn() },
    activeInterval: () => () => {},
  } };
});
vi.mock("@mini/kit", async (actual) => ({
  ...await actual<typeof import("@mini/kit")>(), reducedMotion: () => false, frameHidden: () => false,
}));
vi.mock("../src/palette", async () => {
  const { FIXED_PALETTE } = await import("./fixtures/boards");
  return { readPalette: () => FIXED_PALETTE };
});

const newScope = (key: string, title: string): CollabScope => {
  const scope = personalCollabScope(key, { workspace: title });
  return { ...scope, capabilities: { ...scope.capabilities, canWrite: false, canArrange: false } };
};

it("draws the ready successor board's first frame tally at rest", async () => {
  const forbidden = vi.fn(() => { throw new Error("A read-only tally fixture must never write a board"); });
  const snapshot = (scope: CollabScope, title: string, tag: string, count: number) => {
    const id: ShapeId = `${tag}:1`;
    const shapes = [rect({ kind: "frame", text: title, x: 20, y: 20, w: 430, h: 250 })];
    for (let i = 0; i < count; i++) {
      shapes.push(rect({ parent: { id, pos: String.fromCharCode(65 + i) }, x: 10 + 70 * i, y: 70, w: 50, h: 50 }));
    }
    const entries: CollabEntry<Shape>[] = shapes.map((value, i) => ({ id: `${tag}:${i + 1}`, value, seq: i + 1, by: "fixture", at: 1 }));
    const changes = new Set<(event: { entries: CollabEntry<Shape>[]; removed: string[]; origin: "remote" }) => void>();
    const room = {
      name: "canvas", scope, status: "live", readOnly: true, capabilities: scope.capabilities, me: scope.self,
      entries: () => entries.slice(), arrangement: () => ({ coords: { relativeAfter: 0 } }), presence: () => [],
      subscribe: (type: string, cb: (event: { entries: CollabEntry<Shape>[]; removed: string[]; origin: "remote" }) => void) => {
        if (type === "change") changes.add(cb);
        return () => { changes.delete(cb); };
      },
      close: () => {}, setPresence: () => {}, batch: forbidden, writeNow: forbidden,
    } as unknown as CanvasRoom;
    return { room, receiveAnotherItem() {
      // Supply a newly received authoritative entry; this is not a command by the viewer.
      const seq = entries.length + 1;
      const entry = { id: `${tag}:${seq}`, value: rect({ parent: { id, pos: "Z" }, x: 374, y: 70, w: 42, h: 42 }), seq, by: "fixture-remote", at: 2 };
      entries.push(entry);
      for (const cb of [...changes]) cb({ entries: [entry], removed: [], origin: "remote" });
    } };
  };
  const a = newScope("local:tally_a", "Tally room A");
  const b = newScope("local:tally_b", "Tally room B");
  const boardA = snapshot(a, "Inbox A", "a", 2);
  const boardB = snapshot(b, "Inbox B", "b", 5);
  const subs = new Set<(scope: CollabScope) => void>();
  fixture.scope = a;
  fixture.collab = {
    scope: () => fixture.scope ?? a,
    onScope(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    room: (async (name: string) => {
      if (name !== "canvas") throw new Error("Only the scoped fake Canvas snapshot is available");
      return fixture.scope === a ? boardA.room : boardB.room;
    }) as MiniCollab["room"],
    setMode: vi.fn(),
  };

  const frames: ReturnType<typeof recorder>["calls"][] = [];
  let time = 0, sequence = 0;
  const rafs = new Map<number, FrameRequestCallback>();
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { const id = ++sequence; rafs.set(id, cb); return id; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { rafs.delete(id); });
  const clock = vi.spyOn(performance, "now").mockImplementation(() => time);
  const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    const r = recorder();
    if (this.matches(".stage > canvas")) frames.push(r.calls);
    return r.g;
  });
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  const root = document.createElement("div");
  document.body.append(root);
  const paint = async (at: number) => {
    time = at;
    const callbacks = [...rafs.values()];
    rafs.clear();
    await act(async () => { for (const callback of callbacks) callback(at); });
  };
  const wrote = (calls: ReturnType<typeof recorder>["calls"], text: string) =>
    calls.some(({ op, args }) => op === "fillText" && args[0] === text);
  const countPaint = (calls: ReturnType<typeof recorder>["calls"], text: string) => {
    const at = calls.findIndex(({ op, args }) => op === "fillText" && args[0] === text);
    if (at < 0) throw new Error(`Missing drawn frame tally ${text}`);
    const previous = calls.slice(0, at).reverse();
    return [
      previous.find(call => call.op === "=fillStyle")?.args[0],
      previous.find(call => call.op === "=font")?.args[0],
    ];
  };

  try {
    await act(async () => { render(<App />, root); });
    await vi.waitFor(() => expect(fixture.title).toHaveBeenCalledWith("Canvas", "Tally room A"));
    await paint(100);
    expect(frames.some(frame => wrote(frame, "Inbox A") && wrote(frame, "2"))).toBe(true);

    frames.length = 0;
    await act(async () => { fixture.scope = b; for (const sub of [...subs]) sub(b); });
    await vi.waitFor(() => expect(fixture.title).toHaveBeenCalledWith("Canvas", "Tally room B"));
    await paint(1000);
    const first = frames.find(frame => wrote(frame, "Inbox B"));
    if (!first) throw new Error("The ready B board did not reach the actual canvas");
    const resting = countPaint(first, "5");
    expect(resting[0]).toBe(FIXED_PALETTE.muted);
    expect(typeof resting[1]).toBe("string");

    // The first animation frame has zero pulse; a wrongly scheduled next paint is visible a quarter-cycle later.
    if (rafs.size) await paint(1130);
    for (const frame of frames.filter(frame => wrote(frame, "Inbox B"))) {
      expect(wrote(frame, "2")).toBe(false);
      expect(countPaint(frame, "5")).toEqual(resting);
    }

    frames.length = 0;
    await act(async () => { boardB.receiveAnotherItem(); });
    await paint(1500);
    const update = frames.find(frame => wrote(frame, "Inbox B") && wrote(frame, "6"));
    if (!update) throw new Error("The same ready board did not draw the received item");
    expect(countPaint(update, "6")[0]).toBe(FIXED_PALETTE.muted);
    await paint(1630);
    const pulse = frames.at(-1);
    if (!pulse || pulse === update) throw new Error("The changed count did not repaint");
    expect(countPaint(pulse, "6")[0]).toBe(FIXED_PALETTE.accent);
  } finally {
    try {
      await act(async () => { render(null, root); });
      expect(forbidden).not.toHaveBeenCalled();
    } finally {
      fixture.scope = undefined;
      fixture.collab = undefined;
      fixture.title.mockClear();
      root.remove();
      width.mockRestore();
      height.mockRestore();
      context.mockRestore();
      clock.mockRestore();
      vi.unstubAllGlobals();
    }
  }
});
