// @vitest-environment happy-dom
// Circle it in the SDK: while the shell asks (`ink.watch`), a pen stroke in the frame goes to the shell as points only.
// Mouse and touch, a press on a control, the side button and synthetic events are left alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INK_MAX_PTS, inkLeavesAlone, parseInkStroke } from "@mini/types/ink";
import { installInk } from "../src/ink";

type Post = { type: string; payload: Record<string, unknown> };
type Ev = Partial<PointerEvent> & { target?: EventTarget | null };

const setup = () => {
  const posts: Post[] = [];
  const handlers = new Map<string, (e: Event) => void>();
  const doc = {
    defaultView: {
      addEventListener: (t: string, f: (e: Event) => void) => { handlers.set(t, f); },
      removeEventListener: (t: string) => { handlers.delete(t); },
      HTMLTextAreaElement,
    },
    getSelection: () => document.getSelection(),
  } as unknown as Document;
  const stop = installInk({ post: (type, payload) => { posts.push({ type, payload }); } }, doc);
  const fire = (type: string, e: Ev) => {
    let prevented = false;
    const ev = { isTrusted: true, pointerType: "pen", button: 0, pointerId: 1, clientX: 0, clientY: 0, ...e, preventDefault() { prevented = true; } } as unknown as Event;
    handlers.get(type)?.(ev);
    return prevented;
  };
  return { posts, handlers, stop, fire };
};

let para: HTMLParagraphElement;
let btn: HTMLButtonElement;
beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = "<main><p id=p>Line 14</p><button id=b>Save</button><textarea id=t>abc</textarea></main>";
  para = document.getElementById("p") as HTMLParagraphElement;
  btn = document.getElementById("b") as HTMLButtonElement;
});
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ""; });

describe("installInk", () => {
  it("forwards a pen stroke as start, batched moves and end, points only", () => {
    const { posts, fire } = setup();
    expect(fire("pointerdown", { target: para, clientX: 10, clientY: 20 })).toBe(true);
    fire("pointermove", { target: para, clientX: 30, clientY: 20 });
    fire("pointermove", { target: para, clientX: 60, clientY: 21 });
    vi.advanceTimersByTime(20);
    fire("pointerup", { target: para, clientX: 90, clientY: 22 });
    expect(posts).toEqual([
      { type: "ink.stroke", payload: { phase: "start", pts: [[10, 20]] } },
      { type: "ink.stroke", payload: { phase: "move", pts: [[30, 20], [60, 21]] } },
      { type: "ink.stroke", payload: { phase: "end", pts: [[90, 22]] } },
    ]);
    for (const p of posts) expect(Object.keys(p.payload).sort()).toEqual(["phase", "pts"]);
  });

  it("leaves the mouse, a finger, the side button, a script and a control alone", () => {
    const { posts, fire } = setup();
    expect(fire("pointerdown", { target: para, pointerType: "mouse" })).toBe(false);
    expect(fire("pointerdown", { target: para, pointerType: "touch" })).toBe(false);
    expect(fire("pointerdown", { target: para, button: 2 })).toBe(false);
    expect(fire("pointerdown", { target: para, isTrusted: false })).toBe(false);
    expect(fire("pointerdown", { target: btn })).toBe(false);
    expect(posts).toEqual([]);
  });

  it("follows only the pen that came down, and a cancel says so", () => {
    const { posts, fire } = setup();
    fire("pointerdown", { target: para, clientX: 1, clientY: 1 });
    fire("pointermove", { target: para, pointerId: 2, clientX: 50, clientY: 50 });
    fire("pointercancel", { target: para });
    expect(posts.map((p) => p.payload.phase)).toEqual(["start", "cancel"]);
  });

  it("sends a long stroke in messages the shell accepts", () => {
    const { posts, fire } = setup();
    fire("pointerdown", { target: para, clientX: 0, clientY: 0 });
    for (let i = 1; i <= 300; i++) fire("pointermove", { target: para, clientX: i, clientY: i % 7 });
    fire("pointerup", { target: para, clientX: 301, clientY: 0 });
    const pts = posts.flatMap((p) => p.payload.pts as unknown[]);
    expect(pts.length).toBe(302);
    for (const p of posts) {
      expect((p.payload.pts as unknown[]).length).toBeLessThanOrEqual(INK_MAX_PTS);
      expect(parseInkStroke(p.payload)).not.toBeNull();
    }
  });

  it("a pen tap that does not move still focuses the field it touched", () => {
    const { posts, fire } = setup();
    const ta = document.getElementById("t") as HTMLTextAreaElement;
    fire("pointerdown", { target: ta, clientX: 5, clientY: 5 });
    fire("pointerup", { target: ta, clientX: 6, clientY: 5 });
    expect(document.activeElement).toBe(ta);
    expect(posts.map((p) => p.payload.phase)).toEqual(["start", "end"]);
  });

  it("stops listening when stopped, and says a stroke in flight was cancelled", () => {
    const { posts, fire, stop, handlers } = setup();
    fire("pointerdown", { target: para });
    stop();
    expect(posts.map((p) => p.payload.phase)).toEqual(["start", "cancel"]);
    expect(handlers.size).toBe(0);
  });
});

describe("parseInkStroke", () => {
  it("takes points only, finite and within range", () => {
    expect(parseInkStroke({ phase: "move", pts: [[1, 2], [3.5, -4]] })).toEqual({ type: "ink.stroke", phase: "move", pts: [[1, 2], [3.5, -4]] });
    expect(parseInkStroke({ phase: "end", pts: [] })).toEqual({ type: "ink.stroke", phase: "end", pts: [] });
    expect(parseInkStroke({ phase: "start", pts: [] })).toBeNull();
    expect(parseInkStroke({ phase: "draw", pts: [[1, 2]] })).toBeNull();
    expect(parseInkStroke({ phase: "move", pts: [[1, Number.NaN]] })).toBeNull();
    expect(parseInkStroke({ phase: "move", pts: [[1, 2, 3]] })).toBeNull();
    expect(parseInkStroke({ phase: "move", pts: [[1e9, 2]] })).toBeNull();
    expect(parseInkStroke({ phase: "move", pts: Array.from({ length: INK_MAX_PTS + 1 }, () => [0, 0]) })).toBeNull();
    expect(parseInkStroke({ phase: "move", pts: "1,2" })).toBeNull();
  });

  it("leaves controls to the app, not text", () => {
    expect(inkLeavesAlone(btn)).toBe(true);
    expect(inkLeavesAlone(para)).toBe(false);
    expect(inkLeavesAlone(document.getElementById("t"))).toBe(false);
    expect(inkLeavesAlone(null)).toBe(false);
  });
});
