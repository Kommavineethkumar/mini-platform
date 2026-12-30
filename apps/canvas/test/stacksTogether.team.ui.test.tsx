// @vitest-environment happy-dom
// Two people change one stack at the same moment (App.tsx over the relay in teamNet.ts, useStackMend.ts): each writes places that know
// nothing of the other's change, and the stack still ends with every item in a place of its own and a frame that holds them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; },
      settings: {},
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import type { MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { mendOps, stackOf } from "../src/autoStack";
import type { CanvasRoom } from "../src/collab";
import type { BoxShape, Shape, ShapeId } from "../src/model";
import { rect } from "./fixtures/boards";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const F = "asha1:1" as ShapeId, A = "asha1:2" as ShapeId, MINE = "asha1:3" as ShapeId, THEIRS = "asha1:4" as ShapeId;

/** One person's Canvas. The board opens with its corner at 40, 40 on the stage. */
function person(scope: CollabScope) {
  const el = document.createElement("div");
  document.body.append(el);
  let room: CanvasRoom | undefined;
  const pointer = async (type: string, x: number, y: number) => {
    await act(async () => { el.querySelector("canvas")?.dispatchEvent(new PointerEvent(type, { clientX: x + 40, clientY: y + 40, bubbles: true, button: 0, pointerId: 1 })); });
  };
  return {
    async open() {
      const c = fakeCollab(scope, net), open = c.collab.room;
      mocks.collab = { ...c.collab, room: (async (name: string, opts?: never) => { const r = await open(name, opts); if (name === "canvas") room = r as unknown as CanvasRoom; return r; }) as MiniCollab["room"] };
      await act(async () => { render(<App />, el); });
      await tick(40);
    },
    close() { render(null, el); el.remove(); },
    doc: () => new Map<ShapeId, Shape>((room?.entries() ?? []).map((e) => [e.id as ShapeId, e.value])),
    async drag(from: [number, number], to: [number, number]) {
      await pointer("pointerdown", ...from);
      await pointer("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
      await pointer("pointermove", ...to);
      await pointer("pointerup", ...to);
      await tick();
    },
/** By its button: a key would reach both Canvases, which stand on one page here. */
    async undo() { await act(async () => { el.querySelector<HTMLButtonElement>('button[aria-label="Undo"]')?.click(); }); await tick(); },
  };
}

let net: ReturnType<typeof relay>;
let mine: ReturnType<typeof person>, asha: ReturnType<typeof person>;
const at = (doc: Map<ShapeId, Shape>, id: ShapeId) => doc.get(id) as BoxShape;
beforeEach(async () => {
  net = relay();
  const start = await fakeCollab(teamScope("member", { id: "usr_asha", name: "Asha" }), net).collab.room("canvas") as unknown as CanvasRoom;
  await start.batch([
    { op: "arr", key: "coords", value: { relativeAfter: 0 } },
    { op: "set", id: F, value: rect({ kind: "frame", x: 0, y: 0, w: 120, h: 80, stack: { v: 1, dir: "column", gap: 10, pad: 10, align: "start" } }) },
    { op: "set", id: A, value: rect({ x: 10, y: 10, w: 100, h: 60, parent: { id: F, pos: "V" } }) },
    { op: "set", id: MINE, value: rect({ x: 300, y: 0, w: 100, h: 60, parent: { id: "root", pos: "W" } }) },
    { op: "set", id: THEIRS, value: rect({ x: 300, y: 200, w: 100, h: 60, parent: { id: "root", pos: "X" } }) },
  ]);
  start.close();
  mine = person(teamScope("member"));
  asha = person(teamScope("member", { id: "usr_asha", name: "Asha" }));
  await mine.open();
  await asha.open();
});
afterEach(() => { mine.close(); asha.close(); mocks.collab = undefined; });

/** Both let go of a shape over the stack before either has heard of the other's. */
async function bothAtOnce() {
  net.hold("usr_me"); net.hold("usr_asha");
  await mine.drag([350, 30], [60, 60]);
  await asha.drag([350, 230], [60, 60]);
  expect(at(mine.doc(), MINE).parent.id).toBe(F);
  expect(at(asha.doc(), THEIRS).parent.id).toBe(F);
  net.release("usr_me"); net.release("usr_asha");
}

describe("one stack, two people at once", () => {
  it("gives each item a place of its own, on both boards", async () => {
    await bothAtOnce();
    await vi.waitFor(async () => { await tick(50); expect(mendOps(mine.doc(), [F])).toEqual([]); }, { timeout: 8000 });
    const doc = mine.doc(), ys = [A, MINE, THEIRS].map((id) => at(doc, id).y).sort((a, b) => a - b);
    expect(ys).toEqual([10, 80, 150]);
    expect(at(doc, F)).toMatchObject({ w: 120, h: 220 });
    await vi.waitFor(() => expect([...asha.doc()].sort()).toEqual([...doc].sort()), { timeout: 4000 });
    // It was no step of anybody's: my Undo takes my shape out again, and theirs closes up.
    await mine.undo();
    await vi.waitFor(async () => { await tick(50); expect(at(mine.doc(), F).h).toBe(150); }, { timeout: 8000 });
    expect(at(mine.doc(), MINE)).toMatchObject({ parent: { id: "root" }, x: 300, y: 0 });
    expect(at(mine.doc(), THEIRS).parent.id).toBe(F);
    expect([A, THEIRS].map((id) => at(mine.doc(), id).y).sort((a, b) => a - b)).toEqual([10, 80]);
  }, 30_000);

  it("leaves alone a stack nobody here changed", async () => {
    const other = await fakeCollab(teamScope("member", { id: "usr_old", name: "Old Canvas" }), net).collab.room("canvas") as unknown as CanvasRoom;
    await other.batch([{ op: "set", id: A, value: rect({ x: 40, y: 15, w: 100, h: 60, parent: { id: F, pos: "V" } }) }]);
    other.close();
    await tick(1500);
    expect(stackOf(mine.doc().get(F))).toBeDefined();
    expect(at(mine.doc(), A)).toMatchObject({ x: 40, y: 15 });
  });
});
