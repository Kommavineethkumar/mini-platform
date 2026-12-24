import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installFaultReporter } from "../src/faults";
import { thrownIn, watchThrown } from "../src/thrown";

type Call = (...args: unknown[]) => unknown;
const SAFARI = "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const CHROME = "Mozilla/5.0 (X11) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

/** A sandboxed page as WebKit runs it: a throw in a callback reaches the window as "Script error." and nothing else. */
function page({ ua = SAFARI, origin = "null" } = {}) {
  const raise = () => win.fire("error", { message: "Script error.", filename: "", lineno: 0, colno: 0, error: null });
  const run = (f: Call, self: unknown, ...args: unknown[]) => { try { f.apply(self, args); } catch { raise(); } };
  class Target {
    heard: { type: string; f: Call | { handleEvent: Call } }[] = [];
    addEventListener(type: string, f: Call) { if (!this.heard.some((x) => x.type === type && x.f === f)) this.heard.push({ type, f }); }
    removeEventListener(type: string, f: Call) { this.heard = this.heard.filter((x) => x.type !== type || x.f !== f); }
    fire(type: string, e: unknown = {}) { for (const { f, type: t } of [...this.heard]) if (t === type) { if (typeof f === "function") run(f, this, e); else run((x) => f.handleEvent(x), f, e); } }
  }
  class Button extends Target {
    #click: Call | null = null;
    get onclick() { return this.#click; }
    set onclick(f: Call | null) { this.#click = f; }
    click() { this.fire("click"); if (this.#click) run(this.#click, this, {}); }
  }
  const observers: { f: Call }[] = [];
  class Observer { constructor(readonly f: Call) { observers.push(this); } }
  class Win extends Target {
    origin = origin; navigator = { userAgent: ua }; EventTarget = Target; HTMLElement = Button;
    ResizeObserver = Observer; MutationObserver = class extends Observer {};
    setTimeout = (f: Call, ms?: number, ...args: unknown[]) => setTimeout(() => run(f, win, ...args), ms);
    queueMicrotask = (f: Call) => run(f, undefined);
    body = null;
  }
  const win: Win = new Win();
  const posts: unknown[] = [];
  const doc = { defaultView: win, body: { innerText: "Notes", querySelector: () => null } } as unknown as Document;
  const w = win as unknown as Window & typeof globalThis;
  watchThrown(w);
  return { win, w, Button, observers, posts, raise, watched: !!thrownIn(w),
    report: () => installFaultReporter({ post: (_t, p) => posts.push(p.message) }, doc),
    /** One frame's resize callbacks, then the browser's note when there is one. */
    frame: (note: boolean) => { for (const o of observers) run(o.f, o); if (note) raise(); } };
}
const boom = (words: string) => () => { throw new Error(words); };

describe("what a page's own code threw, where the browser hides the words", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const settle = () => vi.advanceTimersByTime(1000);

  it("says what a listener, a handler, a timer, a microtask and an observer threw", () => {
    for (const fail of [
      (p: ReturnType<typeof page>) => { const b = new p.Button(); b.addEventListener("click", boom("real words")); b.click(); },
      (p: ReturnType<typeof page>) => { const b = new p.Button(); b.addEventListener("click", { handleEvent: boom("real words") } as unknown as Call); b.click(); },
      (p: ReturnType<typeof page>) => { const b = new p.Button(); b.onclick = boom("real words"); b.click(); },
      (p: ReturnType<typeof page>) => { p.win.setTimeout(boom("real words"), 5); },
      (p: ReturnType<typeof page>) => { p.win.queueMicrotask(boom("real words")); },
      (p: ReturnType<typeof page>) => { new p.win.MutationObserver(boom("real words")); p.frame(false); },
      (p: ReturnType<typeof page>) => { new p.win.ResizeObserver(boom("real words")); p.frame(true); },
    ]) {
      const p = page(); p.report(); fail(p); settle();
      expect(p.posts).toEqual(["real words"]);
    }
  });
  it("says it also when the app listens for errors itself, and tells two failures apart", () => {
    const p = page(), told: unknown[] = [];
    p.win.addEventListener("error", (e) => told.push((e as { message: string }).message));
    p.report();
    p.win.setTimeout(boom("first"), 1); p.win.setTimeout(boom("second"), 2); settle();
    expect(p.posts).toEqual(["first", "second"]);
    expect(told).toEqual(["Script error.", "Script error."]);
  });
  it("keeps the browser's words for a failure it could not see, and never gives it another one's", () => {
    const p = page();
    p.win.setTimeout(boom("nobody listened yet"), 0); vi.advanceTimersByTime(5);
    p.report(); p.raise(); settle();
    expect(p.posts).toEqual(["Script error."]);
  });
  it("does not report the resize note, however often it comes, from an observer made before the page was ready too", () => {
    const p = page();
    new p.win.ResizeObserver(() => {});
    p.report();
    for (let i = 0; i < 3; i++) { p.frame(true); settle(); }
    expect(p.posts).toEqual([]);
    p.frame(false); vi.advanceTimersByTime(16); p.raise(); settle();
    expect(p.posts).toEqual(["Script error."]);
  });
  it("reports a resize callback that throws, beside others that do not and a note after them", () => {
    const p = page(); p.report();
    new p.win.ResizeObserver(() => {}); new p.win.ResizeObserver(boom("in a resize")); new p.win.ResizeObserver(() => {});
    p.frame(true); settle();
    expect(p.posts).toEqual(["in a resize"]);
  });
  it("leaves the page's code as it was: this, arguments, one listener once, taking it away, reading a handler back", () => {
    const p = page(), b = new p.Button(), calls: unknown[][] = [];
    const f = function (this: unknown, ...a: unknown[]) { calls.push([this, ...a]); };
    b.addEventListener("click", f); b.addEventListener("click", f);
    b.onclick = f;
    expect(b.onclick).toBe(f);
    b.click();
    expect(calls).toEqual([[b, {}], [b, {}]]);
    b.removeEventListener("click", f); b.onclick = null; b.click();
    expect(calls).toHaveLength(2);
    expect(b.onclick).toBeNull();
    p.win.setTimeout(f, 1, "a", 2); settle();
    expect(calls[2]?.slice(1)).toEqual(["a", 2]);
    expect(new p.win.ResizeObserver(() => {})).toBeInstanceOf(p.win.ResizeObserver);
  });
  it("touches nothing where the browser says the words, or the page is not a sandboxed one", () => {
    expect(page({ ua: CHROME }).watched).toBe(false);
    expect(page({ origin: "http://127.0.0.1:7410" }).watched).toBe(false);
    const p = page({ ua: CHROME });
    p.report(); p.raise(); settle();
    expect(p.posts).toEqual(["Script error."]);
  });
});
