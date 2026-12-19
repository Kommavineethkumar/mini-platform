// @vitest-environment happy-dom
// Every size at once (Labs `labsAllSizes`, docs/design/builder-sizes.md): the scale, what a copy reports, the words under each
// copy, the fix it asks for, the checker inside the frame, and the stage's All.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import type { EngineModel } from "../src/core/app/engine";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";
import { draftOf } from "../src/core/blueprints";
import { buildAppDoc } from "../src/core/preview";
import { bootFit, fitLine, fixAsk, readFit, SIZES, sizesOn, sizesScale } from "../src/core/sizes";
import type { AppDraft, Draft } from "../src/core/types";
import { AppStage } from "../src/ui/PreviewPane";

const HTML = "<!doctype html><html><body><h1>Orders</h1><table><tr><td>1</td></tr></table></body></html>";

describe("every size at once", () => {
  it("is off unless the switch is on", () => {
    expect(sizesOn(undefined)).toBe(false);
    expect(sizesOn({ labsAllSizes: "yes" })).toBe(false);
    expect(sizesOn({ labsAllSizes: true })).toBe(true);
  });

  it("draws all three sizes to one scale, never larger than life", () => {
    const total = SIZES.reduce((n, s) => n + s.px, 0);
    expect(total).toBe(2438);
    expect(sizesScale(5000, 12)).toBe(1);
    expect(sizesScale(total / 2 + 24, 12)).toBeCloseTo(0.5);
    expect(sizesScale(0, 12)).toBe(0);
    expect(sizesScale(20, 12)).toBe(0);
  });

  it("reads only a fit message, and drops a rounding edge", () => {
    expect(readFit(null)).toBeNull();
    expect(readFit({ type: "point" })).toBeNull();
    expect(readFit({ type: "fit", over: 84.4, small: 2.7, part: "  the   table " })).toEqual({ over: 84, small: 2, part: "the table" });
    expect(readFit({ type: "fit", over: 1, small: 0, part: "the table" })).toEqual({ over: 0, small: 0 });
    expect(readFit({ type: "fit", over: "lots", small: -3 })).toEqual({ over: 0, small: 0 });
  });

  it("says under each copy whether it fits, in plain words", () => {
    expect(fitLine(undefined)).toBeNull();
    expect(fitLine({ over: 0, small: 0 })).toBe("Fits");
    expect(fitLine({ over: 84, small: 0, part: "the table" })).toBe("The table runs 84 px off the side.");
    expect(fitLine({ over: 10, small: 1 })).toBe("Something runs 10 px off the side. 1 button is small to tap.");
    expect(fitLine({ over: 0, small: 3 })).toBe("3 buttons are small to tap.");
  });

  it("asks for a fix that names each size and part, and nothing when all fit", () => {
    expect(fixAsk({ phone: { over: 0, small: 0 }, tablet: { over: 0, small: 0 } })).toBe("");
    const ask = fixAsk({ phone: { over: 84, small: 2, part: "the table" }, tablet: { over: 0, small: 0 }, wide: { over: 12, small: 0 } });
    expect(ask).toBe("Make the app fit every screen size: on a phone (390 px wide), the table runs off the side and 2 buttons are too small to tap; on a wide (1280 px wide), something runs off the side. Keep the look and everything else the same.");
  });

  it("puts the checker in a copy only when asked, with the phone check only at phone size", () => {
    expect(buildAppDoc(HTML, { theme: "light" }, "c1")).not.toContain("runs off");
    const phone = buildAppDoc(HTML, { theme: "light", fit: { phone: true } }, "c1");
    expect(phone).toContain('"phone":true');
    expect(phone).toContain('"minTap":32');
    expect(buildAppDoc(HTML, { theme: "light", fit: { phone: false } }, "c1")).toContain('"phone":false');
    // A smoke run never measures.
    expect(buildAppDoc(HTML, { theme: "light", fit: { phone: true }, smoke: "function(){}" }, "c1")).not.toContain('"minTap"');
  });
});

describe("the checker inside a copy", () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML = ""; });

  it("names and outlines the outermost part that runs off, counts small buttons and posts the fit", () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<h1>Orders</h1><table id="t"><tr><td id="c">wide cell</td></tr></table><button id="b">Go</button>';
    const rects: Record<string, Partial<DOMRect>> = {
      t: { left: 0, right: 474, width: 474, height: 40 },
      c: { left: 0, right: 470, width: 470, height: 20 },
      b: { left: 0, right: 40, width: 40, height: 20 },
    };
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const r = rects[(this as HTMLElement).id] ?? { left: 0, right: 100, width: 100, height: 20 };
      return { top: 0, bottom: r.height, x: 0, y: 0, toJSON() {}, ...r } as DOMRect;
    });
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(390);
    const sent: unknown[] = [];
    vi.spyOn(window.parent, "postMessage").mockImplementation((m: unknown) => { sent.push(m); });
    bootFit(window, { channel: "ch", phone: true, minTap: 32, maxWords: 40 });
    vi.advanceTimersByTime(300);
    const last = sent.at(-1) as { channel: string; payload: string };
    expect(last.channel).toBe("ch");
    expect(JSON.parse(last.payload)).toEqual({ type: "fit", over: 84, small: 1, part: "the table" });
    expect(document.getElementById("t")?.style.outline).toContain("dashed");
    expect(document.getElementById("c")?.style.outline).toBe("");
  });
});

describe("what the checker leaves alone", () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML = ""; });
  function run(html: string, rects: Record<string, Partial<DOMRect>>) {
    vi.useFakeTimers();
    document.body.innerHTML = html;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const r = rects[(this as HTMLElement).id] ?? { left: 0, right: 100, width: 100, height: 40 };
      return { top: 0, bottom: r.height, x: 0, y: 0, toJSON() {}, ...r } as DOMRect;
    });
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(390);
    const sent: { payload: string }[] = [];
    vi.spyOn(window.parent, "postMessage").mockImplementation((m: unknown) => { sent.push(m as { payload: string }); });
    bootFit(window, { channel: "ch", phone: false, minTap: 32, maxWords: 40 });
    vi.advanceTimersByTime(300);
    const last = sent.at(-1);
    if (!last) throw new Error("the page sent no report");
    const last = sent.at(-1);
    if (!last) throw new Error("Missing fit result");
    return JSON.parse(last.payload);
  }

  it("a wide table inside a box that scrolls sideways", () => {
    const fit = run('<div id="box" style="overflow-x: auto"><table id="t"><tr><td>x</td></tr></table></div>', {
      box: { left: 0, right: 390, width: 390, height: 40 }, t: { left: 0, right: 700, width: 700, height: 40 },
    });
    expect(fit).toEqual({ type: "fit", over: 0, small: 0 });
  });

  it("a drawer kept wholly off screen until it opens", () => {
    const fit = run('<nav id="d">Menu</nav>', { d: { left: 390, right: 690, width: 300, height: 400 } });
    expect(fit.part).toBeUndefined();
  });
});

describe("the stage's All", () => {
  let root: HTMLElement;
  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1243);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  });
  afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

  const app: AppDraft = { html: HTML, header: { name: "Orders" } as AppDraft["header"], turns: [], head: -1, snapshots: {} };
  const draft = (): Draft => ({ ...draftOf("focus"), app });
  const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
  function stage(o: { sizes?: { onFix?: (a: string) => void }; onWidth?: (w: string) => void; point?: boolean } = {}) {
    act(() => {
      render(h(AppStage, {
        draft: draft(), theme: "light", data: "empty", onData: vi.fn(), width: "wide", onWidth: o.onWidth ?? vi.fn(),
        ...(o.sizes ? { sizes: o.sizes } : {}),
        ...(o.point !== undefined ? { point: { on: o.point, onToggle: vi.fn(), pins: [], onPointed: vi.fn() } } : {}),
      }), root);
    });
  }
  const fitFrom = (frame: HTMLIFrameElement, fit: Record<string, unknown>) => {
    const channel = /"channel":"([0-9-]+)","phone"/.exec(frame.getAttribute("srcdoc") ?? "")?.[1];
    window.dispatchEvent(new MessageEvent("message", { data: { miniPreview: 1, channel, payload: JSON.stringify({ type: "fit", ...fit }) } }));
  };

  it("has no All while the lab is off", () => {
    stage();
    expect(button("All")).toBeUndefined();
  });

  it("shows phone, tablet and wide side by side, each sandboxed, at one scale, with the live app kept behind", async () => {
    stage({ sizes: {} });
    await act(async () => { button("All")?.click(); });
    const copies = [...root.querySelectorAll<HTMLIFrameElement>(".bd-size iframe")];
    expect(copies.map((f) => f.title)).toEqual(["Your app at phone size", "Your app at tablet size", "Your app at wide size"]);
    for (const f of copies) expect(f.getAttribute("sandbox")).toBe("allow-scripts allow-modals allow-downloads");
    expect(copies.map((f) => f.style.width)).toEqual(["390px", "768px", "1280px"]);
    expect(copies.at(0)?.style.transform).toBe("scale(0.5)");
    expect(root.querySelector(".bd-stage-view")?.hasAttribute("hidden")).toBe(true);
    expect(root.textContent).toContain("Three sizes");
    expect(root.textContent).toContain("Checking…");
  });

  it("says what does not fit and puts a fix in the box", async () => {
    const onFix = vi.fn();
    stage({ sizes: { onFix } });
    await act(async () => { button("All")?.click(); });
    const frames = [...root.querySelectorAll<HTMLIFrameElement>(".bd-size iframe")];
    expect(frames).toHaveLength(3);
    if (!phone || !tablet || !wide) throw new Error("Missing size copies");
    await act(async () => {
      for (const [i, f] of frames.entries()) fitFrom(f, i === 0 ? { over: 84, small: 0, part: "the table" } : { over: 0, small: 0 });
    });
    expect(root.querySelector(".bd-size-fit.bad")?.textContent).toBe("The table runs 84 px off the side.");
    await act(async () => { button("Ask for a fix")?.click(); });
    expect(onFix).toHaveBeenCalledWith(expect.stringContaining("on a phone (390 px wide), the table runs off the side"));
  });

  it("puts a fit fix in the current project's composer with Trail off, without sending", async () => {
    const makeDraft = async (projectId: string) => {
      const app = await commit(undefined, {
        html: HTML, header: { name: projectId, description: "Track orders.", icon: "check", permissions: [] },
        ask: "Track orders", status: "done", at: 1,
      });
      return { ...withApp(draftOf("focus"), app), projectId };
    };
    const sent = vi.fn();
    const complete: EngineModel = async function* (messages) {
      sent(messages);
      yield { type: "text", text: "" };
    };
    let open!: (params: unknown) => void | Promise<void>;
    const host: Host = {
      store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
      model: { complete, catalog: async () => ({ access: "ready" }) },
      settings: () => ({ labsAllSizes: true, labsTrail: false }),
      onViewParams: (cb) => { open = cb; return () => {}; },
    };
    await host.store.save(await makeDraft("second"));
    const initial = await makeDraft("first");
    await act(() => { render(h(App, { initial, host }), root); });
    await vi.waitFor(() => expect(button("All")).toBeDefined());
    await act(async () => { button("All")?.click(); });
    const phone = root.querySelector<HTMLIFrameElement>('.bd-size iframe[title="Your app at phone size"]');
    if (!phone) throw new Error("Missing phone copy");
    await act(async () => { fitFrom(phone, { over: 84, small: 0, part: "the table" }); });
    expect(button("Ask for a fix")).toBeDefined();
    await act(async () => { button("Ask for a fix")?.click(); });
    const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]');
    expect(box()?.value).toContain("on a phone (390 px wide), the table runs off the side");
    expect(sent).not.toHaveBeenCalled();
    await act(async () => { await open({ project: "second" }); });
    expect(box()?.value).toBe("");
    expect(sent).not.toHaveBeenCalled();
  });

  it("says so when every size fits, with no fix to ask for", async () => {
    stage({ sizes: { onFix: vi.fn() } });
    await act(async () => { button("All")?.click(); });
    const copies = [...root.querySelectorAll<HTMLIFrameElement>(".bd-size iframe")];
    await act(async () => { for (const f of copies) fitFrom(f, { over: 0, small: 0 }); });
    expect(root.textContent).toContain("Fits at every size.");
    expect(button("Ask for a fix")).toBeUndefined();
  });

  it("goes to one size when its name is pressed", async () => {
    const onWidth = vi.fn();
    stage({ sizes: {}, onWidth });
    await act(async () => { button("All")?.click(); });
    const tablet = [...root.querySelectorAll<HTMLButtonElement>(".bd-size-name")].at(1);
    await act(async () => { tablet?.click(); });
    expect(onWidth).toHaveBeenCalledWith("tablet");
    expect(root.querySelectorAll(".bd-size")).toHaveLength(0);
    expect(root.querySelector(".bd-stage-view")?.hasAttribute("hidden")).toBe(false);
  });

  it("keeps the live app visible when the lab is turned off and back on", async () => {
    stage({ sizes: {} });
    const live = root.querySelector(".bd-stage-view iframe");
    expect(live).not.toBeNull();
    await act(async () => { button("All")?.click(); });
    expect(root.querySelectorAll(".bd-size")).toHaveLength(3);
    stage();
    expect(button("All")).toBeUndefined();
    expect(root.querySelector(".bd-stage-view")?.hasAttribute("hidden")).toBe(false);
    stage({ sizes: {} });
    expect(root.querySelectorAll(".bd-size")).toHaveLength(0);
    expect(root.querySelector(".bd-stage-view iframe")).toBe(live);
    await act(async () => { button("All")?.click(); });
    expect(root.querySelectorAll(".bd-size")).toHaveLength(3);
  });

  it("stays on one size while pointing, which works on the one live app", async () => {
    stage({ sizes: {}, point: true });
    await act(async () => { button("All")?.click(); });
    expect(root.querySelectorAll(".bd-size")).toHaveLength(0);
    stage({ sizes: {}, point: false });
    expect(root.querySelectorAll(".bd-size")).toHaveLength(0);
  });
});
