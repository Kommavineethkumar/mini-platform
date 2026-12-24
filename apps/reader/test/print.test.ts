// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Rotation } from "../src/core";
import type { PdfDocument } from "../src/pdf";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CANCELLED_MS, clearPrint, pagesFor, parsePages, parseRange, PRINT_CHECK_MS, PRINT_DPI, PRINT_WARN_PAGES, printPages } from "../src/view/print";

describe("parseRange", () => {
  const r = (t: string, pages = 10) => parseRange(t, pages);
  it("reads one page or two joined by a dash", () => {
    expect(r("3-7")).toEqual({ from: 3, to: 7 });
    expect(r("5")).toEqual({ from: 5, to: 5 });
    expect(r("1-10")).toEqual({ from: 1, to: 10 });
    expect(r("10")).toEqual({ from: 10, to: 10 });
    expect(r("03-07")).toEqual({ from: 3, to: 7 });
  });
  it.each(["٣-٧", "۳–۷", "३−७", "３—７"])("accepts the same localized digits as Go to page: %s", (range) => {
    expect(r(range)).toEqual({ from: 3, to: 7 });
    expect(pagesFor({ kind: "range", text: range }, 1, 10)).toEqual([3, 4, 5, 6, 7]);
  });
  it("accepts en dash, em dash and minus sign, with spaces or tabs around", () => {
    expect(r(" 2 – 4 ")).toEqual({ from: 2, to: 4 });
    expect(r("2—4")).toEqual({ from: 2, to: 4 });
    expect(r("2−4")).toEqual({ from: 2, to: 4 });
    expect(r("\t2\t-\t4\t")).toEqual({ from: 2, to: 4 });
  });
  it.each(["7-3", "0-2", "3-11", "11", "abc", "", "   ", "3-", "-3", "1-2-3", "1.5", "1,3", "1 2", "٣–0", "٣foo٧", "99999999999999999999"])(
    "gives null for %j", (t) => { expect(r(t)).toBeNull(); });
  it("gives null for any text when there are no pages", () => {
    expect(r("1", 0)).toBeNull();
    expect(r("1-1", 0)).toBeNull();
    expect(r("0", 0)).toBeNull();
  });
});

describe("parsePages", () => {
  it("reads pages and ranges with commas between them, each page once and in order", () => {
    expect(parsePages("9, 1, 3-5, 4", 10)).toEqual([1, 3, 4, 5, 9]);
    expect(parsePages("٣، ٥-٦", 10)).toEqual([3, 5, 6]);
    expect(parsePages("2；", 10)).toBeNull();
  });
  it("takes a comma still waiting for its page, and refuses a part that names none", () => {
    expect(parsePages("1, 3,", 10)).toEqual([1, 3]);
    for (const t of ["", ",", "1,,3", "1, 11", "1, x", "3-1, 4"]) expect(parsePages(t, 10)).toBeNull();
    expect(parsePages("1", 0)).toBeNull();
  });
});

describe("pagesFor", () => {
  it("gives the pages of each choice", () => {
    expect(pagesFor({ kind: "all" }, 1, 4)).toEqual([1, 2, 3, 4]);
    expect(pagesFor({ kind: "current" }, 2, 4)).toEqual([2]);
    expect(pagesFor({ kind: "range", text: "2-3" }, 1, 4)).toEqual([2, 3]);
  });
  it("gives null for anything that names no page", () => {
    expect(pagesFor({ kind: "range", text: "5" }, 1, 4)).toBeNull();
    expect(pagesFor({ kind: "range", text: "x" }, 1, 4)).toBeNull();
    expect(pagesFor({ kind: "current" }, 0, 4)).toBeNull();
    expect(pagesFor({ kind: "current" }, 5, 4)).toBeNull();
    expect(pagesFor({ kind: "current" }, 1.5, 4)).toBeNull();
    expect(pagesFor({ kind: "all" }, 1, 0)).toBeNull();
    expect(pagesFor({ kind: "current" }, 1, 0)).toBeNull();
    expect(pagesFor({ kind: "range", text: "1" }, 1, 0)).toBeNull();
  });
});

// ---- printPages -------------------------------------------------------------------------------------------------------

/** A page's size in points and its own /Rotate. */
type Size = [w: number, h: number, rotate?: number];
interface Drawn { n: number; w: number; h: number; scale: number; rotation: number; transform: number[] | undefined; canvas: HTMLCanvasElement }

const SCALE = PRINT_DPI / 72;
const LETTER: Size = [612, 792];
/** At 150 dpi this is over the 16.7M-pixel canvas budget, so the backing store has to shrink. */
const HUGE: Size = [2000, 2000];

let drawn: Drawn[];
let getPageCalls: number[];
let cleanups: number[];
let hang: boolean;
let viewportFail: Error | null;
let tasks: { cancel: ReturnType<typeof vi.fn> }[];
let blobTypes: (string | undefined)[];
let renderFail: ((n: number) => unknown) | null;
/** Images load as soon as they are given a source, unless this says otherwise: "hold" waits for `release`, "fail" errors. */
let imageMode: (index: number) => "load" | "hold" | "fail";
let held: (() => void)[];
let blobNull: boolean;
let created: string[], revoked: string[];
let printCalls: number;
let onPrint: () => void;
const realCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
const realRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
const realPrint = (window as { print?: unknown }).print;
const imgSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
let adds: string[], removes: string[];
let addSpy: ReturnType<typeof vi.spyOn>, removeSpy: ReturnType<typeof vi.spyOn>;

function fakeDoc(sizes: Size[], opts: { onGetPage?(n: number): void; gate?: () => Promise<void> } = {}): PdfDocument {
  return {
    numPages: sizes.length,
    getPage: async (n: number) => {
      getPageCalls.push(n);
      opts.onGetPage?.(n);
      await opts.gate?.();
      const [w, h, rotate = 0] = sizes[n - 1];
      return {
        pageNumber: n,
        rotate,
        cleanup: () => { cleanups.push(n); },
        getViewport: ({ scale, rotation = 0 }: { scale: number; rotation?: number }) => {
          if (viewportFail) throw viewportFail;
          const turned = (rotation / 90) % 2 === 1;
          return { width: (turned ? h : w) * scale, height: (turned ? w : h) * scale, scale, rotation };
        },
        render: ({ canvasContext, viewport, transform }: { canvasContext: { canvas: HTMLCanvasElement }; viewport: { width: number; height: number; scale: number; rotation: number }; transform?: number[] }) => {
          const canvas = canvasContext.canvas;
          drawn.push({ n, w: canvas.width, h: canvas.height, scale: viewport.scale, rotation: viewport.rotation, transform, canvas });
          const fail = renderFail?.(n);
          if (hang) { const t = { promise: new Promise<void>(() => {}), cancel: vi.fn() }; tasks.push(t); return t; }
          return { promise: fail === undefined ? Promise.resolve() : Promise.reject(fail), cancel: vi.fn() };
        },
      };
    },
  } as unknown as PdfDocument;
}

const root = () => document.querySelector(".print-root");
const imgs = () => [...document.querySelectorAll(".print-root img")] as HTMLImageElement[];
const hasTrace = () => root() !== null || document.body.hasAttribute("data-printing");
const net = (type: string) => adds.filter((t) => t === type).length - removes.filter((t) => t === type).length;
const allIn = () => ({ before: net("beforeprint"), after: net("afterprint"), timers: vi.getTimerCount() });
const calm = { before: 0, after: 0, timers: 0 };
const asked = (result: Promise<unknown>) => { let settled: unknown = "pending"; void result.then((v) => { settled = v; }, (e) => { settled = { rejected: e }; }); return () => settled; };
const run = (doc: PdfDocument, pages: number[], rotation: Rotation = 0, o: Partial<{ onProgress(d: number, t: number): void; cancelled(): boolean }> = {}) =>
  printPages(doc, pages, rotation, { onProgress: () => {}, cancelled: () => false, ...o });
const settle = () => vi.advanceTimersByTimeAsync(0);
const fire = (type: string) => window.dispatchEvent(new Event(type));
const bothEvents = () => { fire("beforeprint"); fire("afterprint"); };

beforeEach(() => {
  vi.useFakeTimers();
  drawn = []; getPageCalls = []; cleanups = []; hang = false; viewportFail = null; tasks = []; blobTypes = []; renderFail = null; imageMode = () => "load"; held = []; blobNull = false;
  created = []; revoked = []; printCalls = 0; onPrint = bothEvents; adds = []; removes = [];
  let imageIndex = 0;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) { return { canvas: this } as never; });
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb: BlobCallback, type?: string) => { blobTypes.push(type); queueMicrotask(() => cb(blobNull ? null : new Blob(["x"], { type: "image/png" }))); });
  URL.createObjectURL = vi.fn(() => { const u = `blob:print/${created.length}`; created.push(u); return u; }) as never;
  URL.revokeObjectURL = vi.fn((u: string) => { revoked.push(u); }) as never;
  Object.defineProperty(HTMLImageElement.prototype, "src", {
    configurable: true,
    get(this: HTMLImageElement) { return this.getAttribute("src") ?? ""; },
    set(this: HTMLImageElement, v: string) {
      this.setAttribute("src", v);
      const mode = imageMode(imageIndex++);
      const finish = () => this.dispatchEvent(new Event(mode === "fail" ? "error" : "load"));
      if (mode === "hold") held.push(finish); else queueMicrotask(finish);
    },
  });
  (window as { print?: unknown }).print = () => { printCalls++; onPrint(); };
  const addOrig = window.addEventListener.bind(window), removeOrig = window.removeEventListener.bind(window);
  addSpy = vi.spyOn(window, "addEventListener").mockImplementation(((t: string, ...rest: unknown[]) => { adds.push(t); return (addOrig as (...a: unknown[]) => void)(t, ...rest); }) as never);
  removeSpy = vi.spyOn(window, "removeEventListener").mockImplementation(((t: string, ...rest: unknown[]) => { removes.push(t); return (removeOrig as (...a: unknown[]) => void)(t, ...rest); }) as never);
});

const restore = (name: string, d: PropertyDescriptor | undefined) => {
  if (d) Object.defineProperty(URL, name, d); else delete (URL as unknown as Record<string, unknown>)[name];
};

afterEach(() => {
  try {
    clearPrint();
  } finally {
    document.querySelectorAll(".print-root").forEach((e) => e.remove());
    document.body.removeAttribute("data-printing");
    addSpy.mockRestore(); removeSpy.mockRestore();
    vi.restoreAllMocks();
    restore("createObjectURL", realCreate); restore("revokeObjectURL", realRevoke);
    if (imgSrc) Object.defineProperty(HTMLImageElement.prototype, "src", imgSrc); else delete (HTMLImageElement.prototype as { src?: unknown }).src;
    (window as { print?: unknown }).print = realPrint;
    vi.useRealTimers();
    document.body.innerHTML = "";
  }
});

describe("printPages: drawing", () => {
  it("asks each page at the print resolution and at its own rotation plus the reader's", async () => {
    const doc = fakeDoc([[612, 792, 0], [612, 792, 90], [612, 792, 270]]);
    const result = await run(doc, [1, 2, 3], 90);
    expect(result).toBe("printed");
    expect(drawn.map((d) => [d.n, d.scale, d.rotation])).toEqual([[1, SCALE, 90], [2, SCALE, 180], [3, SCALE, 0]]);
  });
  it("gives a normal page no transform, and a canvas of its size", async () => {
    await run(fakeDoc([LETTER]), [1]);
    expect(drawn[0].transform).toBeUndefined();
    expect([drawn[0].w, drawn[0].h]).toEqual([Math.floor(612 * SCALE), Math.floor(792 * SCALE)]);
  });
  it("shrinks the canvas of a page over the pixel budget and scales the drawing to it", async () => {
    await run(fakeDoc([HUGE]), [1]);
    const css = 2000 * SCALE, out = Math.sqrt(16_777_216 / (css * css));
    expect(out).toBeLessThan(1);
    expect(drawn[0].w).toBe(Math.floor(css * out));
    expect(drawn[0].h).toBe(Math.floor(css * out));
    expect(drawn[0].transform).toEqual([out, 0, 0, out, 0, 0]);
  });
  it("keeps the images in the print container, one wrapper each, in order, while the dialog is open", async () => {
    onPrint = () => fire("beforeprint");
    expect(await run(fakeDoc([LETTER, LETTER, LETTER]), [3, 1, 2])).toBe("printed");
    const wrappers = [...document.querySelectorAll(".print-root > *")].filter((e) => e.tagName !== "STYLE");
    expect(wrappers).toHaveLength(3);
    expect(wrappers.every((w) => w.querySelectorAll("img").length === 1)).toBe(true);
    expect(imgs().map((i) => i.getAttribute("src"))).toEqual(created);
    expect(imgs().every((i) => i.getAttribute("alt") === "")).toBe(true);
    expect(getPageCalls).toEqual([3, 1, 2]);
    expect(document.body.hasAttribute("data-printing")).toBe(true);
  });
  it("empties each canvas after its page", async () => {
    await run(fakeDoc([LETTER, LETTER]), [1, 2]);
    expect(drawn).toHaveLength(2);
    for (const d of drawn) expect([d.canvas.width, d.canvas.height]).toEqual([0, 0]);
  });
  it("reports progress as (0, n) then (1, n) to (n, n)", async () => {
    const progress: [number, number][] = [];
    await run(fakeDoc([LETTER, LETTER, LETTER]), [1, 2, 3], 0, { onProgress: (d, t) => progress.push([d, t]) });
    expect(progress).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);
  });
  it("calls print once, only after every image has loaded, with the container in the body and the attribute set", async () => {
    imageMode = () => "hold";
    let seen: { root: boolean; attr: boolean; loaded: number } | null = null;
    onPrint = () => { seen = { root: root()?.parentElement === document.body, attr: document.body.hasAttribute("data-printing"), loaded: held.length }; bothEvents(); };
    const job = run(fakeDoc([LETTER, LETTER]), [1, 2]);
    await settle();
    expect(held).toHaveLength(1);
    held[0](); await settle();
    expect(printCalls).toBe(0);
    expect(held).toHaveLength(2);
    held[1](); await settle();
    expect(await job).toBe("printed");
    expect(printCalls).toBe(1);
    expect(seen).toEqual({ root: true, attr: true, loaded: 2 });
  });
});

describe("printPages: the page rule", () => {
  const rule = () => root()?.querySelector("style")?.textContent ?? "";
  beforeEach(() => { onPrint = () => fire("beforeprint"); });
  it("sets the sheet to the rotated size in points when every page is alike", async () => {
    await run(fakeDoc([[612, 792], [612, 792, 0], [612.3, 791.8]]), [1, 2, 3]);
    expect(rule()).toMatch(/@page\s*\{\s*size:\s*612pt 792pt;\s*margin:\s*0;?\s*\}/);
    clearPrint();
    await run(fakeDoc([[612, 792, 90]]), [1], 0);
    expect(rule()).toMatch(/size:\s*792pt 612pt/);
    clearPrint();
    await run(fakeDoc([[612, 792]]), [1], 270);
    expect(rule()).toMatch(/size:\s*792pt 612pt/);
  });
  it("adds no size when the pages differ", async () => {
    await run(fakeDoc([[612, 792], [792, 612]]), [1, 2]);
    expect(root()).not.toBeNull();
    expect(rule()).toMatch(/@page\s*\{\s*margin:\s*0;?\s*\}/);
    expect(rule()).not.toContain("size");
    clearPrint();
    await run(fakeDoc([[612, 792], [613, 792]]), [1, 2]);
    expect(rule()).toMatch(/@page\s*\{\s*margin:\s*0;?\s*\}/);
    expect(rule()).not.toContain("size");
    clearPrint();
    await run(fakeDoc([[612, 792], [612, 900]]), [1, 2]);
    expect(rule()).toMatch(/@page\s*\{\s*margin:\s*0;?\s*\}/);
    expect(rule()).not.toContain("size");
  });
});

describe("printPages: asking the browser", () => {
  it("prints when both events come before print returns, and cleans up before the promise settles", async () => {
    onPrint = bothEvents;
    const job = run(fakeDoc([LETTER, LETTER]), [1, 2]);
    const state = asked(job);
    await settle();
    expect(state()).toBe("printed");
    expect(hasTrace()).toBe(false);
    expect(created).toHaveLength(2);
    expect(revoked.sort()).toEqual([...created].sort());
    expect(allIn()).toEqual(calm);
  });
  it("prints at once on beforeprint alone and leaves the container for afterprint", async () => {
    onPrint = () => fire("beforeprint");
    const state = asked(run(fakeDoc([LETTER, LETTER]), [1, 2]));
    await settle();
    expect(state()).toBe("printed");
    expect(root()).not.toBeNull();
    expect(document.body.hasAttribute("data-printing")).toBe(true);
    expect(revoked).toEqual([]);
    fire("afterprint");
    expect(hasTrace()).toBe(false);
    expect(revoked.sort()).toEqual([...created].sort());
    expect(allIn()).toEqual(calm);
  });
  it("clears the leftover container on clearPrint()", async () => {
    onPrint = () => fire("beforeprint");
    expect(await run(fakeDoc([LETTER]), [1])).toBe("printed");
    expect(root()).not.toBeNull();
    clearPrint();
    expect(hasTrace()).toBe(false);
    expect(revoked).toEqual(created);
    expect(allIn()).toEqual(calm);
  });
  it("clears the leftover container when the next job starts", async () => {
    onPrint = () => fire("beforeprint");
    expect(await run(fakeDoc([LETTER]), [1])).toBe("printed");
    const first = [...created];
    imageMode = () => "hold";
    const second = run(fakeDoc([LETTER]), [1]);
    await settle();
    expect(revoked).toEqual(first);
    expect(document.querySelectorAll(".print-root")).toHaveLength(1);
    held.forEach((f) => f());
    onPrint = bothEvents;
    expect(await second).toBe("printed");
    expect(hasTrace()).toBe(false);
    expect(allIn()).toEqual(calm);
  });
  it("is unavailable when nothing fires, after exactly PRINT_CHECK_MS", async () => {
    onPrint = () => {};
    const state = asked(run(fakeDoc([LETTER]), [1]));
    await vi.advanceTimersByTimeAsync(PRINT_CHECK_MS - 1);
    expect(printCalls).toBe(1);
    expect(state()).toBe("pending");
    await vi.advanceTimersByTimeAsync(1);
    expect(state()).toBe("unavailable");
    expect(hasTrace()).toBe(false);
    expect(revoked).toEqual(created);
    expect(allIn()).toEqual(calm);
  });
  it("is printed when beforeprint arrives part-way through the wait", async () => {
    onPrint = () => {};
    const state = asked(run(fakeDoc([LETTER]), [1]));
    await vi.advanceTimersByTimeAsync(PRINT_CHECK_MS - 500);
    expect(state()).toBe("pending");
    fire("beforeprint");
    await settle();
    expect(state()).toBe("printed");
    expect(root()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(PRINT_CHECK_MS * 2);
    expect(state()).toBe("printed");
    fire("afterprint");
    expect(hasTrace()).toBe(false);
    expect(allIn()).toEqual(calm);
  });
  describe("on Linux, where the page hears of a print only once Print is pressed", () => {
    const on = (computer: string) => vi.spyOn(navigator, "userAgent", "get").mockReturnValue(computer);
    const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15";
    it("takes the page losing the focus for the print window, and keeps the pages until the print ends", async () => {
      on(LINUX);
      onPrint = () => fire("blur");
      expect(await run(fakeDoc([LETTER]), [1])).toBe("printed");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(root()).not.toBeNull();
      fire("focus"); fire("beforeprint");
      await vi.advanceTimersByTimeAsync(CANCELLED_MS * 2);
      expect(root()).not.toBeNull();
      fire("afterprint");
      expect(hasTrace()).toBe(false);
      expect(allIn()).toEqual(calm);
    });
    it("clears the pages a while after a cancel, which nothing tells of", async () => {
      on(LINUX);
      onPrint = () => { setTimeout(() => fire("blur"), 200); };
      const state = asked(run(fakeDoc([LETTER]), [1]));
      await vi.advanceTimersByTimeAsync(PRINT_CHECK_MS);
      expect(state()).toBe("printed");
      fire("focus");
      await vi.advanceTimersByTimeAsync(CANCELLED_MS);
      expect(hasTrace()).toBe(false);
      expect(allIn()).toEqual(calm);
    });
    it("still says so when no print window opens, and leaves other computers as they were", async () => {
      on(LINUX);
      onPrint = () => {};
      const none = asked(run(fakeDoc([LETTER]), [1]));
      await vi.advanceTimersByTimeAsync(PRINT_CHECK_MS);
      expect(none()).toBe("unavailable");
      on("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15");
      onPrint = () => fire("blur");
      const mac = asked(run(fakeDoc([LETTER]), [1]));
      await vi.advanceTimersByTimeAsync(PRINT_CHECK_MS);
      expect(mac()).toBe("unavailable");
      expect(allIn()).toEqual(calm);
    });
  });
  it("is unavailable when print throws", async () => {
    onPrint = () => { throw new Error("blocked"); };
    expect(await run(fakeDoc([LETTER]), [1])).toBe("unavailable");
    expect(hasTrace()).toBe(false);
    expect(revoked).toEqual(created);
    expect(allIn()).toEqual(calm);
  });
  it("is unavailable when print is not a function", async () => {
    (window as { print?: unknown }).print = undefined;
    expect(await run(fakeDoc([LETTER]), [1])).toBe("unavailable");
    expect(hasTrace()).toBe(false);
    expect(revoked).toEqual(created);
    expect(allIn()).toEqual(calm);
  });
});

describe("printPages: cancel and failure", () => {
  it("is cancelled when cancelled before the first page", async () => {
    expect(await run(fakeDoc([LETTER]), [1], 0, { cancelled: () => true })).toBe("cancelled");
    expect(getPageCalls).toEqual([]);
    expect(printCalls).toBe(0);
    expect(hasTrace()).toBe(false);
    expect(allIn()).toEqual(calm);
  });
  it("stops after the second of five: no third page, no print", async () => {
    let done = 0;
    const result = await run(fakeDoc([LETTER, LETTER, LETTER, LETTER, LETTER]), [1, 2, 3, 4, 5], 0, { onProgress: (d) => { done = d; }, cancelled: () => done >= 2 });
    expect(result).toBe("cancelled");
    expect(getPageCalls).toEqual([1, 2]);
    expect(printCalls).toBe(0);
    expect(hasTrace()).toBe(false);
    expect(revoked).toEqual(created);
    expect(allIn()).toEqual(calm);
  });
  it("is cancelled when cancelled while a page is being fetched", async () => {
    let cancel = false, release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const doc = fakeDoc([LETTER, LETTER], { gate: () => gate });
    const state = asked(run(doc, [1, 2], 0, { cancelled: () => cancel }));
    await settle();
    cancel = true; release();
    await settle();
    expect(state()).toBe("cancelled");
    expect(drawn).toEqual([]);
    expect(printCalls).toBe(0);
    expect(hasTrace()).toBe(false);
  });
  it("rejects with the render error, after cleaning up", async () => {
    const boom = new Error("render failed");
    renderFail = (n) => (n === 2 ? boom : undefined);
    const state = asked(run(fakeDoc([LETTER, LETTER, LETTER]), [1, 2, 3]));
    await settle();
    expect(state()).toEqual({ rejected: boom });
    expect(hasTrace()).toBe(false);
    expect(revoked).toEqual(created);
    expect(getPageCalls).toEqual([1, 2]);
    expect(printCalls).toBe(0);
    expect(allIn()).toEqual(calm);
  });
  it("is cancelled, not rejected, when the render fails while cancelled() is true", async () => {
    let cancel = false;
    renderFail = () => { cancel = true; return new Error("render failed"); };
    expect(await run(fakeDoc([LETTER]), [1], 0, { cancelled: () => cancel })).toBe("cancelled");
    expect(hasTrace()).toBe(false);
    expect(allIn()).toEqual(calm);
  });
  it("rejects when the blob is null", async () => {
    blobNull = true;
    const state = asked(run(fakeDoc([LETTER]), [1]));
    await settle();
    expect(state()).toEqual({ rejected: expect.any(Error) });
    expect(hasTrace()).toBe(false);
    expect(printCalls).toBe(0);
    expect(revoked).toEqual(created);
    expect(allIn()).toEqual(calm);
  });
  it("rejects when an image fails to load", async () => {
    imageMode = (i) => (i === 1 ? "fail" : "load");
    const state = asked(run(fakeDoc([LETTER, LETTER, LETTER]), [1, 2, 3]));
    await settle();
    expect(state()).toEqual({ rejected: expect.anything() });
    expect(hasTrace()).toBe(false);
    expect(printCalls).toBe(0);
    expect(getPageCalls).toEqual([1, 2]);
    expect(revoked).toEqual(created);
    expect(allIn()).toEqual(calm);
  });
  it("rejects when there is no 2d context", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => null);
    const state = asked(run(fakeDoc([LETTER]), [1]));
    await settle();
    expect(state()).toEqual({ rejected: expect.any(Error) });
    expect(hasTrace()).toBe(false);
  });
  it("treats a throw from onProgress or cancelled() as a failure", async () => {
    const boom = new Error("callback");
    const a = asked(run(fakeDoc([LETTER]), [1], 0, { onProgress: () => { throw boom; } }));
    await settle();
    expect(a()).toEqual({ rejected: boom });
    expect(hasTrace()).toBe(false);
    const b = asked(run(fakeDoc([LETTER]), [1], 0, { cancelled: () => { throw boom; } }));
    await settle();
    expect(b()).toEqual({ rejected: boom });
    expect(hasTrace()).toBe(false);
    expect(allIn()).toEqual(calm);
  });
  it("resolves cancelled for an empty page list without drawing or printing", async () => {
    const progress = vi.fn();
    expect(await run(fakeDoc([LETTER]), [], 0, { onProgress: progress })).toBe("cancelled");
    expect(getPageCalls).toEqual([]);
    expect(drawn).toEqual([]);
    expect(printCalls).toBe(0);
    expect(hasTrace()).toBe(false);
  });
  it("cancels a job that is still preparing when a second one starts", async () => {
    imageMode = (i) => (i === 0 ? "hold" : "load");
    const first = asked(run(fakeDoc([LETTER, LETTER]), [1, 2]));
    await settle();
    expect(held).toHaveLength(1);
    onPrint = bothEvents;
    const second = asked(run(fakeDoc([LETTER]), [1]));
    await settle();
    expect(first()).toBe("cancelled");
    expect(second()).toBe("printed");
    held[0](); await settle();
    expect(printCalls).toBe(1);
    expect(getPageCalls).toEqual([1, 1]);
    expect(hasTrace()).toBe(false);
    expect(allIn()).toEqual(calm);
  });
  it("is cancelled by clearPrint() while preparing", async () => {
    imageMode = () => "hold";
    const state = asked(run(fakeDoc([LETTER]), [1]));
    await settle();
    clearPrint();
    await settle();
    expect(state()).toBe("cancelled");
    expect(hasTrace()).toBe(false);
    expect(printCalls).toBe(0);
    expect(allIn()).toEqual(calm);
  });
});

describe("fix round 1", () => {
  const pageRules = () => [...document.querySelectorAll("style")].filter((e) => /@page/.test(e.textContent ?? ""));
  it("S1: the page margin lives only in the job's own style, and is gone after cleanup", async () => {
    onPrint = () => fire("beforeprint");
    await run(fakeDoc([LETTER, [792, 612]]), [1, 2]);
    expect(pageRules()).toHaveLength(1);
    expect(root()?.contains(pageRules()[0])).toBe(true);
    fire("afterprint");
    expect(pageRules()).toHaveLength(0);
  });
  it("S1: styles.css has no @page rule of its own", () => {
    const css = readFileSync(join(__dirname, "../src/styles.css"), "utf8");
    expect(css).not.toMatch(/@page/);
  });
  it("S2: a cancel that comes once beforeprint has been seen is ignored; the pages stay until afterprint", async () => {
    let cancel = false;
    onPrint = () => {};
    const state = asked(run(fakeDoc([LETTER]), [1], 0, { cancelled: () => cancel }));
    await vi.advanceTimersByTimeAsync(PRINT_CHECK_MS - 500);
    cancel = true;
    fire("beforeprint");
    await settle();
    expect(state()).toBe("printed");
    expect(imgs()).toHaveLength(1);
    fire("afterprint");
    expect(hasTrace()).toBe(false);
    expect(allIn()).toEqual(calm);
  });
  it("S2: clearPrint() during the wait still cancels, even after beforeprint", async () => {
    onPrint = () => {};
    const state = asked(run(fakeDoc([LETTER]), [1]));
    await vi.advanceTimersByTimeAsync(PRINT_CHECK_MS - 500);
    fire("beforeprint");
    clearPrint();
    await settle();
    expect(state()).toBe("cancelled");
    expect(hasTrace()).toBe(false);
    expect(allIn()).toEqual(calm);
  });
  it("S2: cancelled() with no beforeprint still gives cancelled", async () => {
    let cancel = false;
    onPrint = () => {};
    const state = asked(run(fakeDoc([LETTER]), [1], 0, { cancelled: () => cancel }));
    await vi.advanceTimersByTimeAsync(PRINT_CHECK_MS - 500);
    cancel = true;
    await vi.advanceTimersByTimeAsync(PRINT_CHECK_MS);
    expect(state()).toBe("cancelled");
    expect(hasTrace()).toBe(false);
    expect(allIn()).toEqual(calm);
  });
  it("S3: an afterprint before this job's beforeprint is ignored", async () => {
    onPrint = () => { fire("afterprint"); };
    const state = asked(run(fakeDoc([LETTER]), [1]));
    await vi.advanceTimersByTimeAsync(PRINT_CHECK_MS - 500);
    expect(root()).not.toBeNull();
    fire("beforeprint");
    await settle();
    expect(state()).toBe("printed");
    expect(root()).not.toBeNull();
    fire("afterprint");
    expect(hasTrace()).toBe(false);
  });
  it("S4: an onProgress that clears the print on its last call stops before window.print", async () => {
    const state = asked(run(fakeDoc([LETTER, LETTER]), [1, 2], 0, { onProgress: (d, t) => { if (d === t) clearPrint(); } }));
    await settle();
    expect(state()).toBe("cancelled");
    expect(printCalls).toBe(0);
    expect(hasTrace()).toBe(false);
    expect(allIn()).toEqual(calm);
  });
  it("S4: an onProgress that starts a second job on its last call leaves the second job intact", async () => {
    onPrint = () => fire("beforeprint");
    let second: Promise<unknown> | null = null;
    const state = asked(run(fakeDoc([LETTER]), [1], 0, { onProgress: (d, t) => { if (d === t && !second) second = run(fakeDoc([LETTER]), [1]); } }));
    await settle();
    expect(state()).toBe("cancelled");
    expect(printCalls).toBe(1);
    expect(root()).not.toBeNull();
    expect(imgs()).toHaveLength(1);
    clearPrint();
    expect(hasTrace()).toBe(false);
    expect(await second).toBe("printed");
  });
  it("S5: page.cleanup() is called once per page, and for the page being drawn when the job fails or is cancelled", async () => {
    onPrint = bothEvents;
    await run(fakeDoc([LETTER, LETTER, LETTER]), [1, 2, 3]);
    expect(cleanups).toEqual([1, 2, 3]);
    cleanups = [];
    renderFail = (n) => (n === 2 ? new Error("boom") : undefined);
    await expect(run(fakeDoc([LETTER, LETTER, LETTER]), [1, 2, 3])).rejects.toThrow("boom");
    expect(cleanups).toEqual([1, 2]);
    cleanups = []; renderFail = null;
    let cancel = false;
    const base = created.length;
    imageMode = (i) => (i === base + 1 ? "hold" : "load");
    const state = asked(run(fakeDoc([LETTER, LETTER, LETTER]), [1, 2, 3], 0, { cancelled: () => cancel }));
    await settle();
    cancel = true;
    held.forEach((f) => f());
    await settle();
    expect(state()).toBe("cancelled");
    expect(cleanups).toEqual([1, 2]);
  });
});

describe("print engine: test gaps", () => {
  it("T1: clearPrint() cancels the running render task", async () => {
    hang = true;
    const a = asked(run(fakeDoc([LETTER]), [1]));
    await settle();
    expect(tasks).toHaveLength(1);
    clearPrint();
    await settle();
    expect(a()).toBe("cancelled");
    expect(tasks[0].cancel).toHaveBeenCalledTimes(1);
    const b = asked(run(fakeDoc([LETTER]), [1]));
    await settle();
    expect(tasks).toHaveLength(2);
    clearPrint();
    await settle();
    expect(b()).toBe("cancelled");
    expect(tasks[1].cancel).toHaveBeenCalledTimes(1);
    expect(tasks[0].cancel).toHaveBeenCalledTimes(1);
  });
  it("T1: cancelled() alone does not cancel a running render; the job ends when that render finishes", async () => {
    let finish!: () => void;
    let cancel = false;
    let rendered = 0;
    const doc = fakeDoc([LETTER, LETTER]);
    const inner = doc.getPage.bind(doc);
    const t = { promise: new Promise<void>((r) => { finish = r; }), cancel: vi.fn() };
    (doc as { getPage: unknown }).getPage = async (n: number) => {
      const page = await inner(n) as unknown as { render: () => unknown };
      page.render = () => { rendered++; return t; };
      return page;
    };
    const state = asked(run(doc, [1, 2], 0, { cancelled: () => cancel }));
    await settle();
    expect(rendered).toBe(1);
    cancel = true;
    await settle();
    expect(t.cancel).not.toHaveBeenCalled();
    expect(state()).toBe("pending");
    finish();
    await settle();
    expect(state()).toBe("cancelled");
    expect(getPageCalls).toEqual([1]);
    expect(hasTrace()).toBe(false);
    expect(allIn()).toEqual(calm);
  });
  it("T2: a cancel that arrives while the image loads ends the job before the next page is fetched", async () => {
    let cancel = false;
    imageMode = () => "hold";
    const progress: number[] = [];
    const state = asked(run(fakeDoc([LETTER, LETTER]), [1, 2], 0, { cancelled: () => cancel, onProgress: (d) => progress.push(d) }));
    await settle();
    expect(held).toHaveLength(1);
    cancel = true;
    held.forEach((f) => f());
    await settle();
    expect(state()).toBe("cancelled");
    expect(getPageCalls).toEqual([1]);
    expect(progress).toEqual([0]);
    expect(hasTrace()).toBe(false);
  });
  it("T3: no timer is left after unavailable, printed or cancelled", async () => {
    onPrint = () => {};
    const u = asked(run(fakeDoc([LETTER]), [1]));
    await vi.advanceTimersByTimeAsync(PRINT_CHECK_MS + 1);
    expect(u()).toBe("unavailable");
    expect(vi.getTimerCount()).toBe(0);
    onPrint = () => {};
    const p = asked(run(fakeDoc([LETTER]), [1]));
    await vi.advanceTimersByTimeAsync(100);
    expect(vi.getTimerCount()).toBe(1);
    fire("beforeprint");
    await settle();
    expect(p()).toBe("printed");
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(PRINT_CHECK_MS);
    expect(p()).toBe("printed");
    expect(root()).not.toBeNull();
    clearPrint();
    onPrint = () => {};
    const c = asked(run(fakeDoc([LETTER]), [1]));
    await vi.advanceTimersByTimeAsync(PRINT_CHECK_MS - 500);
    clearPrint();
    await settle();
    expect(c()).toBe("cancelled");
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(PRINT_CHECK_MS * 3);
    expect(hasTrace()).toBe(false);
    expect(allIn()).toEqual(calm);
  });
  it("T4: pages are turned into PNG", async () => {
    await run(fakeDoc([LETTER, LETTER]), [1, 2]);
    expect(blobTypes).toEqual(["image/png", "image/png"]);
  });
  it("T5: the constants", () => {
    expect(PRINT_DPI).toBe(150);
    expect(PRINT_WARN_PAGES).toBe(100);
    expect(PRINT_CHECK_MS).toBe(1500);
  });
  it("T6: an empty list does nothing", async () => {
    const onProgress = vi.fn();
    expect(await run(fakeDoc([LETTER]), [], 0, { onProgress })).toBe("cancelled");
    expect(onProgress).not.toHaveBeenCalled();
    expect(getPageCalls).toEqual([]);
    expect(printCalls).toBe(0);
    expect(hasTrace()).toBe(false);
  });
  it("T7: no 2d context on the second page: the first page's URL is revoked, nothing left", async () => {
    let calls = 0;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) { return (++calls === 2 ? null : { canvas: this }) as never; });
    await expect(run(fakeDoc([LETTER, LETTER]), [1, 2])).rejects.toThrow("no 2d canvas context");
    expect(created).toHaveLength(1);
    expect(revoked).toEqual(created);
    expect(hasTrace()).toBe(false);
    expect(allIn()).toEqual(calm);
  });
  it("T7: cancelled while the second page is fetched: the first page's URL is revoked, nothing left", async () => {
    let cancel = false;
    const state = asked(run(fakeDoc([LETTER, LETTER], { onGetPage: (n) => { if (n === 2) cancel = true; } }), [1, 2], 0, { cancelled: () => cancel }));
    await settle();
    expect(state()).toBe("cancelled");
    expect(created).toHaveLength(1);
    expect(revoked).toEqual(created);
    expect(hasTrace()).toBe(false);
    expect(allIn()).toEqual(calm);
  });
  it("T9: clearPrint() during the wait cancels it", async () => {
    onPrint = () => {};
    const state = asked(run(fakeDoc([LETTER]), [1]));
    await vi.advanceTimersByTimeAsync(100);
    clearPrint();
    await settle();
    expect(state()).toBe("cancelled");
    expect(hasTrace()).toBe(false);
    expect(allIn()).toEqual(calm);
  });
  it("T9: a second job during the wait cancels the first and leaves the second intact", async () => {
    onPrint = () => {};
    const first = asked(run(fakeDoc([LETTER]), [1]));
    await vi.advanceTimersByTimeAsync(100);
    onPrint = () => fire("beforeprint");
    const second = asked(run(fakeDoc([LETTER]), [1]));
    await settle();
    expect(first()).toBe("cancelled");
    expect(second()).toBe("printed");
    expect(document.querySelectorAll(".print-root")).toHaveLength(1);
    expect(imgs()).toHaveLength(1);
  });
  it("T9: a cancel after the last image has loaded, before print, is honoured", async () => {
    let cancel = false;
    const state = asked(run(fakeDoc([LETTER]), [1], 0, { cancelled: () => cancel, onProgress: (d, t) => { if (d === t) cancel = true; } }));
    await settle();
    expect(state()).toBe("cancelled");
    expect(printCalls).toBe(0);
    expect(hasTrace()).toBe(false);
  });
  it("S5b: a page fetched when cancelled() turns true is still cleaned up, and nothing is rendered", async () => {
    let cancel = false;
    const state = asked(run(fakeDoc([LETTER], { onGetPage: () => { cancel = true; } }), [1], 0, { cancelled: () => cancel }));
    await settle();
    expect(state()).toBe("cancelled");
    expect(cleanups).toEqual([1]);
    expect(drawn).toHaveLength(0);
    expect(hasTrace()).toBe(false);
  });
  it("S5b: a page whose getViewport throws is cleaned up once and the job rejects with that error", async () => {
    viewportFail = new Error("bad viewport");
    await expect(run(fakeDoc([LETTER]), [1])).rejects.toThrow("bad viewport");
    expect(cleanups).toEqual([1]);
    expect(hasTrace()).toBe(false);
    expect(allIn()).toEqual(calm);
  });
});
