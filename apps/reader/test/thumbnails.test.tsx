// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { Rotation } from "../src/core";
import type { PdfDocument, PdfPage, PdfViewport } from "../src/pdf";
import { CELL_DEFAULT, MAX_THUMBS, THUMB_W, cellHeight, thumbKey, toRelease, Thumbnails } from "../src/view/Thumbnails";
import { RenderQueue, THUMB_PRIORITY } from "../src/view/renderQueue";

const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

describe("the thumbnail key rule", () => {
  it("moves by one and stops at the ends, jumps to either end, picks with Enter and Space, and leaves other keys", () => {
    expect(thumbKey("ArrowDown", 3, 5)).toEqual({ focus: 4 });
    expect(thumbKey("ArrowDown", 5, 5)).toEqual({ focus: 5 });
    expect(thumbKey("ArrowUp", 3, 5)).toEqual({ focus: 2 });
    expect(thumbKey("ArrowUp", 1, 5)).toEqual({ focus: 1 });
    expect(thumbKey("Home", 3, 5)).toEqual({ focus: 1 });
    expect(thumbKey("End", 3, 5)).toEqual({ focus: 5 });
    expect(thumbKey("Enter", 3, 5)).toEqual({ pick: 3 });
    expect(thumbKey(" ", 3, 5)).toEqual({ pick: 3 });
    for (const key of ["Escape", "ArrowLeft", "ArrowRight", "PageDown", "n", "Tab"]) expect(thumbKey(key, 3, 5), key).toBeNull();
  });
});

describe("the thumbnail release rule", () => {
  const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

  it("releases nothing at or under the cap", () => {
    expect(toRelease(range(1, MAX_THUMBS), new Set(), 1)).toEqual([]);
    expect(toRelease([1, 2, 3], new Set(), 2, 3)).toEqual([]);
  });

  it("over the cap, releases the pictures furthest from the current page until the cap remains", () => {
    expect(toRelease(range(1, 10), new Set(), 8, 7)).toEqual([1, 2, 3]);
    expect(toRelease(range(1, MAX_THUMBS + 2), new Set(), 1)).toEqual([MAX_THUMBS + 2, MAX_THUMBS + 1]);
  });

  it("never releases a near picture, even the furthest, and releases fewer when only near ones remain", () => {
    expect(toRelease(range(1, 10), new Set([1, 2]), 8, 7)).toEqual([3, 4, 5]);
    // Two over the cap, but only page 4 is not near: it alone goes.
    expect(toRelease(range(1, 4), new Set([1, 2, 3]), 4, 2)).toEqual([4]);
    expect(toRelease(range(1, 4), new Set([1, 2, 3, 4]), 4, 2)).toEqual([]);
  });

  it("between two pictures as far from the current page, releases the earlier page first", () => {
    expect(toRelease([3, 5, 7], new Set(), 5, 2)).toEqual([3]);
    expect(toRelease([7, 5, 3], new Set(), 5, 1)).toEqual([3, 7]);
  });
});

describe("the thumbnail cell", () => {
  it("is 120 px wide and page 1's shape high, clamped to 60-240 px, and 170 px while page 1 is unknown", () => {
    expect(THUMB_W).toBe(120);
    expect(cellHeight({ w: 612, h: 792 })).toBeCloseTo(155.29, 2);
    expect(cellHeight({ w: 792, h: 612 })).toBeCloseTo(92.73, 2);
    expect(cellHeight({ w: 100, h: 1000 })).toBe(240);
    expect(cellHeight({ w: 1000, h: 100 })).toBe(60);
    expect(cellHeight({ w: 120, h: 240 })).toBe(240);
    expect(cellHeight({ w: 240, h: 120 })).toBe(60);
    expect(CELL_DEFAULT).toBe(170);
    expect(cellHeight(null)).toBe(170);
    expect(cellHeight({ w: 0, h: 792 })).toBe(170);
    expect(cellHeight({ w: Number.NaN, h: 792 })).toBe(170);
  });
});

// ---- the component, over a fake document and a real RenderQueue ----------------------------------------------------

/** Stand-in for `IntersectionObserver`, which happy-dom lacks: it records what it was made with and what it observes,
 *  and reports nothing by itself. A test says which items are near with `report`, which calls the callback with one
 *  entry per observed item of those pages, as the real observer does when items cross its margin. */
class FakeIO {
  static all: FakeIO[] = [];
  readonly targets = new Set<Element>();
  disconnected = false;
  constructor(readonly cb: IntersectionObserverCallback, readonly init: IntersectionObserverInit = {}) { FakeIO.all.push(this); }
  observe(el: Element) { this.targets.add(el); }
  unobserve(el: Element) { this.targets.delete(el); }
  disconnect() { this.targets.clear(); this.disconnected = true; }
  takeRecords() { return []; }
  report(pages: number[], isIntersecting: boolean) {
    const entries = [...this.targets]
      .filter((el) => pages.includes(Number((el as HTMLElement).dataset.page)))
      .map((target) => ({ target, isIntersecting }) as IntersectionObserverEntry);
    this.cb(entries, this as unknown as IntersectionObserver);
  }
}

interface Size { w: number; h: number }
interface Draw { page: number; rotation: number; canvas: HTMLCanvasElement; finish(): void; cancelled: boolean }
const LETTER: Size = { w: 612, h: 792 };
const WIDE: Size = { w: 792, h: 612 };

/** A document whose draws finish only when the test says so (or at once with `auto`). A `sticky` draw ignores being
 *  cancelled and can still finish, as a render that was already done would. Broken pages cannot be read. */
function fakeDoc(sizes: Size[], o: { broken?: number[]; auto?: boolean; sticky?: boolean } = {}) {
  const draws: Draw[] = [];
  const asked: number[] = [];
  const pageOf = (n: number, size: Size) => ({
    pageNumber: n, rotate: 0,
    getViewport: ({ scale, rotation = 0 }: { scale: number; rotation?: number }) => {
      const swap = rotation === 90 || rotation === 270;
      return { width: (swap ? size.h : size.w) * scale, height: (swap ? size.w : size.h) * scale, scale, rotation } as PdfViewport;
    },
    render: ({ canvasContext, viewport }: { canvasContext: { canvas: HTMLCanvasElement }; viewport: PdfViewport }) => {
      let resolve!: () => void, reject!: (e: unknown) => void;
      const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
      const draw: Draw = { page: n, rotation: viewport.rotation, canvas: canvasContext.canvas, finish: resolve, cancelled: false };
      draws.push(draw);
      if (o.auto) resolve();
      return { promise, cancel() { draw.cancelled = true; if (!o.sticky) reject({ name: "RenderingCancelledException" }); } };
    },
  }) as unknown as PdfPage;
  const doc = {
    numPages: sizes.length,
    getPage: async (n: number) => {
      asked.push(n);
      if (o.broken?.includes(n)) throw new Error(`page ${n} is broken`);
      return pageOf(n, sizes[n - 1]!);
    },
  } as unknown as PdfDocument;
  return { doc, draws, asked };
}

const host = document.createElement("div");
document.body.append(host);
let queue: RenderQueue;
const onPick = vi.fn();

interface Props { doc: PdfDocument; current?: number; labels?: string[] | null; rotation?: Rotation; gen?: number }
const show = (p: Props) => act(() => {
  render(<Thumbnails doc={p.doc} pages={p.doc.numPages} current={p.current ?? 1} labels={p.labels ?? null} rotation={p.rotation ?? 0}
    queue={queue} gen={p.gen ?? 1} onPick={onPick} />, host);
});
/** Settles the queue, the jobs' awaits and the effects. */
const flush = async () => {
  for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const io = () => must(FakeIO.all[FakeIO.all.length - 1]);
const near = async (pages: number[], on = true) => { await act(() => { io().report(pages, on); }); await flush(); };
const item = (n: number) => host.querySelector<HTMLElement>(`[data-page="${n}"]`)!;
const pic = (n: number) => item(n).querySelector("canvas");
const pics = () => [...host.querySelectorAll<HTMLElement>("[data-page]")].filter((el) => el.querySelector("canvas")).map((el) => Number(el.dataset.page));
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

beforeEach(() => {
  FakeIO.all = [];
  vi.stubGlobal("IntersectionObserver", FakeIO);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) { return { canvas: this } as never; });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  queue = new RenderQueue();
  onPick.mockReset();
});

afterEach(async () => {
  await act(() => { render(null, host); });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Thumbnails", () => {
  it("is a listbox named Pages with one option per page, named and labelled by the page's label", async () => {
    const { doc } = fakeDoc([LETTER, LETTER, LETTER]);
    await show({ doc, labels: ["i", "ii", "iii"], current: 2 });
    const list = host.querySelector("[role=listbox]")!;
    expect(list.getAttribute("aria-label")).toBe("Pages");
    const options = [...list.querySelectorAll("[role=option]")];
    expect(options.map((o) => o.getAttribute("aria-label"))).toEqual(["Page i", "Page ii", "Page iii"]);
    expect(options.map((o) => o.textContent)).toEqual(["i", "ii", "iii"]);
    await show({ doc, current: 2 });
    expect([...list.querySelectorAll("[role=option]")].map((o) => o.getAttribute("aria-label"))).toEqual(["Page 1", "Page 2", "Page 3"]);
  });

  it("gives every item page 1's box, 170 px high until page 1 is read", async () => {
    const { doc } = fakeDoc([LETTER, WIDE, LETTER]);
    await show({ doc });
    const boxH = () => [...host.querySelectorAll<HTMLElement>(".thumb-box")].map((b) => b.style.height);
    expect(boxH()).toEqual(["170px", "170px", "170px"]);
    await flush();
    expect(new Set(boxH()).size).toBe(1);
    expect(parseFloat(boxH()[0]!)).toBeCloseTo(cellHeight(LETTER), 3);
  });

  it("watches its own scroll container with a margin of one container height", async () => {
    const { doc } = fakeDoc([LETTER, LETTER]);
    await show({ doc });
    expect(FakeIO.all).toHaveLength(1);
    expect(io().init).toEqual({ root: host.querySelector("[role=listbox]"), rootMargin: "100% 0px" });
    expect([...io().targets].map((t) => (t as HTMLElement).dataset.page)).toEqual(["1", "2"]);
  });

  it("asks for near pictures only, by distance from the current page, nearest first, sized to the cell", async () => {
    vi.stubGlobal("devicePixelRatio", 3);
    const { doc, draws } = fakeDoc([LETTER, WIDE, LETTER, LETTER, LETTER, LETTER, LETTER]);
    const request = vi.spyOn(queue, "request");
    await show({ doc, current: 3 });
    await flush();
    expect(request).not.toHaveBeenCalled();
    await near([1, 2, 3, 4, 5, 6]);
    expect(Object.fromEntries(request.mock.calls.map(([j]) => [j.key, j.priority]))).toEqual({
      "thumb:1": THUMB_PRIORITY + 2, "thumb:2": THUMB_PRIORITY + 1, "thumb:3": THUMB_PRIORITY,
      "thumb:4": THUMB_PRIORITY + 1, "thumb:5": THUMB_PRIORITY + 2, "thumb:6": THUMB_PRIORITY + 3,
    });
    expect(draws.map((d) => d.page)).toEqual([3]);
    draws[0]!.finish();
    await flush();
    expect(draws.map((d) => d.page)).toEqual([3, 2]);
    draws[1]!.finish();
    await flush();
    // Page 3 fills the width; landscape page 2 is as wide and shorter, both centred in the same box.
    const c3 = pic(3)!, c2 = pic(2)!;
    expect(parseFloat(c3.style.width)).toBeCloseTo(120, 3);
    expect(parseFloat(c3.style.height)).toBeCloseTo(cellHeight(LETTER), 3);
    expect(parseFloat(c2.style.width)).toBeCloseTo(120, 3);
    expect(parseFloat(c2.style.height)).toBeCloseTo(120 * 612 / 792, 3);
    // The backing store is the CSS size times min(devicePixelRatio, 2).
    expect(c3.width).toBe(240);
    expect(c3.height).toBe(Math.round(cellHeight(LETTER) * 2));
    expect(pics()).toEqual([2, 3]);
    expect(pic(7)).toBeNull();
  });

  it("asks again for waiting pictures at their new priority when the current page changes", async () => {
    const { doc } = fakeDoc(Array(6).fill(LETTER));
    await show({ doc, current: 3 });
    await flush();
    await near([1, 2, 3, 4, 5, 6]);
    const request = vi.spyOn(queue, "request");
    await show({ doc, current: 6 });
    await flush();
    // Page 3 is drawing, so only the waiting ones are asked again.
    expect(Object.fromEntries(request.mock.calls.map(([j]) => [j.key, j.priority]))).toEqual({
      "thumb:1": THUMB_PRIORITY + 5, "thumb:2": THUMB_PRIORITY + 4,
      "thumb:4": THUMB_PRIORITY + 2, "thumb:5": THUMB_PRIORITY + 1, "thumb:6": THUMB_PRIORITY,
    });
  });

  it("cancels a waiting picture whose item stops being near, and draws it when it comes near again", async () => {
    const { doc, draws } = fakeDoc(Array(4).fill(LETTER), { auto: true });
    const cancel = vi.spyOn(queue, "cancel");
    await show({ doc, current: 1 });
    await flush();
    // Reported near and far within one turn: the queue has not started page 4 yet.
    await act(() => { io().report([1, 4], true); io().report([4], false); });
    await flush();
    expect(cancel).toHaveBeenCalledWith("thumb:4");
    expect(draws.map((d) => d.page)).toEqual([1]);
    expect(pics()).toEqual([1]);
    await near([4]);
    expect(pics()).toEqual([1, 4]);
  });

  it("drops every picture and job of an old generation or rotation, and shows nothing drawn for it", async () => {
    const { doc, draws } = fakeDoc([LETTER, WIDE, LETTER], { sticky: true });
    await show({ doc, current: 1, gen: 1 });
    await flush();
    await near([1, 2, 3]);
    draws[0]!.finish();
    await flush();
    const old = pic(1)!;
    expect(old).not.toBeNull();
    expect(draws.map((d) => d.page)).toEqual([1, 2]);
    // A new generation: page 2's draw is cancelled but finishes anyway, and page 1's picture goes.
    await show({ doc, current: 1, gen: 2 });
    expect(draws[1]!.cancelled).toBe(true);
    draws[1]!.finish();
    await flush();
    expect(old.isConnected).toBe(false);
    expect(old.width).toBe(0);
    expect(pic(2)).toBeNull();
    // The near items are asked for again.
    expect(draws.map((d) => d.page)).toEqual([1, 2, 1]);
    draws[2]!.finish();
    await flush();
    expect(pics()).toEqual([1]);
    // A new rotation does the same, and draws turned.
    await show({ doc, current: 1, gen: 2, rotation: 90 });
    const turnedFrom = draws.length;
    expect(draws[3]!.cancelled).toBe(true);
    draws[3]!.finish();
    await flush();
    expect(pics()).toEqual([]);
    expect(draws.slice(turnedFrom).map((d) => [d.page, d.rotation])).toEqual([[1, 90]]);
    draws[turnedFrom]!.finish();
    await flush();
    expect(pics()).toEqual([1]);
    expect(parseFloat(pic(1)!.style.width)).toBeCloseTo(120, 3);
  });

  it("on unmount cancels its jobs and gives its pictures back", async () => {
    const { doc, draws } = fakeDoc(Array(3).fill(LETTER));
    const cancel = vi.spyOn(queue, "cancel");
    await show({ doc, current: 1 });
    await flush();
    await near([1, 2, 3]);
    draws[0]!.finish();
    await flush();
    const shown = pic(1)!;
    await act(() => { render(null, host); });
    expect(cancel).toHaveBeenCalledWith("thumb:2");
    expect(cancel).toHaveBeenCalledWith("thumb:3");
    expect(draws[1]!.cancelled).toBe(true);
    expect(shown.width).toBe(0);
    expect(queue.pending).toBe(0);
  });

  it("leaves a page that cannot be drawn as its empty box, does not ask for it twice, and draws the others", async () => {
    const { doc, asked } = fakeDoc(Array(3).fill(LETTER), { broken: [2], auto: true });
    await show({ doc, current: 1 });
    await flush();
    await near([1, 2, 3]);
    expect(pics()).toEqual([1, 3]);
    expect(item(2).querySelector(".thumb-box")).not.toBeNull();
    expect(item(2).textContent).toBe("2");
    await near([2], false);
    await near([2]);
    expect(asked.filter((n) => n === 2)).toHaveLength(1);
    // A new generation asks again.
    await show({ doc, current: 1, gen: 2 });
    await flush();
    expect(asked.filter((n) => n === 2)).toHaveLength(2);
  });

  it("keeps at most MAX_THUMBS pictures, releasing those furthest from the current page, never a near one", async () => {
    const total = MAX_THUMBS + 10;
    const { doc } = fakeDoc(Array(total).fill(LETTER), { auto: true });
    await show({ doc, current: total });
    await flush();
    await act(() => { io().report(range(1, total), true); });
    for (let i = 0; i < total + 10 && pics().length < total; i++) { await queue.idle(); await flush(); }
    // All near: none may go.
    expect(pics()).toHaveLength(total);
    const first = pic(1)!;
    await near(range(1, 20), false);
    expect(pics()).toEqual(range(11, total));
    expect(first.isConnected).toBe(false);
    expect(first.width).toBe(0);
    // A released item that comes near again is drawn again.
    await near([1]);
    expect(pic(1)).not.toBeNull();
    expect(pics()).toHaveLength(MAX_THUMBS);
  });

  it("marks the current page selected and gives it the tab stop until the keys move the focus", async () => {
    const { doc } = fakeDoc(Array(6).fill(LETTER));
    await show({ doc, current: 2 });
    const selected = () => [...host.querySelectorAll("[aria-selected=true]")].map((e) => (e as HTMLElement).dataset.page);
    const stops = () => [...host.querySelectorAll("[role=option][tabindex='0']")].map((e) => (e as HTMLElement).dataset.page);
    expect(selected()).toEqual(["2"]);
    expect(stops()).toEqual(["2"]);
    expect(host.querySelectorAll("[role=option][tabindex='-1']")).toHaveLength(5);
    item(2).focus();
    await act(() => { item(2).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
    expect(stops()).toEqual(["3"]);
    expect(document.activeElement).toBe(item(3));
    expect(selected()).toEqual(["2"]);
    // The current page changes with the focus in the list: the tab stop stays where the keys put it.
    await show({ doc, current: 5 });
    await flush();
    expect(selected()).toEqual(["5"]);
    expect(stops()).toEqual(["3"]);
    // With the focus outside, it follows the current page again.
    item(3).blur();
    await show({ doc, current: 4 });
    await flush();
    expect(stops()).toEqual(["4"]);
  });

  it("keeps a focused thumbnail in view when the PDF changes page independently", async () => {
    const { doc } = fakeDoc(Array(6).fill(LETTER));
    await show({ doc, current: 2 });
    await flush();

    const list = host.querySelector<HTMLElement>("[role=listbox]")!;
    const rect = (top: number, height: number) => new DOMRect(0, top, 120, height);
    Object.defineProperty(list, "clientHeight", { value: 200 });
    vi.spyOn(list, "getBoundingClientRect").mockImplementation(() => rect(0, 200));
    for (let n = 1; n <= 6; n++) {
      const el = item(n);
      Object.defineProperty(el, "offsetHeight", { value: 150 });
      vi.spyOn(el, "getBoundingClientRect").mockImplementation(() => rect((n - 1) * 150 - list.scrollTop, 150));
    }

    await act(() => item(2).focus());
    await act(() => { item(2).dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(item(6));
    expect(item(6).getBoundingClientRect().bottom).toBeLessThanOrEqual(list.clientHeight);
    const browsingScroll = list.scrollTop;

    await show({ doc, current: 3 });
    expect(item(3).getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(item(6));
    expect(list.scrollTop).toBe(browsingScroll);
    expect(item(6).getBoundingClientRect().bottom).toBeLessThanOrEqual(list.clientHeight);
    expect(onPick).not.toHaveBeenCalled();

    await act(() => { item(6).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(onPick).toHaveBeenCalledExactlyOnceWith(6);

    await act(() => item(6).blur());
    await show({ doc, current: 1 });
    expect(list.scrollTop).toBe(0);
    expect(item(1).tabIndex).toBe(0);
  });

  it.each(["inside Pages", "elsewhere"] as const)("keeps the exact keyboard thumbnail visible when delayed page sizing arrives: %s", async focus => {
    const { doc } = fakeDoc([{ w: 120, h: 210 }, ...Array(5).fill(LETTER)]);
    const read = doc.getPage.bind(doc);
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    const getPage = vi.spyOn(doc, "getPage").mockImplementationOnce(async n => { await held; return read(n); });
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      await show({ doc, current: 2 });
      const list = host.querySelector<HTMLElement>("[role=listbox]")!;
      const height = () => parseFloat(item(1).querySelector<HTMLElement>(".thumb-box")!.style.height);
      const rect = (top: number, h: number) => new DOMRect(0, top, 120, h);
      Object.defineProperty(list, "clientHeight", { value: 260 });
      vi.spyOn(list, "getBoundingClientRect").mockImplementation(() => rect(0, 260));
      for (let n = 1; n <= 6; n++) {
        const el = item(n);
        Object.defineProperty(el, "offsetHeight", { get: height });
        vi.spyOn(el, "getBoundingClientRect").mockImplementation(() => rect((n - 1) * height() - list.scrollTop, height()));
      }
      expect(height()).toBe(CELL_DEFAULT);
      await act(() => item(2).focus());
      await act(() => { item(2).dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })); });
      expect(document.activeElement).toBe(item(6));
      expect(item(6).getBoundingClientRect().bottom).toBeLessThanOrEqual(list.clientHeight);
      if (focus === "elsewhere") await act(() => outside.focus());

      await act(async () => { finish(); await held; });
      await vi.waitFor(() => expect(height()).toBe(210));
      expect(document.activeElement).toBe(focus === "inside Pages" ? item(6) : outside);
      expect(item(2).getAttribute("aria-selected")).toBe("true");
      if (focus === "inside Pages") {
        expect(item(6).getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
        expect(item(6).getBoundingClientRect().bottom).toBeLessThanOrEqual(list.clientHeight);
      } else expect(list.scrollTop).toBe(185); // current page still centres while focus is outside
      expect(getPage).toHaveBeenCalledExactlyOnceWith(1);
      expect(onPick).not.toHaveBeenCalled();
    } finally {
      finish();
      outside.remove();
    }
  });

  it("returns the tab stop to the selected page when focus leaves without choosing another page", async () => {
    const { doc } = fakeDoc(Array(6).fill(LETTER));
    await show({ doc, current: 2 });
    const focusedStop = () => host.querySelector<HTMLElement>("[role=option][tabindex='0']")?.dataset.page;
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    try {
      await act(() => item(2).focus());
      await act(() => { item(2).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
      expect(document.activeElement).toBe(item(3));
      expect(focusedStop()).toBe("3");
      await act(() => elsewhere.focus());
      expect(document.activeElement).toBe(elsewhere);
      expect(focusedStop()).toBe("2");
    } finally {
      elsewhere.remove();
    }
  });

  it("handles its keys itself, so the page shortcuts on window never see them, but lets Escape through", async () => {
    const { doc } = fakeDoc(Array(5).fill(LETTER));
    await show({ doc, current: 3 });
    const seen: string[] = [];
    const onWindow = (e: KeyboardEvent) => { seen.push(e.key); };
    window.addEventListener("keydown", onWindow);
    try {
      const press = async (key: string) => {
        const target = document.activeElement as HTMLElement;
        const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
        await act(() => { target.dispatchEvent(e); });
        return e;
      };
      item(3).focus();
      for (const key of ["ArrowDown", "ArrowUp", "Home", "End"]) expect((await press(key)).defaultPrevented, key).toBe(true);
      expect(document.activeElement).toBe(item(5));
      expect((await press("Enter")).defaultPrevented).toBe(true);
      expect(onPick).toHaveBeenLastCalledWith(5);
      await press("Home");
      expect((await press(" ")).defaultPrevented).toBe(true);
      expect(onPick).toHaveBeenLastCalledWith(1);
      expect(seen).toEqual([]);
      expect((await press("Escape")).defaultPrevented).toBe(false);
      expect((await press("n")).defaultPrevented).toBe(false);
      expect(seen).toEqual(["Escape", "n"]);
      // Picking leaves the focus in the list.
      expect(document.activeElement).toBe(item(1));
    } finally {
      window.removeEventListener("keydown", onWindow);
    }
  });

  it("picks a page on click", async () => {
    const { doc } = fakeDoc(Array(3).fill(LETTER));
    await show({ doc, current: 1 });
    await act(() => { item(3).click(); });
    expect(onPick).toHaveBeenCalledWith(3);
  });

  /** Presses each of the list's keys on item 3 with `init` added and says whether any was handled. */
  const pressAllWith = async (init: KeyboardEventInit, legacyIme = false) => {
    const { doc } = fakeDoc(Array(5).fill(LETTER));
    await show({ doc, current: 3 });
    item(3).focus();
    const prevented: string[] = [];
    for (const key of ["ArrowDown", "ArrowUp", "Home", "End", "Enter", " "]) {
      const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      if (legacyIme) Object.defineProperty(e, "keyCode", { value: 229 });
      await act(() => { item(3).dispatchEvent(e); });
      if (e.defaultPrevented) prevented.push(key);
    }
    expect(prevented).toEqual([]);
    expect(onPick).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(item(3));
  };
  it("leaves its keys alone with Ctrl held", () => pressAllWith({ ctrlKey: true }));
  it("leaves its keys alone with Meta held", () => pressAllWith({ metaKey: true }));
  it("leaves its keys alone with Alt held", () => pressAllWith({ altKey: true }));
  it("leaves its keys alone while an input method is composing", () => pressAllWith({ isComposing: true }));

  it("leaves legacy IME keys alone even without the composing flag", () => pressAllWith({}, true));

  it("without IntersectionObserver draws nothing but still lists, labels and picks every page", async () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    try {
      const { doc } = fakeDoc(Array(4).fill(LETTER));
      const request = vi.spyOn(queue, "request");
      await show({ doc, current: 2 });
      await flush();
      expect([...host.querySelectorAll("[role=option]")].map((e) => e.getAttribute("aria-label"))).toEqual(["Page 1", "Page 2", "Page 3", "Page 4"]);
      expect([...host.querySelectorAll(".thumb-label")].map((e) => e.textContent)).toEqual(["1", "2", "3", "4"]);
      expect(host.querySelectorAll(".thumb-box")).toHaveLength(4);
      await act(() => { item(3).click(); });
      expect(onPick).toHaveBeenLastCalledWith(3);
      item(2).focus();
      await act(() => { item(2).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
      expect(document.activeElement).toBe(item(3));
      await act(() => { item(3).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
      expect(onPick).toHaveBeenLastCalledWith(3);
      expect(request).not.toHaveBeenCalled();
      expect(pics()).toEqual([]);
    } finally {
      vi.stubGlobal("IntersectionObserver", FakeIO);
    }
  });

  it("returns the tab stop and active list focus to the current page for a new document, not a rotation", async () => {
    const a = fakeDoc(Array(6).fill(LETTER)), b = fakeDoc(Array(6).fill(LETTER));
    const stops = () => [...host.querySelectorAll("[role=option][tabindex='0']")].map((e) => (e as HTMLElement).dataset.page);
    await show({ doc: a.doc, current: 3, gen: 1 });
    await flush();
    await act(() => { item(5).focus(); });
    expect(stops()).toEqual(["5"]);
    await show({ doc: a.doc, current: 3, gen: 1, rotation: 90 });
    await flush();
    expect(stops()).toEqual(["5"]);
    expect(document.activeElement).toBe(item(5));
    await show({ doc: b.doc, current: 3, gen: 2, rotation: 90 });
    await flush();
    expect(stops()).toEqual(["3"]);
    expect(document.activeElement).toBe(item(3));
    await act(() => { item(3).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(onPick).toHaveBeenLastCalledWith(3);
  });
});
