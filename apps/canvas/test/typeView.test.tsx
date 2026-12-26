// @vitest-environment happy-dom
// The view while somebody types on the board (typeView.ts): the box they type in shows whole and its words can be read,
// and Escape goes back to where the person was looking from.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ShapeId } from "../src/model";
import type { Viewport } from "../src/tools";
import { nameSpot, TYPE_READ, useTypeView, viewToType, type TypeViewHost } from "../src/typeView";
import { EDITOR_MARGIN } from "../src/usePointerInput";

const W = 800, H = 600, HOME: Viewport = { x: 0, y: 0, zoom: 1 };
const note = (x: number, y: number) => ({ x, y, w: 160, h: 160 });
const seen = (b: { x: number; y: number; w: number; h: number }, v: Viewport) => ({ left: (b.x - v.x) * v.zoom, top: (b.y - v.y) * v.zoom, right: (b.x + b.w - v.x) * v.zoom, bottom: (b.y + b.h - v.y) * v.zoom });

describe("the view to type from", () => {
  it("is the one there is when the box shows and its words can be read", () => {
    expect(viewToType(note(20, 20), 16, HOME, W, H)).toBeNull();
    expect(viewToType(note(20, 20), 16, { ...HOME, zoom: 0.6 }, W, H)).toBeNull();
    expect(viewToType(note(2000, 20), 16, HOME, 0, 0)).toBeNull();
  });

  it("moves over by as little as it takes for a box cut by an edge", () => {
    expect(viewToType(note(700, 20), 16, HOME, W, H)).toEqual({ x: 60 + EDITOR_MARGIN, y: 0, zoom: 1 });
    expect(viewToType(note(20, -100), 16, HOME, W, H)).toEqual({ x: 0, y: -100 - EDITOR_MARGIN, zoom: 1 });
  });

  it("leaves a box larger than the board on screen where it is while a good part of it shows", () => {
    expect(viewToType({ x: -200, y: -200, w: 3000, h: 3000 }, 16, HOME, W, H)).toBeNull();
    expect(viewToType({ x: 700, y: 0, w: 3000, h: 100 }, 16, HOME, W, H)?.x).toBe(700 - EDITOR_MARGIN);
  });

  it("comes close to words too small to read, to the size they can be read at, with the box where it was and in sight", () => {
    const far: Viewport = { x: -1000, y: -1000, zoom: 0.25 };
    const middle = viewToType(note(500, 100), 16, far, W, H);
    expect(middle?.zoom).toBe(TYPE_READ / 16);
    const at = seen(note(500, 100), middle ?? HOME);
    expect((at.left + at.right) / 2).toBeCloseTo((580 + 1000) * 0.25);
    expect((at.top + at.bottom) / 2).toBeCloseTo((180 + 1000) * 0.25);
    const corner = seen(note(2040, 1240), viewToType(note(2040, 1240), 16, far, W, H) ?? HOME);
    expect(corner.right).toBeCloseTo(W - EDITOR_MARGIN);
    expect(corner.bottom).toBeCloseTo(H - EDITOR_MARGIN);
    // Large words are read from further away.
    expect(viewToType(note(500, 100), 24, { ...far, zoom: 0.4 }, W, H)).toBeNull();
  });

  it("keeps the box clear of the small map in the corner, by the shorter way", () => {
    const map = { x: 620, y: 470, w: 170, h: 120 };
    expect(viewToType(note(20, 420), 16, HOME, W, H, map)).toBeNull();
    // Up from under it, then off to the side of it.
    expect(viewToType(note(630, 420), 16, HOME, W, H, map)).toEqual({ x: 0, y: 420 + 160 - 470 + EDITOR_MARGIN, zoom: 1 });
    expect(viewToType(note(480, 420), 16, HOME, W, H, map)).toEqual({ x: 480 + 160 - 620 + EDITOR_MARGIN, y: 0, zoom: 1 });
  });

  it("only ever moves over for a frame's name, which is as large from anywhere", () => {
    const far: Viewport = { x: 0, y: 0, zoom: 0.2 };
    const there = nameSpot({ x: 100, y: 500, w: 900, h: 600 }, far.zoom), above = nameSpot({ x: 100, y: 10, w: 900, h: 600 }, far.zoom);
    expect(viewToType(there.box, there.px, far, W, H)).toBeNull();
    expect(viewToType(above.box, above.px, far, W, H)?.zoom).toBe(0.2);
  });
});

describe("while typing", () => {
  const A = "a:1" as ShapeId, B = "a:2" as ShapeId, FAR: Viewport = { x: -1000, y: -1000, zoom: 0.25 };
  let el: HTMLElement, went: Viewport[], stage: HTMLElement;
  const vpRef = { current: HOME }, boxes: Record<string, ReturnType<typeof note>> = { [A]: note(500, 100), [B]: note(684, 100) };
  function Probe({ editing }: { editing: ShapeId | null }) {
    const host: TypeViewHost = {
      editing, vpRef, stageRef: { current: stage }, setViewport: (v) => { vpRef.current = v; },
      at: () => (editing ? { box: boxes[editing] ?? note(0, 0), px: 16 } : null), easeTo: (v) => { vpRef.current = { ...v }; went.push(v); },
    };
    useTypeView(host);
    return <textarea class="text-edit" />;
  }
  const type = (editing: ShapeId | null) => act(() => { render(<Probe editing={editing} />, el); });
  beforeEach(() => {
    stage = document.createElement("div");
    Object.defineProperty(stage, "clientWidth", { value: W });
    Object.defineProperty(stage, "clientHeight", { value: H });
    el = document.createElement("div"); document.body.append(el); vpRef.current = FAR; went = []; type(null);
  });
  afterEach(() => { act(() => { render(null, el); }); el.remove(); });

  it("comes close, and goes back once done", () => {
    type(A);
    expect(vpRef.current.zoom).toBe(TYPE_READ / 16);
    type(null);
    expect(vpRef.current).toEqual(FAR);
  });

  it("goes back from the last of several notes typed one after another", () => {
    type(A);
    type(B);
    expect(vpRef.current.zoom).toBe(TYPE_READ / 16);
    type(null);
    expect(vpRef.current).toEqual(FAR);
  });

  it("stays once the person pressed the board or moved the view, and a press in the words is neither", () => {
    type(A);
    el.querySelector("textarea")?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    type(null);
    expect(vpRef.current).toEqual(FAR);
    type(A);
    const close = vpRef.current;
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    type(null);
    expect(vpRef.current).toBe(close);
    vpRef.current = FAR;
    type(A);
    const moved = { ...vpRef.current, x: 5 };
    vpRef.current = moved;
    type(null);
    expect(vpRef.current).toBe(moved);
  });

  it("moves the view, never the board's own box, as the words grow past its edge, and still goes back from there", () => {
    type(A);
    const { y, zoom } = vpRef.current;
    stage.scrollTop = 35;
    stage.dispatchEvent(new Event("scroll"));
    expect(stage.scrollTop).toBe(0);
    expect(vpRef.current.y).toBeCloseTo(y + 35 / zoom);
    type(null);
    expect(vpRef.current).toEqual(FAR);
  });

  it("does not go back from a board that only moved over a little", () => {
    vpRef.current = { x: 0, y: 0, zoom: 1 };
    boxes[A] = note(700, 20);
    type(A);
    const over = vpRef.current;
    expect(over.x).toBe(60 + EDITOR_MARGIN);
    type(null);
    expect(vpRef.current).toBe(over);
    boxes[A] = note(500, 100);
  });
});
