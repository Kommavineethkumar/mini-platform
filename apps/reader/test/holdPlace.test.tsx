// @vitest-environment happy-dom
// The line being read stays where it is when the words are set anew (useHoldPlace.ts). happy-dom has no layout: the pages have
// the heights the test gives them, a size change is delivered by hand, and so are the frames.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { READING_LINE } from "../src/Reflow";
import { useHoldPlace } from "../src/useHoldPlace";

const host = document.createElement("div");
document.body.append(host);
let observers: { on: Element[]; cb: () => void }[] = [], queue = new Map<number, () => void>(), next = 1;
const frames = (n = 1) => { for (let i = 0; i < n; i++) { const due = [...queue.values()]; queue = new Map(); for (const f of due) f(); } };
const sized = () => { for (const o of observers) if (o.on.length) o.cb(); };

/** Each paragraph's height; there are three pages of two paragraphs. */
let tall = 100, wide = 800;
const top = (n: number) => n * tall;
let pane: HTMLElement;
function Pane({ seq = 1, setting = "19" }: { seq?: number; setting?: string }) {
  const ref = { current: null as HTMLElement | null };
  useHoldPlace(ref, true, seq, "text", setting);
  return (
    <main ref={(el) => { ref.current = el; if (el) pane = el; }}>
      <article class="reflow">{[1, 2, 3].map((p) => <section class="rpage" data-page={p} key={p}><p data-block-id={`b${2 * p - 2}`} /><p data-block-id={`b${2 * p - 1}`} /></section>)}</article>
    </main>
  );
}
const show = (p: { seq?: number; setting?: string } = {}) => act(() => { render(<Pane {...p} />, host); });
const readTo = (y: number) => { pane.scrollTop = y; pane.dispatchEvent(new Event("scroll")); frames(); };
/** How far into the text the reading line is, in paragraphs. */
const line = () => (pane.scrollTop + READING_LINE) / tall;

beforeEach(() => {
  observers = []; queue = new Map(); tall = 100; wide = 800;
  vi.stubGlobal("ResizeObserver", class { o = { on: [] as Element[], cb: () => {} }; constructor(cb: () => void) { this.o.cb = cb; observers.push(this.o); } observe(e: Element) { this.o.on.push(e); } disconnect() { this.o.on = []; } unobserve() {} });
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => { queue.set(next, f); return next++; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { queue.delete(id); });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => wide);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const { page, blockId } = this.dataset, y = page ? top(2 * Number(page) - 2) : blockId ? top(Number(blockId.slice(1))) : 0, h = page ? 2 * tall : tall;
    const t = page || blockId ? y - pane.scrollTop : 0;
    return { top: t, bottom: t + h, height: h, left: 0, right: 0, width: wide, x: 0, y: t, toJSON() {} } as DOMRect;
  });
});
afterEach(async () => { await act(() => { render(null, host); }); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("keeps the line when the pane becomes narrow, also while pages above still change", async () => {
  await show(); frames(12);
  readTo(300);
  const was = line();
  wide = 400; tall = 180; sized();
  expect(line()).toBeCloseTo(was, 1);
  // The scroll that made is not a new place, and a page laid out late does not move it.
  pane.dispatchEvent(new Event("scroll")); frames(3);
  tall = 190; sized();
  expect(line()).toBeCloseTo(was, 1);
  // Once all is still, what changes below is left alone.
  frames(15);
  const settled = pane.scrollTop;
  tall = 200; sized();
  expect(pane.scrollTop).toBe(settled);
});

it("keeps the line when the text size changes", async () => {
  await show(); frames(12);
  readTo(300);
  const was = line();
  tall = 130;
  await show({ setting: "23" });
  expect(line()).toBeCloseTo(was, 1);
});

it("lets go as the person scrolls, and for a jump", async () => {
  await show(); frames(12);
  readTo(300);
  wide = 400; tall = 180; sized();
  pane.dispatchEvent(new Event("wheel"));
  readTo(50); tall = 200; sized();
  expect(pane.scrollTop).toBe(50);
  wide = 500; tall = 150; sized();
  await show({ seq: 2 });
  pane.scrollTop = 700; tall = 160; sized();
  expect(pane.scrollTop).toBe(700);
});
