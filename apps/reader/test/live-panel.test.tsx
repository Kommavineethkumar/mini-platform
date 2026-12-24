// @vitest-environment happy-dom
// The panel keeps still when something arrives by itself, and "New" goes once it has been seen.
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SEEN_MS, useSeen, useSteady } from "../src/live/panelHooks";

const must = <T,>(v: T | null | undefined): T => {
  if (v == null) throw new Error("not on screen");
  return v;
};
const host = document.createElement("div");
const ROW = 40;
beforeEach(() => { document.body.append(host); });
afterEach(async () => { await act(() => render(null, host)); host.remove(); vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function List({ ids }: { ids: string[] }) {
  const body = useRef<HTMLDivElement>(null);
  useSteady(body, ids.join());
  return <div class="body" ref={body}>{ids.map((id) => <p key={id} data-news={id}><input aria-label={id} /></p>)}</div>;
}
const body = () => must(host.querySelector<HTMLElement>(".body"));
/** A layout: rows of one height in a box that scrolls. */
function layout() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this === body()) return new DOMRect(0, 0, 300, 100);
    const row = this.closest("p");
    return new DOMRect(0, row ? [...body().children].indexOf(row) * ROW - body().scrollTop : 0, 300, ROW);
  });
}
const show = (ids: string[]) => act(() => render(<List ids={ids} />, host));

it("keeps the first row in view where it is when rows come in above it", async () => {
  layout();
  await show(["a", "b", "c", "d"]);
  body().scrollTop = 90; // c is the first in view, a little cut
  await show(["new", "a", "b", "c", "d"]);
  expect(body().scrollTop).toBe(90 + ROW);
  await show(["new", "a", "b", "c", "d", "later"]);
  expect(body().scrollTop).toBe(90 + ROW);
});

it("keeps the field in use where it is, and leaves the panel alone at its top", async () => {
  layout();
  await show(["a", "b"]);
  await show(["new", "a", "b"]);
  expect(body().scrollTop).toBe(0);
  must(host.querySelector<HTMLInputElement>('[aria-label="b"]')).focus();
  await show(["newer", "new", "a", "b"]);
  expect(body().scrollTop).toBe(ROW);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("b");
});

it("counts a comment as seen after a moment on screen in a window in use, not before", async () => {
  vi.useFakeTimers();
  let report: (rows: Partial<IntersectionObserverEntry>[]) => void = () => {};
  const watched: string[] = [];
  vi.stubGlobal("IntersectionObserver", class {
    constructor(cb: typeof report) { report = cb; }
    observe(el: HTMLElement) { watched.push(el.dataset.news ?? ""); }
    disconnect() {}
  });
  const seen = vi.fn(), focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  const fresh = new Set(["a", "b"]);
  function Panel() {
    const root = useRef<HTMLDivElement>(null);
    useSeen(root, fresh, seen);
    return <div class="body" ref={root}><p data-news="a" /><p data-news="b" /><p data-news="old" /></div>;
  }
  await act(() => render(<Panel />, host));
  expect(watched).toEqual(["a", "b"]);
  const target = must(host.querySelector("p"));
  report([{ target, isIntersecting: true, intersectionRatio: 1 }]);
  await vi.advanceTimersByTimeAsync(SEEN_MS * 3);
  expect(seen).not.toHaveBeenCalled(); // another window is in front
  focus.mockReturnValue(true);
  await vi.advanceTimersByTimeAsync(SEEN_MS);
  expect(seen).toHaveBeenCalledWith(["a"]);
});
