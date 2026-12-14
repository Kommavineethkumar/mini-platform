// @vitest-environment happy-dom
// The side column's one header row: its empty part drags the pane, relayed to the shell (src/ui/planeDrag.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import { isDragPress, PLANE_DRAG, relayPlaneDrag } from "../src/ui/planeDrag";

/** The value, or the test fails here saying it was missing. */
function must<T>(value: T | null | undefined, what = "value"): T {
  if (value === null || value === undefined) throw new Error(`Missing: ${what}`);
  return value;
}

function row(): { head: HTMLElement; button: HTMLButtonElement; gap: HTMLElement } {
  document.body.innerHTML = `<header><button type="button"><svg><path></path></svg></button><span class="gap"></span></header>`;
  const head = must(document.querySelector("header"), "header");
  return { head, button: must(head.querySelector("button"), "button"), gap: must(head.querySelector<HTMLElement>(".gap"), "gap") };
}

function pointer(type: string, at: { x?: number; y?: number; sx: number; sy: number; id?: number; button?: number }): PointerEvent {
  return new PointerEvent(type, { bubbles: true, cancelable: true, button: at.button ?? 0, isPrimary: true, pointerId: at.id ?? 1, clientX: at.x ?? 0, clientY: at.y ?? 0, screenX: at.sx, screenY: at.sy });
}

/** A pointerdown dispatched on `target`, relayed by the row's handler; returns what was posted. */
function press(head: HTMLElement, target: Element, at: Parameters<typeof pointer>[1]) {
  const post = vi.fn();
  head.addEventListener("pointerdown", (e) => relayPlaneDrag(e, head, post), { once: true });
  target.dispatchEvent(pointer("pointerdown", at));
  return post;
}

afterEach(() => { document.body.innerHTML = ""; });

describe("isDragPress", () => {
  it("takes the primary button on the row's empty part, never on its controls", () => {
    const { head, button, gap } = row();
    expect(isDragPress({ button: 0, isPrimary: true }, gap, head)).toBe(true);
    expect(isDragPress({ button: 0, isPrimary: true }, head, head)).toBe(true);
    expect(isDragPress({ button: 0, isPrimary: true }, button.querySelector("path"), head)).toBe(false);
    expect(isDragPress({ button: 2, isPrimary: true }, gap, head)).toBe(false);
    expect(isDragPress({ button: 0, isPrimary: false }, gap, head)).toBe(false);
    expect(isDragPress({ button: 0, isPrimary: true }, document.body, head)).toBe(false);
  });
});

describe("relayPlaneDrag", () => {
  it("relays start, moves and the release, then stops listening", () => {
    const { head, gap } = row();
    const post = press(head, gap, { x: 40, y: 12, sx: 1000, sy: 500 });
    expect(post).toHaveBeenLastCalledWith({ type: PLANE_DRAG, phase: "start", x: 40, y: 12, sx: 1000, sy: 500 });
    head.dispatchEvent(pointer("pointermove", { sx: 990, sy: 505 }));
    head.dispatchEvent(pointer("pointermove", { sx: 980, sy: 505, id: 2 }));
    expect(post).toHaveBeenLastCalledWith({ type: PLANE_DRAG, phase: "move", sx: 990, sy: 505 });
    head.dispatchEvent(pointer("pointerup", { sx: 900, sy: 510 }));
    expect(post).toHaveBeenLastCalledWith({ type: PLANE_DRAG, phase: "end", sx: 900, sy: 510 });
    head.dispatchEvent(pointer("pointermove", { sx: 1, sy: 1 }));
    expect(post).toHaveBeenCalledTimes(3);
  });
  it("cancels on Escape and on a cancelled pointer, at the last point", () => {
    const { head, gap } = row();
    const post = press(head, gap, { sx: 10, sy: 10 });
    head.dispatchEvent(pointer("pointermove", { sx: 30, sy: 40 }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(post).toHaveBeenLastCalledWith({ type: PLANE_DRAG, phase: "cancel", sx: 30, sy: 40 });
    head.dispatchEvent(pointer("pointerup", { sx: 0, sy: 0 }));
    expect(post).toHaveBeenCalledTimes(3);
    const again = press(head, gap, { sx: 10, sy: 10 });
    head.dispatchEvent(pointer("pointercancel", { sx: 0, sy: 0 }));
    expect(again).toHaveBeenLastCalledWith({ type: PLANE_DRAG, phase: "cancel", sx: 10, sy: 10 });
  });
  it("leaves presses on the row's buttons alone", () => {
    const { head, button } = row();
    const post = press(head, button, { sx: 10, sy: 10 });
    expect(post).not.toHaveBeenCalled();
  });
});
