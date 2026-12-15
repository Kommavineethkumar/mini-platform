// @vitest-environment happy-dom
// A mind map two people edit at the same moment (mindOps.ts, wired into App.tsx): two Canvases open on one team board,
// each making its edit before it has heard the other's. Both end with the same board, no node is lost, and a change
// that arrives is not answered with a layout of its own (mindOps.ts: the layout runs only on the edit of the person who
// made it, or two clients would tidy the same map over each other for ever). What two edits at once leave untidy is
// put right by the next edit anyone makes there.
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
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, settings: {},
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import type { MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { isBox, isConnector, type BoxShape, type Shape, type ShapeId } from "../src/model";
import { isMindNode, mindForest } from "../src/mindTree";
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
/** One person's Canvas: its place on the page, the room it opened, and their hands on it. */
function person(scope: CollabScope) {
  const el = document.createElement("div");
  document.body.append(el);
  let room: CanvasRoom | undefined;
  const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("no canvas"); return c; };
  /** The view starts at world (-40, -40), zoom 1, and the canvas sits at the page origin: client = world + 40. */
  const pointer = async (type: string, wx: number, wy: number, shiftKey = false) => {
    await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: wx + 40, clientY: wy + 40, bubbles: true, button: 0, pointerId: 1, shiftKey })); });
  };
  const field = () => el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Text"]');
  const me = {
    el,
    /** Opens their Canvas, keeping hold of the board's room as their Canvas has it. */
    async open() {
      const c = fakeCollab(scope, net);
      const open = c.collab.room;
      const collab: MiniCollab = { ...c.collab, room: (async (name: string, opts?: never) => { const r = await open(name, opts); if (name === "canvas") room = r as unknown as CanvasRoom; return r; }) as MiniCollab["room"] };
      mocks.collab = collab;
      await act(async () => { render(<App />, el); });
      await tick(40);
    },
    close() { render(null, el); el.remove(); },
    /** The board as this person's Canvas has it. */
    doc: () => { if (!room) throw new Error("no room is open"); return new Map(room.entries().map((e) => [e.id as ShapeId, e.value])); },
    async press(wx: number, wy: number, shift = false) { await pointer("pointerdown", wx, wy, shift); await pointer("pointerup", wx, wy, shift); await tick(); },
    async drag(from: [number, number], to: [number, number]) {
      await pointer("pointerdown", ...from);
      await pointer("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
      await pointer("pointermove", ...to);
      await pointer("pointerup", ...to);
      await tick();
    },
    /** A key pressed with the board focused. */
    async key(k: string, o: KeyboardEventInit = {}) { await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await tick(); },
    /** Types into the open text field, then presses `k` in it. */
    async type(text: string, k?: string) {
      const f = field();
      if (!f) throw new Error("no text field is open");
      await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
      if (k) await act(async () => { f.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
      await tick();
    },
    async click(label: string) {
      const b = [...el.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === label || x.textContent?.trim() === label);
      if (!b) throw new Error(`no button "${label}"`);
      await act(async () => { b.click(); });
      await tick();
    },
    /** Selects the node labelled `label`, where this person sees it. */
    async pick(label: string, shift = false) { await me.press(...mid(boxOf(me.doc(), label)), shift); },
  };
  return me;
}

type Board = Map<ShapeId, Shape>;
/** The maps on a board as text: each node's label, its children in brackets, in order. */
const maps = (doc: Board) => {
  const f = mindForest(doc);
  const show = (id: ShapeId): string => {
    const n = f.nodes.get(id), s = doc.get(id);
    const kids = n?.children.map(show) ?? [];
    return `${isBox(s) ? s.text ?? "" : "?"}${kids.length ? `(${kids.join(",")})` : ""}`;
  };
  return f.roots.map(show).sort();
};
const boxOf = (doc: Board, label: string) => {
  const s = [...doc.values()].find((v) => isBox(v) && v.text === label);
  if (!isBox(s)) throw new Error(`no node "${label}"`);
  return s;
};
const mid = (b: BoxShape): [number, number] => [b.x + b.w / 2, b.y + b.h / 2];
const labels = (doc: Board) => [...doc.values()].filter(isMindNode).map((s) => s.text ?? "").sort();
const lines = (doc: Board) => [...doc.values()].filter(isConnector).length;
const whole = (doc: Board) => JSON.stringify([...doc].sort(([a], [b]) => (a < b ? -1 : 1)));
/** The pairs of nodes drawn over each other. */
const overlaps = (doc: Board) => {
  const nodes = [...doc.values()].filter(isMindNode), out: string[] = [];
  for (const [i, a] of nodes.entries()) for (const b of nodes.slice(i + 1)) {
    if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.push(`${a.text}/${b.text}`);
  }
  return out.sort();
};

let net: ReturnType<typeof relay>;
let mine: ReturnType<typeof person>, asha: ReturnType<typeof person>;
/** Each makes an edit before hearing the other's; then both hear. Returns what the portal was sent after that. */
const atOnce = async (my: () => Promise<void>, hers: () => Promise<void>) => {
  net.hold("usr_me"); net.hold("usr_asha");
  await my();
  await hers();
  // Neither has heard the other yet.
  expect(whole(asha.doc())).not.toBe(whole(mine.doc()));
  const sent = net.log.length;
  net.release("usr_me"); net.release("usr_asha");
  await tick(300);
  return net.log.slice(sent);
};
/** Both Canvases hold the same board. */
const agreed = () => { expect(whole(asha.doc())).toBe(whole(mine.doc())); return mine.doc(); };

/** Plan with children A and B, and B1 under B, made by me with Asha's Canvas open beside mine. */
beforeEach(async () => {
  net = relay();
  mine = person(teamScope("member"));
  asha = person(teamScope("member", { id: "usr_asha", name: "Asha" }));
  await mine.open();
  await asha.open();
  await mine.click("New mind map");
  await mine.type("Plan", "Tab");
  await mine.type("A", "Enter");
  await mine.key("Enter");
  await mine.type("B", "Enter");
  await mine.key("Tab");
  await mine.type("B1", "Enter");
  await tick(60);
  expect(maps(agreed())).toEqual(["Plan(A,B(B1))"]);
});
afterEach(() => { mine.close(); asha.close(); mocks.collab = undefined; });

describe("two people editing one mind map at the same moment", () => {
  it.each(["Delete", "Backspace", "mixed"] as const)("does not delete a selection another teammate folded out (%s)", async action => {
    const hidden = [...mine.doc()].find(([, s]) => isBox(s) && s.text === "B1")?.[0];
    expect(hidden).toBeDefined();
    // A new click owns exactly this selection, independent of the editor left from seeding.
    await mine.key("Escape");
    await mine.pick("B1");
    if (action === "mixed") await mine.pick("A", true);
    const stage = mine.el.querySelector("canvas")!;
    expect(stage.getAttribute("aria-label")).toContain(action === "mixed" ? "2 selected" : "1 selected");
    await asha.pick("B");
    await asha.key(".", { ctrlKey: true });
    await vi.waitFor(() => expect(mindForest(mine.doc()).hidden.has(hidden!)).toBe(true));
    stage.focus();
    expect(document.activeElement).toBe(stage);
    const reviewed = stage.getAttribute("aria-label"), before = net.log.length;
    await mine.key(action === "Backspace" ? "Backspace" : "Delete");
    expect(net.log).toHaveLength(before);
    expect(mine.doc().has(hidden!)).toBe(true);
    expect(stage.getAttribute("aria-label")).toBe(reviewed);
    expect(maps(agreed())).toEqual(["Plan(A,B(B1))"]);

    // Deliberately selecting the visible parent still removes the complete folded branch.
    await mine.key("Escape");
    await mine.pick("B");
    await mine.key("Delete");
    await vi.waitFor(() => expect(maps(agreed())).toEqual(["Plan(A)"]));
  });

  it.each(["Tab", "Enter", "Shift+Enter"] as const)("does not grow a Mind Map from a selected node a teammate folded away (%s)", async action => {
    const child = [...mine.doc()].find(([, shape]) => isBox(shape) && shape.text === "B1")?.[0];
    if (!child) throw new Error("Missing starting node");
    await mine.key("Escape");
    await mine.pick("B1");
    const stage = mine.el.querySelector("canvas");
    if (!stage) throw new Error("Missing Canvas stage");
    expect(stage.getAttribute("aria-label")).toContain("1 selected");
    await asha.pick("B");
    await asha.key(".", { ctrlKey: true });
    await vi.waitFor(() => expect(mindForest(mine.doc()).hidden.has(child)).toBe(true));
    const before = net.log.length;
    const key = action === "Shift+Enter" ? "Enter" : action, shiftKey = action === "Shift+Enter";
    stage.focus();
    const hidden = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
    await act(() => { stage.dispatchEvent(hidden); });
    await tick();
    expect(net.log.length, "there must be no shared keyboard growth from the hidden selection").toBe(before);
    expect(mine.el.querySelector('textarea[aria-label="Text"]')).toBeNull();
    expect(stage.getAttribute("aria-label")).toContain("1 selected");
    expect(hidden.defaultPrevented, "the folded selection must not swallow the stage key").toBe(false);
    expect(maps(agreed())).toEqual(["Plan(A,B(B1))"]);

    await asha.key(".", { ctrlKey: true });
    await vi.waitFor(() => expect(mindForest(mine.doc()).hidden.has(child)).toBe(false));
    await mine.pick("B1");
    stage.focus();
    const visible = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
    await act(() => { stage.dispatchEvent(visible); });
    expect(visible.defaultPrevented).toBe(true);
    await mine.type("New visible node", "Enter");
    await vi.waitFor(() => expect(maps(agreed())).toEqual([
      action === "Tab" ? "Plan(A,B(B1(New visible node)))"
        : action === "Enter" ? "Plan(A,B(B1,New visible node))"
          : "Plan(A,B(New visible node,B1))",
    ]));
  });

  it.each(["one hidden node", "mixed visible and hidden selection"] as const)("does not duplicate a stage selection a teammate folded out (%s)", async selection => {
    const hidden = [...mine.doc()].find(([, shape]) => isBox(shape) && shape.text === "B1")?.[0];
    if (!hidden) throw new Error("Missing starting node");
    await mine.key("Escape");
    await mine.pick("B1");
    if (selection === "mixed visible and hidden selection") await mine.pick("A", true);
    const stage = mine.el.querySelector("canvas");
    if (!stage) throw new Error("Missing Canvas stage");
    const expectedCount = selection === "one hidden node" ? "1 selected" : "2 selected";
    expect(stage.getAttribute("aria-label")).toContain(expectedCount);
    await asha.pick("B");
    await asha.key(".", { ctrlKey: true });
    await vi.waitFor(() => expect(mindForest(mine.doc()).hidden.has(hidden)).toBe(true));
    expect(stage.getAttribute("aria-label")).toContain(expectedCount);
    const before = net.log.length, board = whole(agreed()), ids = new Set(mine.doc().keys());
    stage.focus();
    expect(document.activeElement).toBe(stage);
    await mine.key("d", selection === "one hidden node" ? { ctrlKey: true } : { metaKey: true });
    const copies = [...asha.doc()].filter(([id, shape]) => !ids.has(id) && isMindNode(shape));
    expect(copies.map(([, shape]) => isBox(shape) ? shape.text : "").sort(),
      "a folded selection must not create shared duplicates").toEqual([]);
    expect(net.log).toHaveLength(before);
    expect(whole(agreed())).toBe(board);
    expect(stage.getAttribute("aria-label")).toContain(expectedCount);

    await asha.key(".", { ctrlKey: true });
    await vi.waitFor(() => expect(mindForest(mine.doc()).hidden.has(hidden)).toBe(false));
    await mine.key("Escape");
    await mine.pick("B1");
    expect(stage.getAttribute("aria-label")).toContain("1 selected");
    stage.focus();
    await mine.key("d", { ctrlKey: true });
    await vi.waitFor(() => expect([...agreed()].filter(([, shape]) => isBox(shape) && shape.text === "B1")).toHaveLength(2));
    expect(net.log.slice(before).filter(op => op.op === "set" && op.by === "usr_me" && !ids.has(op.id as ShapeId))).toHaveLength(1);
  });

  it("duplicates a deliberately chosen folded Mind Map layer but ignores its shortcut outside Canvas and Layers", async () => {
    const hidden = [...mine.doc()].find(([, shape]) => isBox(shape) && shape.text === "B1")?.[0];
    if (!hidden) throw new Error("Missing starting node");
    await asha.pick("B");
    await asha.key(".", { ctrlKey: true });
    await vi.waitFor(() => expect(mindForest(mine.doc()).hidden.has(hidden)).toBe(true));
    await mine.click("Layers");
    const layer = mine.el.querySelector<HTMLButtonElement>(`[aria-label="Layers"] button[data-layer-id="${hidden}"]`);
    const toolbar = mine.el.querySelector<HTMLButtonElement>('button[aria-label="Layers"]');
    if (!layer || !toolbar) throw new Error("Missing Canvas Layers controls");
    await act(() => { layer.click(); });
    expect(layer.getAttribute("aria-pressed")).toBe("true");

    const before = net.log.length;
    toolbar.focus();
    const outside = new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true, cancelable: true });
    await act(() => { toolbar.dispatchEvent(outside); });
    await tick();
    expect(outside.defaultPrevented).toBe(false);
    expect(net.log).toHaveLength(before);

    layer.focus();
    const fromLayer = new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true, cancelable: true });
    await act(() => { layer.dispatchEvent(fromLayer); });
    expect(fromLayer.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect([...agreed()].filter(([, shape]) => isBox(shape) && shape.text === "B1")).toHaveLength(2));
    expect(net.log).toHaveLength(before + 1);
  });

  it("still grows a deliberately selected visible parent of a folded Mind Map branch", async () => {
    await asha.pick("B");
    await asha.key(".", { ctrlKey: true });
    await mine.pick("B");
    await mine.key("Tab");
    await mine.type("Another visible child", "Enter");
    await vi.waitFor(() => expect(maps(agreed())).toEqual(["Plan(A,B(B1,Another visible child))"]));
    const firstChild = [...mine.doc()].find(([, shape]) => isBox(shape) && shape.text === "B1")?.[0];
    expect(firstChild).toBeDefined();
    expect(mindForest(mine.doc()).hidden.has(firstChild!)).toBe(false);
  });

  it.each(["teammate frame move", "viewport zoom"] as const)("does not paste an outline after its reviewed Canvas destination changes (%s)", async change => {
    // These synthetic panes share one module registry; the later-opened pane owns its command callbacks.
    const peer = await fakeCollab(teamScope("member"), net).collab.room<Shape, never>("canvas");
    const first = "peer:101" as ShapeId, next = "peer:102" as ShapeId;
    const frame = (x: number, text: string): BoxShape => ({
      kind: "frame", parent: { id: "root", pos: "W" }, x, y: 0, w: 1000, h: 900,
      rot: 0, fill: "neutral", stroke: "none", text,
    });
    let resolve!: (text: string) => void;
    const pending = new Promise<string>(finish => { resolve = finish; });
    const outline = "- Quarterly plan\n  - First item";
    const readText = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(outline);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText } });
    const paste = async () => {
      await asha.click("Command menu");
      const field = asha.el.querySelector<HTMLInputElement>('input[role="combobox"]');
      if (!field) throw new Error("Missing command menu");
      await act(() => {
        field.value = "Paste as mind map";
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter" })); });
    };
    try {
      await act(async () => {
        await peer.update(first, frame(0, "Original frame"), { ifSeq: 0 });
        await peer.update(next, frame(1400, "Other frame"), { ifSeq: 0 });
      });
      await vi.waitFor(() => expect(mine.doc().get(first)).toMatchObject({ x: 0 }));
      await paste();
      expect(readText).toHaveBeenCalledTimes(1);
      if (change === "teammate frame move") {
        await act(async () => {
          await peer.update(first, frame(1400, "Original frame"), { ifSeq: peer.get(first)?.seq });
          await peer.update(next, frame(0, "Other frame"), { ifSeq: peer.get(next)?.seq });
        });
        await vi.waitFor(() => expect(agreed().get(next)).toMatchObject({ x: 0 }));
      } else {
        await asha.click("Zoom in");
        await vi.waitFor(() => expect(asha.el.textContent).toContain("125%"));
      }
      const writes = net.log.length;
      await act(() => resolve(outline));
      await tick(50);
      expect(maps(agreed()), "a delayed paste must not insert shared notes after its destination changes").toEqual(["Plan(A,B(B1))"]);
      expect(net.log).toHaveLength(writes);
      await vi.waitFor(() => expect(asha.el.textContent).toContain("The paste location changed. Choose where to paste and try again."));
      expect(readText).toHaveBeenCalledTimes(1);

      await paste();
      await vi.waitFor(() => expect(maps(agreed())).toContain("Quarterly plan(First item)"));
      expect(boxOf(mine.doc(), "Quarterly plan").parent.id).toBe(change === "teammate frame move" ? next : first);
      expect(readText).toHaveBeenCalledTimes(2);
    } finally {
      peer.close();
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("a change that arrives is drawn, and answered with nothing", async () => {
    const sent = net.log.length;
    await asha.pick("A");
    await asha.key("Tab");
    await asha.type("A1", "Enter");
    await tick(100);
    const hers = net.log.slice(sent);
    expect(hers.length).toBeGreaterThan(0);
    expect(hers.every((o) => o.by === "usr_asha")).toBe(true);
    expect(maps(agreed())).toEqual(["Plan(A(A1),B(B1))"]);
    expect(overlaps(mine.doc())).toEqual([]);
  });

  it("both add a child under the same node: both are kept, and neither Canvas lays the other's out", async () => {
    const after = await atOnce(
      async () => { await mine.pick("B"); await mine.key("Tab"); await mine.type("M", "Enter"); },
      async () => { await asha.pick("B"); await asha.key("Tab"); await asha.type("N", "Enter"); },
    );
    expect(after).toEqual([]);
    const doc = agreed();
    expect(labels(doc)).toEqual(["A", "B", "B1", "M", "N", "Plan"]);
    expect(maps(doc)[0]).toMatch(/^Plan\(A,B\((B1,M,N|B1,N,M)\)\)$/);
    expect(lines(doc)).toBe(5);
    // The next edit there lays the whole map out: nothing is left on top of anything else, on either Canvas.
    await asha.pick("B1");
    await asha.key("Enter");
    await asha.type("B2", "Enter");
    await tick(100);
    const tidy = agreed();
    expect(labels(tidy)).toEqual(["A", "B", "B1", "B2", "M", "N", "Plan"]);
    expect(overlaps(tidy)).toEqual([]);
  });

  it("one deletes a branch while the other adds under it: the new node stays, as a map of its own", async () => {
    const after = await atOnce(
      async () => { await mine.pick("B1"); await mine.key("Tab"); await mine.type("M", "Enter"); },
      async () => { await asha.pick("B"); await asha.key("Delete"); },
    );
    expect(after).toEqual([]);
    const doc = agreed();
    // mindTree.ts: a node whose parent is gone is the root of a map of its own, so what was typed is still on the board.
    expect(labels(doc)).toEqual(["A", "M", "Plan"]);
    expect(maps(doc)).toEqual(["M", "Plan(A)"]);
    expect(overlaps(doc)).toEqual([]);
  });

  it("one hangs a branch elsewhere while the other retypes its text: both changes are kept", async () => {
    const after = await atOnce(
      async () => { await mine.pick("B"); await mine.key("F2"); await mine.type("Build", "Enter"); },
      async () => { await asha.drag(mid(boxOf(asha.doc(), "B")), mid(boxOf(asha.doc(), "A"))); },
    );
    expect(after).toEqual([]);
    const doc = agreed();
    expect(maps(doc)).toEqual(["Plan(A(Build(B1)))"]);
    expect(lines(doc)).toBe(3);
    // Whoever edits next finds one map to lay out, and leaves nothing overlapping.
    await mine.pick("A");
    await mine.key("Tab");
    await mine.type("A1", "Enter");
    await tick(100);
    expect(maps(agreed())[0]).toMatch(/^Plan\(A\((Build\(B1\),A1|A1,Build\(B1\))\)\)$/);
    expect(overlaps(agreed())).toEqual([]);
  });
});
