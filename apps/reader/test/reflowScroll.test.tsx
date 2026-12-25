// @vitest-environment happy-dom
// useReflowScroll holds a jump's target in place while the layout settles. happy-dom has no layout, no
// content-visibility and no real ResizeObserver, so the target's position, the size notifications and the frames are
// driven by hand: the test moves the target the way a section shrinking above it would, then delivers what Chrome would.
// reflowPageAt reads the page from the same positions, after a placement: one line places a jump and names its page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { READING_LINE, reflowPageAt, scrollWithin, useReflowScroll } from "../src/Reflow";

const host = document.createElement("div");
document.body.append(host);

let observers: FakeObserver[] = [];
class FakeObserver {
  targets: Element[] = [];
  constructor(readonly cb: () => void) { observers.push(this); }
  observe(t: Element) { this.targets.push(t); }
  disconnect() { this.targets = []; }
  unobserve() {}
}
/** A size change of the reading view, delivered to every observer still watching it. */
const resize = () => { for (const o of observers) if (o.targets.length) o.cb(); };
const watching = () => observers.some((o) => o.targets.length > 0);

let frameQueue = new Map<number, FrameRequestCallback>();
let nextFrame = 1;
const frame = () => { const due = [...frameQueue.values()]; frameQueue = new Map(); for (const f of due) f(performance.now()); };
const frames = (n: number) => { for (let i = 0; i < n; i++) frame(); };

/** Document positions of the sections and blocks; a client top is the position less the scroll position. */
const at: Record<string, number> = {};
let scroller: HTMLElement;
const blockRef = { current: null as string | null };

type PaneProps = { enabled?: boolean; seq: number; page: number; missing?: string };
/** Three sections, each holding one block `b<page>`; `missing` names a block not rendered (yet). */
function Pane({ enabled = true, seq, page, missing }: PaneProps) {
  const ref = { current: null as HTMLElement | null };
  useReflowScroll(ref, enabled, seq, page, blockRef);
  return (
    <main ref={(el) => { ref.current = el; if (el) scroller = el; }}>
      <article class="reflow">
        {[150, 151, 230].map((p) => (
          <section class="rpage" data-page={p} key={p}>{missing !== `b${p}` && <p data-block-id={`b${p}`}>text</p>}</section>
        ))}
      </article>
    </main>
  );
}

const show = (props: PaneProps) => act(() => { render(<Pane {...props} />, host); });
/** Where a section (by page number) or a block (by id) sits below the top of the pane. */
const offsetOf = (key: string) => at[key] - scroller.scrollTop;
/** Moves everything by `dy`, as sections shrinking or growing above all of them would. */
const shift = (dy: number) => { for (const k of Object.keys(at)) at[k] += dy; };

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

it("goes to the very top for the first page, so the title above it is not under the toolbar", () => {
  const pane = document.createElement("main");
  pane.innerHTML = '<article class="reflow"><h1 class="rtitle">A title</h1><section class="rpage" data-page="150"></section><section class="rpage" data-page="151"></section></article>';
  scrollWithin(pane, pane.querySelector('[data-page="151"]') as HTMLElement);
  expect(pane.scrollTop).toBe(at["151"] - READING_LINE);
  scrollWithin(pane, pane.querySelector('[data-page="150"]') as HTMLElement);
  expect(pane.scrollTop).toBe(0);
});

afterEach(() => {
  render(null, host);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("useReflowScroll", () => {
  it("re-places the target on a size change that comes after the frames the old placement waited", () => {
    show({ seq: 1, page: 150 });
    expect(offsetOf("150")).toBe(READING_LINE);
    frames(3);
    at[150] -= 13 * 799; // the sections above shrink to their real size, later than any fixed number of frames
    expect(offsetOf("150")).not.toBe(READING_LINE);
    resize();
    expect(offsetOf("150")).toBe(READING_LINE);
  });

  it("honours the jump's block for the whole settle, then stops following size changes", () => {
    blockRef.current = "b151";
    show({ seq: 1, page: 151 });
    expect(offsetOf("b151")).toBe(READING_LINE);
    frames(5);
    shift(-2000);
    resize();
    expect(offsetOf("b151")).toBe(READING_LINE);
    frames(20);
    expect(watching()).toBe(false);
    expect(frameQueue.size).toBe(0);
    shift(-500);
    resize();
    expect(offsetOf("b151")).toBe(READING_LINE - 500); // settled: a later size change is no longer chased
  });

  it("reads the block once: blockRef is null as soon as the jump starts, and a later page jump goes to the page", () => {
    blockRef.current = "b150";
    show({ seq: 1, page: 150 });
    expect(blockRef.current).toBe(null);
    expect(offsetOf("b150")).toBe(READING_LINE);
    show({ seq: 2, page: 230 });
    expect(offsetOf("230")).toBe(READING_LINE);
  });

  it("lands a repeat jump to the same block on the block, even before the first hold settles", () => {
    blockRef.current = "b151";
    show({ seq: 1, page: 151 });
    frames(3);
    blockRef.current = "b151";
    show({ seq: 2, page: 151 });
    expect(offsetOf("b151")).toBe(READING_LINE);
    shift(-700);
    resize();
    expect(offsetOf("b151")).toBe(READING_LINE);
  });

  it("drops a block set while disabled when the next jump is to another page", () => {
    show({ enabled: false, seq: 1, page: 150 });
    blockRef.current = "b230"; // a search hit taken in the page view
    show({ enabled: true, seq: 2, page: 150 }); // the view switch jumps to the page on screen
    expect(blockRef.current).toBe(null);
    expect(offsetOf("150")).toBe(READING_LINE);
    shift(-300);
    resize();
    expect(offsetOf("150")).toBe(READING_LINE);
  });

  it("honours a block set while disabled when the next jump is to the block's own page", () => {
    show({ enabled: false, seq: 1, page: 150 });
    blockRef.current = "b151";
    show({ enabled: true, seq: 2, page: 151 });
    expect(blockRef.current).toBe(null);
    expect(offsetOf("b151")).toBe(READING_LINE);
  });

  it("goes to the page until the block is rendered, then to the block", () => {
    blockRef.current = "b151";
    show({ seq: 1, page: 151, missing: "b151" });
    expect(offsetOf("151")).toBe(READING_LINE);
    show({ seq: 1, page: 151 }); // the reading model arrives during the hold
    resize();
    expect(offsetOf("b151")).toBe(READING_LINE);
  });

  it.each(["wheel", "touchstart", "pointerdown"])("lets go for good once the person scrolls (%s)", (type) => {
    show({ seq: 1, page: 150 });
    scroller.dispatchEvent(new Event(type));
    const left = scroller.scrollTop;
    shift(-5000);
    resize();
    frames(20);
    expect(scroller.scrollTop).toBe(left);
  });

  it("lets go on a key that scrolls the pane, not on one that does not", () => {
    show({ seq: 1, page: 150 });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "t" }));
    at[150] -= 100;
    resize();
    expect(offsetOf("150")).toBe(READING_LINE);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown" }));
    at[150] -= 100;
    resize();
    expect(offsetOf("150")).toBe(-16);
  });

  it.each(["Home", "End", " "])("keeps a Find jump anchored when %j is typed in its input", key => {
    const input = document.createElement("input");
    input.setAttribute("aria-label", "Find in PDF");
    document.body.append(input);
    try {
      input.focus();
      blockRef.current = "b151";
      show({ seq: 1, page: 151 });
      expect(offsetOf("b151")).toBe(READING_LINE);
      input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      shift(-300);
      resize();
      expect(offsetOf("b151")).toBe(READING_LINE);
      expect(watching()).toBe(true);
    } finally { input.remove(); }
  });

  it("does not treat a composition key as a manual scroll", () => {
    show({ seq: 1, page: 151 });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", isComposing: true }));
    shift(-300);
    resize();
    expect(offsetOf("151")).toBe(READING_LINE);
  });

  it("lets go when focus moves inside the article, not when the pane itself takes focus", () => {
    show({ seq: 1, page: 150 });
    scroller.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    at[150] -= 100;
    resize();
    expect(offsetOf("150")).toBe(READING_LINE);
    scroller.querySelector('[data-block-id="b230"]')!.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    at[150] -= 100;
    resize();
    expect(offsetOf("150")).toBe(-16);
  });

  it("lets go after 60 frames from the jump even if the size never goes quiet", () => {
    show({ seq: 1, page: 150 });
    for (let i = 0; i < 59; i++) { at[150] -= 1; resize(); frame(); }
    expect(watching()).toBe(true);
    expect(offsetOf("150")).toBe(READING_LINE);
    at[150] -= 1;
    resize();
    frame(); // the 60th frame from the jump
    expect(watching()).toBe(false);
    expect(frameQueue.size).toBe(0);
    at[150] -= 100;
    resize();
    expect(offsetOf("150")).toBe(-16);
  });

  it("keeps the jump's page while the pane reports others, and a new jump replaces the hold", () => {
    show({ seq: 1, page: 150 });
    show({ seq: 1, page: 166 }); // the pane reported another page mid-settle
    at[150] -= 400;
    resize();
    expect(offsetOf("150")).toBe(READING_LINE);
    blockRef.current = "b230"; // the next jump names its block before it starts
    show({ seq: 2, page: 230 });
    expect(offsetOf("b230")).toBe(READING_LINE);
    at[150] -= 400;
    resize();
    expect(offsetOf("b230")).toBe(READING_LINE); // only the new jump is held
  });

  it("releases everything and writes nothing once the view goes away or unmounts", () => {
    const watched = ["wheel", "touchstart", "pointerdown", "focusin", "keydown"];
    const spies = (name: "addEventListener" | "removeEventListener") => [vi.spyOn(window, name), vi.spyOn(HTMLElement.prototype, name)];
    const add = spies("addEventListener"), remove = spies("removeEventListener");
    const listeners = (s: typeof add) => s.flatMap((spy) => spy.mock.calls).filter(([t]) => watched.includes(t)).map(([t, f]) => [t, f]);
    const released = () => {
      expect(watching()).toBe(false);
      expect(frameQueue.size).toBe(0);
      expect(listeners(remove)).toEqual(listeners(add));
      const left = scroller.scrollTop;
      shift(-1000);
      resize();
      frames(20);
      expect(scroller.scrollTop).toBe(left);
    };
    show({ seq: 1, page: 150 });
    expect(listeners(add)).toHaveLength(watched.length);
    show({ enabled: false, seq: 1, page: 150 });
    released();
    show({ enabled: true, seq: 2, page: 150 });
    expect(offsetOf("150")).toBe(READING_LINE);
    act(() => { render(null, host); });
    released();
  });
});

describe("reflowPageAt after a placement", () => {
  /** A pane `height` px tall; `scrollTop` then moved by `nudge`, as the browser rounding the written position would. */
  const place = (key: string, height: number, nudge = 0) => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => height);
    show({ enabled: false, seq: 0, page: 150 });
    const target = scroller.querySelector<HTMLElement>(/^b/.test(key) ? `[data-block-id="${key}"]` : `.rpage[data-page="${key}"]`)!;
    scrollWithin(scroller, target);
    scroller.scrollTop += nudge;
  };

  for (const height of [200, 300, 336, 480, 760]) {
    for (const nudge of [0, -0.5, 0.5]) {
      it(`names the placed page in a pane ${height} px tall, scrolled ${nudge} px off`, () => {
        place("151", height, nudge);
        expect(reflowPageAt(scroller)).toBe(151);
      });
      it(`names a placed block's page when the block's top is 10 px above its section's end (pane ${height} px, ${nudge} px off)`, () => {
        at.b150 = at[151] - 10;
        place("b150", height, nudge);
        expect(reflowPageAt(scroller)).toBe(150);
      });
      it(`names a placed block's page when the block's top is 2 px above its section's end (pane ${height} px, ${nudge} px off)`, () => {
        at.b150 = at[151] - 2;
        place("b150", height, nudge);
        expect(reflowPageAt(scroller)).toBe(150);
      });
    }
  }

  it("names the page of a block the hold placed near the end of its section", () => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => 760);
    at.b150 = at[151] - 10;
    blockRef.current = "b150";
    show({ seq: 1, page: 150 });
    expect(reflowPageAt(scroller)).toBe(150);
  });
});
