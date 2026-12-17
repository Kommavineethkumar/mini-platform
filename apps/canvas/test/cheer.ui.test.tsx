// @vitest-environment happy-dom
// Quick reactions (Labs, cheer.ts and CheerLayer.tsx): the switch, what travels in presence, the keys of the row, and that each
// reaction rises once and is gone.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabPeer } from "@mini/types";
import { CHEERS, cheerKey, cheerLab, liveCheer, newBursts } from "../src/cheer";
import { BURST_MS, CheerBursts, CheerPicker, type BurstHandle, type CheerHandle } from "../src/CheerLayer";
import { liveOf } from "../src/collab";

const peer = (o: Partial<CollabPeer> & { live?: unknown }): CollabPeer => ({ id: "u1", name: "Ana", hue: 2, ...o }) as unknown as CollabPeer;

describe("Quick reactions: rules", () => {
  it("is off unless the setting is exactly true", () => {
    expect(cheerLab(undefined)).toBe(false);
    expect(cheerLab({ labsCheer: 1 })).toBe(false);
    expect(cheerLab({ labsCheer: true })).toBe(true);
  });

  it("travels in presence with the other live parts, and reads back only when well formed", () => {
    expect(liveOf({ cheer: { r: 2, x: 10, y: 20, s: 5 } })).toEqual({ cheer: { r: 2, x: 10, y: 20, s: 5 } });
    expect(liveOf({ cheer: null })).toBeNull();
    expect(liveCheer(peer({ live: { cheer: { r: 2, x: 10, y: 20, s: 5 } } }))).toEqual({ r: 2, x: 10, y: 20, s: 5 });
    expect(liveCheer(peer({ live: { cheer: { r: CHEERS.length, x: 0, y: 0, s: 1 } } }))).toBeNull();
    expect(liveCheer(peer({ live: { cheer: { r: 1.5, x: 0, y: 0, s: 1 } } }))).toBeNull();
    expect(liveCheer(peer({ live: { cheer: { r: 0, x: Number.NaN, y: 0, s: 1 } } }))).toBeNull();
    expect(liveCheer(peer({}))).toBeNull();
  });

  it("picks a reaction with 1 to 6 on the top row or the number pad", () => {
    expect(cheerKey({ key: "1", code: "Digit1" })).toBe(0);
    expect(cheerKey({ key: "6", code: "Numpad6" })).toBe(5);
    expect(cheerKey({ key: "!", code: "Digit1" })).toBe(0);
    expect(cheerKey({ key: "7", code: "Digit7" })).toBeNull();
    expect(cheerKey({ key: "e", code: "KeyE" })).toBeNull();
  });

  it("plays each person's reaction once, and not one already up when the board opened", () => {
    const seen = new Map<string, number>();
    const at = (s: number, r = 0) => [peer({ live: { cheer: { r, x: 1, y: 2, s } } })];
    expect(newBursts(at(1), seen, true)).toEqual([]);
    expect(newBursts(at(1), seen, false)).toEqual([]);
    expect(newBursts(at(2, 3), seen, false)).toEqual([{ key: "u1:2", who: "Ana", hue: 2, r: 3, x: 1, y: 2 }]);
    expect(newBursts(at(2, 3), seen, false)).toEqual([]);
    // Taken down, then a new one: it plays.
    expect(newBursts([peer({})], seen, false)).toEqual([]);
    expect(newBursts(at(3), seen, false)).toHaveLength(1);
  });
});

describe("Quick reactions: on screen", () => {
  let root: HTMLDivElement, canvas: HTMLCanvasElement;
  beforeEach(() => {
    root = document.createElement("div");
    canvas = document.createElement("canvas");
    canvas.tabIndex = 0;
    document.body.append(canvas, root);
  });
  afterEach(() => { render(null, root); root.remove(); canvas.remove(); vi.useRealTimers(); });

  it("opens a row of six at the pointer; a number key sends one and gives the board its focus back", () => {
    const handle: { current: CheerHandle | null } = { current: null }, send = vi.fn();
    act(() => { render(h(CheerPicker, { handle, canvasRef: { current: canvas }, send }), root); });
    expect(root.querySelector(".cheer-picker")).toBeNull();
    act(() => { canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: 40, clientY: 30, bubbles: true })); });
    act(() => { handle.current?.open(); });
    const row = root.querySelector<HTMLElement>(".cheer-picker");
    expect(row?.getAttribute("role")).toBe("toolbar");
    expect(row?.getAttribute("aria-label")).toBe("Quick reactions");
    expect([...(row?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label"))).toEqual(CHEERS.map((c, i) => `${c.label} (${i + 1})`));
    expect(document.activeElement).toBe(row?.querySelector("button"));
    act(() => { row?.dispatchEvent(new KeyboardEvent("keydown", { key: "3", code: "Digit3", bubbles: true, cancelable: true })); });
    expect(send).toHaveBeenCalledWith(2, { x: 40, y: 30 });
    expect(root.querySelector(".cheer-picker")).toBeNull();
    expect(document.activeElement).toBe(canvas);
  });

  it("moves along the row with the arrow keys, and closes on Escape or a press elsewhere without sending", () => {
    const handle: { current: CheerHandle | null } = { current: null }, send = vi.fn();
    act(() => { render(h(CheerPicker, { handle, canvasRef: { current: canvas }, send }), root); });
    act(() => { handle.current?.open(); });
    const buttons = () => [...root.querySelectorAll<HTMLButtonElement>(".cheer-pick")];
    act(() => { buttons()[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(buttons()[5]);
    act(() => { buttons()[5]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(root.querySelector(".cheer-picker")).toBeNull();
    act(() => { handle.current?.open(); });
    act(() => { document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
    expect(root.querySelector(".cheer-picker")).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it("updates the live region for a fresh identical reaction, but not for repeated presence", () => {
    vi.useFakeTimers();
    const handle: { current: BurstHandle | null } = { current: null };
    const draw = (peers: CollabPeer[]) => act(() => { render(h(CheerBursts, { peers, vp: { x: 0, y: 0, zoom: 1 }, handle }), root); });
    const ana = (s: number) => peer({ live: { cheer: { r: 0, x: 15, y: 40, s } } });
    draw([]);
    draw([ana(7)]);
    const status = root.querySelector('[role="status"]');
    if (!status?.firstChild) throw new Error("Missing the live announcement");
    const first = status.firstChild;
    expect(status.textContent).toBe("Ana: Agree");
    draw([ana(7)]);
    expect(root.querySelectorAll(".cheer-burst")).toHaveLength(1);
    expect(status.firstChild).toBe(first);

    draw([ana(8)]);
    expect(root.querySelectorAll(".cheer-burst")).toHaveLength(2);
    // The live region is stable; its current announcement is new even though the spoken words are identical.
    expect(root.querySelector('[role="status"]')).toBe(status);
    expect(status.textContent).toBe("Ana: Agree");
    expect(status.firstChild).not.toBe(first);
    const next = status.firstChild;
    draw([ana(8)]);
    expect(status.firstChild).toBe(next);
    expect(root.querySelectorAll(".cheer-burst")).toHaveLength(2);

    draw([ana(8), peer({ id: "u2", name: "Ben", live: { cheer: { r: 5, x: 25, y: 50, s: 1 } } })]);
    expect(status.textContent).toBe("Ben: Question");
    expect(root.querySelectorAll(".cheer-burst")).toHaveLength(3);
  });

  it("rises from where it was sent, says who reacted, and is gone once it has faded", () => {
    vi.useFakeTimers();
    const handle: { current: BurstHandle | null } = { current: null };
    const draw = (peers: CollabPeer[]) => act(() => { render(h(CheerBursts, { peers, vp: { x: 0, y: 0, zoom: 2 }, handle }), root); });
    draw([]);
    draw([peer({ live: { cheer: { r: 2, x: 10, y: 20, s: 7 } } })]);
    const b = root.querySelector<HTMLElement>(".cheer-burst");
    expect(b?.textContent).toBe(CHEERS[2]?.glyph);
    expect([b?.style.left, b?.style.top]).toEqual(["20px", "40px"]);
    expect(b?.getAttribute("aria-hidden")).toBe("true");
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Ana: Celebrate");
    act(() => { handle.current?.play({ key: "me:1", who: "You", hue: 0, r: 0, x: 0, y: 0 }); });
    expect(root.querySelectorAll(".cheer-burst")).toHaveLength(2);
    act(() => { vi.advanceTimersByTime(BURST_MS + 1); });
    expect(root.querySelectorAll(".cheer-burst")).toHaveLength(0);
  });
});
