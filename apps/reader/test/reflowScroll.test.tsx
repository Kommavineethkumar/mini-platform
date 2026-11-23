// @vitest-environment happy-dom
// useReflowScroll holds a jump's target in place while the layout settles. happy-dom has no layout, no
// content-visibility and no real ResizeObserver, so the target's position, the size notifications and the frames are
// driven by hand: the test moves the target the way a section shrinking above it would, then delivers what Chrome would.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { useReflowScroll } from "../src/Reflow";

const host = document.createElement("div");
document.body.append(host);

let observers: FakeObserver[] = [];
class FakeObserver {
  targets: Element[] = [];
  constructor(private cb: () => void) { observers.push(this); }
  observe(t: Element) { this.targets.push(t); }
  disconnect() { this.targets = []; }
  unobserve() {}
}
/** A size change of the reading view, delivered to every observer still watching it. */
const resize = () => { for (const o of observers) if (o.targets.length) (o as unknown as { cb: () => void }).cb(); };

let frameQueue = new Map<number, FrameRequestCallback>();
let nextFrame = 1;
const frame = () => { const due = [...frameQueue.values()]; frameQueue = new Map(); for (const f of due) f(performance.now()); };
const frames = (n: number) => { for (let i = 0; i < n; i++) frame(); };

/** Document positions of the sections; a section's client top is its position less the scroll position. */
const at: Record<string, number> = {};
let scroller: HTMLElement;
const blockRef = { current: null as string | null };

function Pane({ enabled = true, seq, page }: { enabled?: boolean; seq: number; page: number }) {
  const ref = { current: null as HTMLElement | null };
  useReflowScroll(ref, enabled, seq, page, blockRef);
  return (
    <main ref={(el) => { ref.current = el; if (el) scroller = el; }}>
      <article class="reflow">
        {[150, 151, 230].map((p) => <section class="rpage" data-page={p} key={p}><p data-block-id={`b${p}`}>text</p></section>)}
      </article>
    </main>
  );
}

const show = (props: { enabled?: boolean; seq: number; page: number }) => act(() => { render(<Pane {...props} />, host); });

beforeEach(() => {
  observers = [];
  frameQueue = new Map();
  blockRef.current = null;
  Object.assign(at, { 150: 120000, 151: 120900, 230: 190000, b150: 120000, b151: 120950, b230: 190000 });
  vi.stubGlobal("ResizeObserver", FakeObserver);
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => { frameQueue.set(nextFrame, f); return nextFrame++; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frameQueue.delete(id); });
  let top = 0;
  const rect = (y: number) => ({ top: y, bottom: y, left: 0, right: 0, width: 0, height: 0, x: 0, y, toJSON() {} }) as DOMRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.tagName === "MAIN") return rect(0);
    const key = this.dataset.page ?? this.dataset.blockId ?? "";
    return rect((at[key] ?? 0) - top);
  });
  vi.spyOn(HTMLElement.prototype, "scrollTop", "get").mockImplementation(() => top);
  vi.spyOn(HTMLElement.prototype, "scrollTop", "set").mockImplementation((v: number) => { top = v; });
});

afterEach(() => {
  render(null, host);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Where the page's section sits below the top of the pane. */
const offsetOf = (key: string) => at[key]! - scroller.scrollTop;

describe("useReflowScroll", () => {
  it("re-places the target on a size change that comes after the frames the old placement waited", () => {
    show({ seq: 1, page: 150 });
    expect(offsetOf("150")).toBe(84);
    frames(3);
    at[150] -= 13 * 799; // the sections above shrink to their real size, later than any fixed number of frames
    expect(offsetOf("150")).not.toBe(84);
    resize();
    expect(offsetOf("150")).toBe(84);
  });

  it("honours a named block for the whole settle and clears it when the layout has been quiet", () => {
    blockRef.current = "b151";
    show({ seq: 1, page: 151 });
    expect(offsetOf("b151")).toBe(84);
    frames(5);
    at.b151 -= 2000;
    resize();
    expect(offsetOf("b151")).toBe(84);
    expect(blockRef.current).toBe("b151");
    frames(20);
    expect(blockRef.current).toBe(null);
    expect(observers.every((o) => o.targets.length === 0)).toBe(true);
    expect(frameQueue.size).toBe(0);
    at.b151 -= 500;
    resize();
    expect(offsetOf("b151")).toBe(84 - 500); // settled: a later size change is no longer chased
  });

  it.each(["wheel", "touchstart", "pointerdown"])("lets go for good once the person scrolls (%s)", (type) => {
    blockRef.current = "b150";
    show({ seq: 1, page: 150 });
    scroller.dispatchEvent(new Event(type));
    expect(blockRef.current).toBe(null);
    const left = scroller.scrollTop;
    at[150] -= 5000;
    at.b150 -= 5000;
    resize();
    frames(20);
    expect(scroller.scrollTop).toBe(left);
  });

  it("lets go on a key that scrolls the pane, not on one that does not", () => {
    show({ seq: 1, page: 150 });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "t" }));
    at[150] -= 100;
    resize();
    expect(offsetOf("150")).toBe(84);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown" }));
    at[150] -= 100;
    resize();
    expect(offsetOf("150")).toBe(-16);
  });

  it("keeps the jump's page while the pane reports others, and a new jump replaces the hold", () => {
    show({ seq: 1, page: 150 });
    show({ seq: 1, page: 166 }); // the pane reported another page mid-settle
    at[150] -= 400;
    resize();
    expect(offsetOf("150")).toBe(84);
    blockRef.current = "b230"; // the next jump names its block before it starts
    show({ seq: 2, page: 230 });
    expect(blockRef.current).toBe("b230");
    expect(offsetOf("b230")).toBe(84);
    at[150] -= 400;
    resize();
    expect(offsetOf("b230")).toBe(84); // only the new jump is held
  });

  it("does not hand a replaced jump's block to a later page jump", () => {
    blockRef.current = "b150";
    show({ seq: 1, page: 150 });
    show({ seq: 2, page: 230 });
    expect(blockRef.current).toBe(null);
    expect(offsetOf("230")).toBe(84);
  });

  it("releases everything and writes nothing once the view goes away or unmounts", () => {
    const watched = ["wheel", "touchstart", "pointerdown", "keydown"];
    const spies = (name: "addEventListener" | "removeEventListener") => [vi.spyOn(window, name), vi.spyOn(HTMLElement.prototype, name)];
    const add = spies("addEventListener"), remove = spies("removeEventListener");
    const listeners = (s: typeof add) => s.flatMap((spy) => spy.mock.calls).filter(([t]) => watched.includes(t)).map(([t, f]) => [t, f]);
    const released = () => {
      expect(observers.every((o) => o.targets.length === 0)).toBe(true);
      expect(frameQueue.size).toBe(0);
      expect(listeners(remove)).toEqual(listeners(add));
      const left = scroller.scrollTop;
      at[150] -= 1000;
      resize();
      frames(20);
      expect(scroller.scrollTop).toBe(left);
    };
    show({ seq: 1, page: 150 });
    expect(listeners(add)).toHaveLength(4);
    show({ enabled: false, seq: 1, page: 150 });
    released();
    show({ enabled: true, seq: 2, page: 150 });
    expect(offsetOf("150")).toBe(84);
    act(() => { render(null, host); });
    released();
  });
});
