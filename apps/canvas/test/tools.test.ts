import { describe, expect, it } from "vitest";
import type { Rect, ShapeId } from "../src/model";
import { TOUCH_HOLD_MS, WRITE_EVERY_MS, resizeRect, step, type Ctx, type Input, type Mode } from "../src/tools";

const rects: Record<string, Rect> = { "a:1": { x: 0, y: 0, w: 100, h: 50 } };
const ctx = (o: Partial<Ctx> = {}): Ctx => ({
  tool: "select", selection: [], viewport: { x: 0, y: 0, zoom: 1 }, now: 0, readOnly: false,
  rectOf: (id) => rects[id], within: (r) => (r.x <= 0 && r.y <= 0 && r.x + r.w >= 100 && r.y + r.h >= 50 ? ["a:1"] : []),
  ...o,
});
const down = (x: number, y: number, o: Partial<Extract<Input, { type: "down" }>> = {}): Input => ({ type: "down", at: { x, y }, screen: { x, y }, hit: null, handle: null, shift: false, pan: false, ...o });
const move = (x: number, y: number): Input => ({ type: "move", at: { x, y }, screen: { x, y } });
const idle: Mode = { kind: "idle" };

/** Run inputs through the machine, gathering effects; each input may carry its own ctx changes. */
function run(inputs: [Input, Partial<Ctx>?][], start: Mode = idle) {
  let mode = start;
  const effects: any[] = [];
  for (const [input, o] of inputs) { const r = step(mode, input, ctx(o)); mode = r.mode; effects.push(...r.effects); }
  return { mode, effects };
}

describe("tool state machine", () => {
  it("draws a shape with a drag, or a default-sized one with a click, then goes idle", () => {
    const drag = run([[down(10, 10), { tool: "rect" }], [move(60, 40)], [move(5, 50)], [{ type: "up" }]]);
    expect(drag.effects).toEqual([{ type: "create", kind: "rect", rect: { x: 5, y: 10, w: 5, h: 40 } }]);
    expect(drag.mode).toEqual(idle);
    const click = run([[down(10, 10), { tool: "frame" }], [{ type: "up" }]]);
    expect(click.effects).toEqual([{ type: "create", kind: "frame", rect: { x: 10, y: 10, w: 400, h: 300 } }]);
    expect(run([[down(10, 10), { tool: "ellipse" }], [move(80, 80)], [{ type: "cancel" }]]).effects).toEqual([]);
  });

  it("selects on press; a drag sends live offsets, writes at most every 250 ms, and finishes on release", () => {
    const r = run([
      [down(5, 5, { hit: "a:1" }), { now: 0 }],
      [move(6, 6), { now: 10, selection: ["a:1"] }], // inside the click slop: nothing yet
      [move(25, 5), { now: 50, selection: ["a:1"] }],
      [move(45, 5), { now: WRITE_EVERY_MS, selection: ["a:1"] }],
      [move(55, 5), { now: WRITE_EVERY_MS + 50, selection: ["a:1"] }],
      [{ type: "up" }],
    ]);
    expect(r.effects).toEqual([
      { type: "select", ids: ["a:1"] },
      { type: "live", live: { drag: { ids: ["a:1"], dx: 20, dy: 0 } } },
      { type: "move", ids: ["a:1"], dx: 40, dy: 0, final: false },
      { type: "live", live: { drag: { ids: ["a:1"], dx: 0, dy: 0 } } },
      { type: "live", live: { drag: { ids: ["a:1"], dx: 10, dy: 0 } } },
      { type: "move", ids: ["a:1"], dx: 10, dy: 0, final: true },
      { type: "live", live: null },
    ]);
    expect(r.mode).toEqual(idle);
  });

  it.each([[50, 250], [51, 500], [101, 750], [300, 1000]])("paces a %i-shape drag while keeping its live offset and final drop", (count, interval) => {
    const selection = Array.from({ length: count }, (_, i): ShapeId => `a:${i + 1}`);
    const r = run([
      [down(0, 0, { hit: "a:1" }), { selection }],
      [move(12, 2), { now: interval - 1 }],
      [move(18, 3), { now: interval }],
      [move(23, 5), { now: interval + 1 }],
    ]);
    expect(r.effects).toEqual([
      { type: "live", live: { drag: { ids: selection, dx: 12, dy: 2 } } },
      { type: "move", ids: selection, dx: 18, dy: 3, final: false },
      { type: "live", live: { drag: { ids: selection, dx: 0, dy: 0 } } },
      { type: "live", live: { drag: { ids: selection, dx: 5, dy: 2 } } },
    ]);
    expect(run([[{ type: "up" }]], r.mode).effects).toEqual([
      { type: "move", ids: selection, dx: 5, dy: 2, final: true }, { type: "live", live: null },
    ]);
    expect(run([[{ type: "cancel" }]], r.mode).effects).toEqual([
      { type: "move", ids: selection, dx: -18, dy: -3, final: true }, { type: "live", live: null },
    ]);
  });

  it("a click on a shape is not a move; Escape takes back what a long drag already wrote", () => {
    expect(run([[down(5, 5, { hit: "a:1" })], [{ type: "up" }]]).effects).toEqual([{ type: "select", ids: ["a:1"] }]);
    const esc = run([[down(0, 0, { hit: "a:1" }), { selection: ["a:1"] }], [move(30, 0), { now: WRITE_EVERY_MS }], [move(50, 0), { now: WRITE_EVERY_MS + 1 }], [{ type: "cancel" }]]);
    expect(esc.effects.filter((e) => e.type === "move")).toEqual([
      { type: "move", ids: ["a:1"], dx: 30, dy: 0, final: false },
      { type: "move", ids: ["a:1"], dx: -30, dy: 0, final: true },
    ]);
    expect(esc.effects.at(-1)).toEqual({ type: "live", live: null });
  });

  it("Shift keeps a drag straight across or down, whichever way it went further, and lets go of the line with the key", () => {
    const at = (x: number, y: number, shift: boolean): Input => ({ ...move(x, y), shift } as Input);
    const drag = (...inputs: Input[]) => run([[down(0, 0, { hit: "a:1" })], ...inputs.map((i): [Input] => [i])]);
    expect(drag(at(60, 20, true)).mode).toMatchObject({ dx: 60, dy: 0, straight: true });
    expect(drag(at(60, 20, true), at(60, -80, true)).mode).toMatchObject({ dx: 0, dy: -80 });
    expect(drag(at(60, 20, true), at(60, 20, false)).mode).toMatchObject({ dx: 60, dy: 20 });
    // Alt, for a copy, keeps the line that Shift asked for.
    expect(drag(at(60, 20, true), { ...move(60, 20), alt: true } as Input, { type: "up" }).effects.at(-1)).toEqual({ type: "copy", ids: ["a:1"], dx: 60, dy: 0 });
  });

  it("Shift on a selected shape moves the whole selection straight once it is dragged, and takes nothing out", () => {
    const both = { selection: ["a:1", "b:1"] as ShapeId[] };
    const r = run([[down(5, 5, { hit: "a:1", shift: true }), both], [{ ...move(45, 15), shift: true } as Input, both], [{ type: "up" }, both]]);
    expect(r.effects.filter((e) => e.type === "select")).toEqual([]);
    expect(r.effects).toContainEqual({ type: "move", ids: ["a:1", "b:1"], dx: 40, dy: 0, final: true });
  });

  it("shift toggles; an empty press starts a marquee that keeps the shift selection", () => {
    expect(run([[down(5, 5, { hit: "b:1", shift: true }), { selection: ["a:1"] }]]).effects).toEqual([{ type: "select", ids: ["a:1", "b:1"] }]);
    const both = { selection: ["a:1", "b:1"] as ShapeId[] };
    const off = run([[down(5, 5, { hit: "a:1", shift: true }), both], [move(6, 6), both], [{ type: "up" }, both]]);
    expect(off).toEqual({ mode: idle, effects: [{ type: "select", ids: ["b:1"] }] });
    const marquee = run([[down(-10, -10, { shift: true }), { selection: ["b:1"] }], [move(120, 70)], [{ type: "up" }]]);
    expect(marquee.effects).toEqual([{ type: "select", ids: ["b:1", "a:1"] }]);
    const plain = run([[down(-10, -10), { selection: ["b:1"] }], [move(120, 70)], [{ type: "cancel" }]]);
    expect(plain.effects).toEqual([{ type: "select", ids: [] }, { type: "select", ids: ["a:1"] }, { type: "select", ids: [] }]);
  });

  it("resizes from a handle, flipping past the opposite edge", () => {
    const r = run([[down(100, 50, { handle: "se" }), { selection: ["a:1"] }], [move(150, 80), { now: 10 }], [{ type: "up" }]]);
    expect(r.effects).toEqual([{ type: "resize", id: "a:1", rect: { x: 0, y: 0, w: 150, h: 80 }, final: true }]);
    expect(resizeRect({ x: 0, y: 0, w: 100, h: 50 }, "w", 130, 0)).toEqual({ x: 100, y: 0, w: 30, h: 50 });
    expect(resizeRect({ x: 0, y: 0, w: 100, h: 50 }, "n", 0, 10)).toEqual({ x: 0, y: 10, w: 100, h: 40 });
  });

  it("pans by screen distance at any zoom, and returns to idle", () => {
    const vp = { x: 100, y: 100, zoom: 2 };
    const r = run([[down(0, 0, { pan: true, screen: { x: 10, y: 10 } }), { viewport: vp }], [{ type: "move", at: { x: 0, y: 0 }, screen: { x: 30, y: 50 } }], [{ type: "up" }]]);
    expect(r.effects).toEqual([{ type: "pan", viewport: { x: 90, y: 80, zoom: 2 } }]);
    expect(r.mode).toEqual(idle);
  });

  it("text editing is a state of its own, left on done or Escape", () => {
    const editing = step(idle, { type: "edit", id: "a:1" as ShapeId }, ctx()).mode;
    expect(editing).toEqual({ kind: "editingText", id: "a:1" });
    expect(step(editing, { type: "editDone" }, ctx()).mode).toEqual(idle);
    expect(step(editing, { type: "cancel" }, ctx()).mode).toEqual(idle);
    expect(step(editing, move(1, 1), ctx()).mode).toBe(editing);
  });

  it("a read-only role selects and pans but never draws, moves or resizes", () => {
    const ro = { readOnly: true };
    expect(run([[down(5, 5), { ...ro, tool: "rect" }]]).mode.kind).toBe("selecting");
    expect(run([[down(5, 5, { hit: "a:1" }), ro], [move(80, 80), ro], [{ type: "up" }, ro]]).effects).toEqual([{ type: "select", ids: ["a:1"] }]);
    expect(run([[down(100, 50, { handle: "se" }), { ...ro, selection: ["a:1"] }]]).mode.kind).toBe("selecting");
  });

  it("the connector tool drags a line from the shape under the press to the shape under the release", () => {
    const over = (x: number, y: number, id: string | null): Input => ({ type: "move", at: { x, y }, screen: { x, y }, over: id as ShapeId | null });
    const c = { tool: "connector" as const };
    const drawn = run([[down(50, 25, { over: "a:1" as ShapeId }), c], [over(150, 25, null), c], [over(320, 30, "a:2"), c], [{ type: "up" }, c]]);
    expect(drawn.effects).toEqual([{ type: "connect", id: null, end: "to", fixed: { shape: "a:1" }, tip: { shape: "a:2" } }]);
    expect(drawn.mode).toEqual(idle);
    // Released on nothing: a free end where the pointer was. Started on nothing: a free start.
    expect(run([[down(50, 25, { over: "a:1" as ShapeId }), c], [over(150, 90, null), c], [{ type: "up" }, c]]).effects)
      .toEqual([{ type: "connect", id: null, end: "to", fixed: { shape: "a:1" }, tip: { at: { x: 150, y: 90 } } }]);
    expect(run([[down(500, 500), c], [over(320, 30, "a:2"), c], [{ type: "up" }, c]]).effects)
      .toEqual([{ type: "connect", id: null, end: "to", fixed: { at: { x: 500, y: 500 } }, tip: { shape: "a:2" } }]);
  });

  it("a connector never joins a shape to itself, and a press that goes nowhere draws nothing", () => {
    const c = { tool: "connector" as const };
    const back: Input = { type: "move", at: { x: 60, y: 30 }, screen: { x: 60, y: 30 }, over: "a:1" as ShapeId };
    // Released while still over the shape it started on, however far the pointer went inside it.
    expect(run([[down(5, 5, { over: "a:1" as ShapeId }), c], [back, c], [{ type: "up" }, c]])).toEqual({ mode: idle, effects: [] });
    expect(run([[down(50, 25, { over: "a:1" as ShapeId }), c], [{ type: "up" }, c]]).effects).toEqual([]);
    expect(run([[down(50, 25, { over: "a:1" as ShapeId }), c], [move(51, 26), c], [{ type: "up" }, c]]).effects).toEqual([]);
    expect(run([[down(50, 25, { over: "a:1" as ShapeId }), c], [move(300, 300), c], [{ type: "cancel" }, c]])).toEqual({ mode: idle, effects: [] });
    expect(run([[down(50, 25, { over: "a:1" as ShapeId }), { ...c, readOnly: true }]]).mode.kind).toBe("selecting");
  });

  it("drags an end of the one selected connector onto another shape or out to a free point", () => {
    const sel = { selection: ["a:3" as ShapeId] };
    const onto: Input = { type: "move", at: { x: 320, y: 30 }, screen: { x: 320, y: 30 }, over: "a:2" as ShapeId };
    expect(run([[down(100, 25, { hit: "a:3", end: "to" }), sel], [onto, sel], [{ type: "up" }, sel]]).effects)
      .toEqual([{ type: "connect", id: "a:3", end: "to", fixed: null, tip: { shape: "a:2" } }]);
    expect(run([[down(100, 25, { hit: "a:3", end: "from" }), sel], [move(10, 200), sel], [{ type: "up" }, sel]]).effects)
      .toEqual([{ type: "connect", id: "a:3", end: "from", fixed: null, tip: { at: { x: 10, y: 200 } } }]);
    // An end only answers while its connector is the whole selection, and never for a read-only role.
    expect(run([[down(100, 25, { hit: "a:3", end: "to" }), { selection: ["a:3" as ShapeId, "a:1" as ShapeId] }]]).mode.kind).toBe("dragging");
    expect(run([[down(100, 25, { hit: "a:3", end: "to" }), { ...sel, readOnly: true }]]).mode.kind).not.toBe("connecting");
  });

  // Just after a view opens the shell is still placing the app's frame, and the browser hands a press made in
  // that moment to the shell's page, not to the Canvas. The Canvas then sees a move and a release with no press.
  it("ignores a move and a release that had no press, and the next whole drag still draws", () => {
    for (const tool of ["select", "rect", "connector"] as const) {
      const stray = run([[move(60, 40), { tool }], [{ type: "up" }, { tool }]]);
      expect(stray).toEqual({ mode: idle, effects: [] });
    }
    const next = run([[move(60, 40), { tool: "rect" }], [{ type: "up" }], [down(10, 10), { tool: "rect" }], [move(60, 40)], [{ type: "up" }]]);
    expect(next.effects).toEqual([{ type: "create", kind: "rect", rect: { x: 10, y: 10, w: 50, h: 30 } }]);
  });

  describe("a finger on the empty board", () => {
    it("pulls the board along with the Select tool and keeps the selection", () => {
      const r = run([[down(100, 100, { finger: true }), { selection: ["a:1"] }], [move(80, 70), { now: 50, selection: ["a:1"] }], [{ type: "up" }, { selection: ["a:1"] }]]);
      expect(r.effects).toEqual([{ type: "pan", viewport: { zoom: 1, x: 20, y: 30 } }]);
      expect(r.mode).toEqual(idle);
    });

    it("clears the selection on a tap, and only then", () => {
      expect(run([[down(100, 100, { finger: true })], [move(101, 101), { now: 20, selection: ["a:1"] }], [{ type: "up" }, { selection: ["a:1"] }]]).effects).toEqual([{ type: "select", ids: [] }]);
      expect(run([[down(100, 100, { finger: true })], [{ type: "up" }]]).effects).toEqual([]);
    });

    it("draws a marquee when held still first, as a mouse drag does", () => {
      const r = run([[down(120, 80, { finger: true }), { now: 0 }], [move(-10, -10), { now: TOUCH_HOLD_MS }]]);
      expect(r.mode).toMatchObject({ kind: "selecting", from: { x: 120, y: 80 }, to: { x: -10, y: -10 }, base: [] });
      expect(r.effects).toEqual([{ type: "select", ids: ["a:1"] }]);
      // Once it has started pulling the board, holding still later does not turn it into a marquee.
      const pan = run([[down(100, 100, { finger: true }), { now: 0 }], [move(90, 100), { now: 10 }], [move(80, 100), { now: TOUCH_HOLD_MS * 2 }]]);
      expect(pan.mode.kind).toBe("panning");
    });

    it("still moves a shape it lands on, and a mouse still draws a marquee", () => {
      expect(run([[down(10, 10, { finger: true, hit: "a:1" })]]).mode.kind).toBe("dragging");
      expect(run([[down(100, 100)]]).mode.kind).toBe("selecting");
      expect(run([[down(100, 100, { finger: true }), { tool: "rect" }]]).mode.kind).toBe("drawing");
    });
  });
});
