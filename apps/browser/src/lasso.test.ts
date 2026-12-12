import { describe, expect, it, vi } from "vitest";
import { buildReport, createLasso, LASSO_MAX, LASSO_POLL_MS, LASSO_SCRIPT, type LassoState, type LassoTab, lassoMode, parseSelection, safeZoom, toFrameRect } from "./lasso";

const tab = (over: Partial<LassoTab> = {}): LassoTab => ({ id: "t1", url: "https://example.com/a", title: "Example", private: false, agent: false, ...over });
const shown = (t: LassoTab | null, over: Partial<LassoState> = {}): LassoState => ({ tab: t, appVisible: true, pageShown: true, ...over });

describe("parseSelection", () => {
  it("accepts a well-formed answer and trims it", () => {
    expect(parseSelection({ text: "  hi  ", rect: { x: 1, y: 2, w: 3, h: 4 }, editable: true })).toEqual({ text: "hi", rect: { x: 1, y: 2, w: 3, h: 4 }, editable: true });
  });
  it("reads anything that is not an object with text as nothing selected", () => {
    for (const bad of [null, undefined, 5, "text", [], {}, { text: 5 }, { text: "   " }]) expect(parseSelection(bad)).toBeNull();
  });
  it("cuts huge text", () => {
    expect(parseSelection({ text: "x".repeat(LASSO_MAX * 3) })?.text).toHaveLength(LASSO_MAX);
  });
  it("drops a bad rect but keeps the text", () => {
    for (const rect of [{ x: NaN, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: -1, h: 1 }, { x: 0, y: 0, w: 0, h: 0 }, { x: 0, y: 0, w: Infinity, h: 1 }, { x: 1e9, y: 0, w: 1, h: 1 }, { x: "1", y: 0, w: 1, h: 1 }, "rect", [1, 2, 3, 4]]) {
      expect(parseSelection({ text: "a", rect })).toEqual({ text: "a", rect: null, editable: false });
    }
  });
  it("only a literal true marks it editable", () => {
    expect(parseSelection({ text: "a", editable: "true" })?.editable).toBe(false);
  });
});

describe("rect translation", () => {
  it("offsets by the container and scales by zoom", () => {
    expect(toFrameRect({ x: 10, y: 20, w: 100, h: 16 }, { left: 50, top: 80 })).toEqual({ x: 60, y: 100, w: 100, h: 16 });
    expect(toFrameRect({ x: 10, y: 20, w: 100, h: 16 }, { left: 50, top: 80 }, 1.5)).toEqual({ x: 65, y: 110, w: 150, h: 24 });
  });
  it("ignores a zoom that cannot be multiplied by", () => {
    for (const z of [0, -1, NaN, Infinity, "2", undefined]) expect(safeZoom(z)).toBe(1);
    expect(safeZoom(100)).toBe(10);
  });
});

describe("lassoMode", () => {
  it("reads a normal visible web tab", () => expect(lassoMode(shown(tab()))).toBe("read"));
  it("never reads a private tab", () => expect(lassoMode(shown(tab({ private: true })))).toBe("off"));
  it("skips agent, sleeping, internal and non-http pages", () => {
    for (const t of [tab({ agent: true }), tab({ sleeping: true }), tab({ url: "mini://settings" }), tab({ url: "about:blank" }), tab({ url: "file:///x" }), tab({ url: "javascript:1" })]) {
      expect(lassoMode(shown(t))).toBe("off");
    }
  });
  it("skips when no tab, the app is hidden, or the page is covered or loading", () => {
    expect(lassoMode(shown(null))).toBe("off");
    expect(lassoMode(shown(tab(), { appVisible: false }))).toBe("off");
    expect(lassoMode(shown(tab(), { pageShown: false }))).toBe("off");
  });
});

describe("buildReport", () => {
  it("carries url, title, translated rect and editable", () => {
    expect(buildReport(tab({ zoom: 2 }), { text: "a", rect: { x: 1, y: 1, w: 2, h: 2 }, editable: true }, { left: 10, top: 10 })).toEqual({
      text: "a", rect: { x: 12, y: 12, w: 4, h: 4 }, editable: true, url: "https://example.com/a", title: "Example",
    });
  });
  it("is null for nothing selected and omits the rect when it is unknown", () => {
    expect(buildReport(tab(), null, { left: 0, top: 0 })).toBeNull();
    expect(buildReport(tab(), { text: "a", rect: null, editable: false }, null)).toEqual({ text: "a", url: "https://example.com/a", title: "Example" });
  });
});

describe("LASSO_SCRIPT", () => {
  it("is a single self-contained expression that bakes in no page input", () => {
    expect(LASSO_SCRIPT.startsWith("(function")).toBe(true);
    expect(LASSO_SCRIPT).toContain(`MAX = ${LASSO_MAX}`);
    expect(LASSO_SCRIPT).not.toMatch(/window\.\w+\s*=|globalThis/);
  });
  it("refuses password fields and returns plain data", () => {
    const run = (html: string, setup: (d: Document) => void) => {
      document.body.innerHTML = html;
      setup(document);
      return new Function(`return ${LASSO_SCRIPT}`)();
    };
    const pw = run('<input id="p" type="password" value="secret">', (d) => { const i = d.getElementById("p") as HTMLInputElement; i.focus(); i.setSelectionRange(0, 6); });
    expect(pw.text).toBe("");
    const tx = run('<input id="p" type="text" value="hello world">', (d) => { const i = d.getElementById("p") as HTMLInputElement; i.focus(); i.setSelectionRange(0, 5); });
    expect(tx).toMatchObject({ text: "hello", editable: true });
    expect(typeof tx.rect === "object").toBe(true);
    const none = run("<p>text</p>", () => window.getSelection()?.removeAllRanges());
    expect(none).toEqual({ text: "", rect: null, editable: false });
  });
});

describe("createLasso", () => {
  const setup = (initial: LassoState, answer: unknown = { text: "hi", rect: { x: 1, y: 2, w: 3, h: 4 } }) => {
    let state = initial;
    const report = vi.fn();
    const evalIn = vi.fn(async () => answer);
    const timers: Array<() => void> = [];
    const cleared = vi.fn();
    const lasso = createLasso({
      state: () => state, evalIn, report, container: () => ({ left: 10, top: 20 }),
      setInterval: (fn, ms) => { expect(ms).toBe(LASSO_POLL_MS); timers.push(fn); return timers.length; },
      clearInterval: cleared,
    });
    return { lasso, report, evalIn, timers, cleared, set: (s: LassoState) => { state = s; } };
  };

  it("starts one timer, reports the selection once, and does not repeat identical results", async () => {
    const h = setup(shown(tab()));
    h.lasso.sync(); h.lasso.sync();
    expect(h.timers).toHaveLength(1);
    await h.lasso.tick(); await h.lasso.tick();
    expect(h.report).toHaveBeenCalledTimes(1);
    expect(h.report).toHaveBeenCalledWith({ text: "hi", rect: { x: 11, y: 22, w: 3, h: 4 }, url: "https://example.com/a", title: "Example" });
  });

  it("reports null when the selection clears", async () => {
    const h = setup(shown(tab()));
    h.lasso.sync(); await h.lasso.tick();
    h.evalIn.mockResolvedValueOnce({ text: "" });
    await h.lasso.tick();
    expect(h.report).toHaveBeenLastCalledWith(null);
  });

  it("clears and stops the timer when the app is hidden, never evaluating for a private tab", async () => {
    const h = setup(shown(tab()));
    h.lasso.sync(); await h.lasso.tick();
    h.set(shown(tab(), { appVisible: false }));
    h.lasso.sync();
    expect(h.cleared).toHaveBeenCalled();
    expect(h.report).toHaveBeenLastCalledWith(null);
    const p = setup(shown(tab({ private: true })));
    p.lasso.sync(); await p.lasso.tick();
    expect(p.evalIn).not.toHaveBeenCalled();
    expect(p.timers).toHaveLength(0);
    expect(p.report).not.toHaveBeenCalled();
  });

  it("drops a read that resolves after stopping or hiding and showing the same tab", async () => {
    for (const resume of [false, true]) {
      const h = setup(shown(tab()));
      h.lasso.sync();
      h.lasso.stop();
      if (resume) h.lasso.sync();
      await Promise.resolve();
      expect(h.report).not.toHaveBeenCalled();
    }
  });

  it("reports null when the tab or its url changes, and drops an answer that arrives after", async () => {
    const h = setup(shown(tab()));
    h.lasso.sync(); await h.lasso.tick();
    let release: (v: unknown) => void = () => {};
    h.evalIn.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    const pending = h.lasso.tick();
    h.set(shown(tab({ url: "https://example.com/b" })));
    h.lasso.sync();
    expect(h.report).toHaveBeenLastCalledWith(null);
    release({ text: "stale" });
    await pending;
    expect(h.report).toHaveBeenCalledTimes(2);
  });

  it("treats an eval failure as nothing selected, and stop clears", async () => {
    const h = setup(shown(tab()));
    h.lasso.sync(); await h.lasso.tick();
    h.evalIn.mockRejectedValueOnce(new Error("no eval"));
    await h.lasso.tick();
    expect(h.report).toHaveBeenLastCalledWith(null);
    h.evalIn.mockResolvedValueOnce({ text: "again" });
    await h.lasso.tick();
    h.lasso.stop();
    expect(h.report).toHaveBeenLastCalledWith(null);
  });
});

describe("cropBox", () => {
  const c = { left: 100, top: 50, width: 400, height: 300 };
  it("maps a frame rect into picture pixels", async () => {
    const { cropBox } = await import("./lasso");
    expect(cropBox({ x: 120, y: 70, w: 100, h: 50 }, c, 800, 600)).toEqual({ x: 40, y: 40, w: 200, h: 100 });
  });
  it("clips to the page and refuses an area off it", async () => {
    const { cropBox } = await import("./lasso");
    expect(cropBox({ x: 0, y: 0, w: 200, h: 100 }, c, 400, 300)).toEqual({ x: 0, y: 0, w: 100, h: 50 });
    expect(cropBox({ x: 0, y: 0, w: 50, h: 40 }, c, 400, 300)).toBeNull();
  });
});
