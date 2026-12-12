// @vitest-environment happy-dom
// Labs, Ask from where it asked, round fifty-two: a pop-up's quiet note says what on the opener page was just used (askPopup.ts),
// and site information on the new tab says which site opened it. It only tells: the pop-up opened before any of this ran.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const wv = { answerPermission: vi.fn(async (..._a: unknown[]) => ({})) };

vi.mock("../state", () => ({ settings }));
vi.mock("../webview", () => ({ wv }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn() }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const { notePopup } = await import("../askPopup");
const PM = await import("../askPopupMarks");
const { TaskPermissions } = await import("./Prompts");
const { TaskMarks } = await import("./AskMarks");
const W = await import("../askWhere");

const opener = { id: "t1", url: "https://www.news.example/story", private: false, agent: false };
const name = (p: string) => p;
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const pressed = (n: string) => ({ kind: "element", box: { x: 10, y: 10, w: 80, h: 24 }, name: n, vw: 800, vh: 600 });
const event = (over: Partial<Parameters<typeof notePopup>[0]> = {}) => ({
  opener, tabId: "t2", url: "https://maps.example/route", front: true, plain: "maps.example opened in a new tab", action: { label: "Back", run: () => {} }, at: Date.now(), ...over,
});

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  W.popupFroms.value = []; W.taskAnswers.value = []; W.onceAnswers.value = []; W.agentNoes.value = [];
  PM.resetPopupOpenerMarksForTests();
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

describe("the note a pop-up leaves", () => {
  it("asks the engine what was pressed, without drawing, and names it", async () => {
    const engine = vi.fn(async (..._a: unknown[]) => pressed("Directions"));
    const run = vi.fn(async () => ({ kind: "none" }));
    const toast = vi.fn();
    const ev = event();
    await notePopup(ev, { run, engine, toast, tabOpen: () => true });
    expect(engine).toHaveBeenCalledWith("t1", expect.objectContaining({ origin: "https://www.news.example", draw: false }));
    // The page script was not asked to guess (round fifty-seven only asks it to draw the opener's mark).
    expect((run.mock.calls as unknown as [string, string][]).every(([, s]) => !s.includes("DRAW="))).toBe(true);
    expect(toast).toHaveBeenCalledWith("Opened maps.example in a new tab, from “Directions” on news.example.", ev.action);
    expect(W.popupFroms.value).toEqual([expect.objectContaining({ tabId: "t2", opener: "news.example", from: { kind: "control", name: "Directions" } })]);
  });

  it("takes the engine's nothing as nothing, and says Mini couldn't tell", async () => {
    const run = vi.fn(async () => pressed("Should not be used"));
    const toast = vi.fn();
    await notePopup(event({ front: false }), { run, engine: async () => ({ kind: "none", armed: true }), toast });
    expect(run).not.toHaveBeenCalled();
    expect(toast.mock.calls[0]?.[0]).toBe("news.example opened maps.example in the background. Mini couldn't tell which part of the page did.");
    expect(must(W.popupFroms.value[0], "kept entry").from).toBeUndefined();
  });

  it("falls back to the page-script guess where the engine has no op", async () => {
    const run = vi.fn(async (_t: string, script: string) => { if (!script.includes("before:popup:")) expect(script).toContain("DRAW=false"); return pressed("Book now"); });
    const toast = vi.fn();
    await notePopup(event({ url: "https://news.example/book" }), { run, engine: async () => { throw new Error("unknown op"); }, toast });
    expect(toast.mock.calls[0]?.[0]).toBe("Opened another news.example page in a new tab, from “Book now” on news.example.");
  });

  it("does not wait long for a slow page", async () => {
    const toast = vi.fn();
    await notePopup(event(), { run: () => new Promise(() => {}), engine: () => new Promise(() => {}), toast }, 20);
    expect(toast.mock.calls[0]?.[0]).toContain("Mini couldn't tell which part of the page did.");
  });

  it("names the agent on its own tab", async () => {
    const toast = vi.fn();
    await notePopup(event({ opener: { ...opener, agent: true }, front: false }), { run: async () => null, engine: async () => pressed("Checkout"), toast });
    expect(toast.mock.calls[0]?.[0]).toBe("news.example opened maps.example in the background when the agent used “Checkout”.");
    expect(W.popupFroms.value[0]?.from).toEqual({ kind: "control", name: "Checkout", agent: true });
  });

  it("keeps nothing for a private tab or one that already closed", async () => {
    const toast = vi.fn();
    await notePopup(event({ opener: { ...opener, private: true } }), { run: async () => null, engine: async () => pressed("Go"), toast });
    expect(toast).toHaveBeenCalledTimes(1);
    expect(W.popupFroms.value).toEqual([]);
    await notePopup(event(), { run: async () => null, engine: async () => pressed("Go"), toast, tabOpen: () => false });
    expect(W.popupFroms.value).toEqual([]);
  });

  it("shows today's words when the switch went off while the page was asked", async () => {
    const toast = vi.fn();
    const ev = event();
    await notePopup(ev, { run: async () => null, engine: async () => { settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false }; return pressed("Go"); }, toast });
    expect(toast).toHaveBeenCalledWith(ev.plain, ev.action);
    expect(W.popupFroms.value).toEqual([]);
  });

  it("goes when the tab closes or the switch goes off", async () => {
    const how = { run: async () => null, engine: async () => pressed("Go"), toast: () => {} };
    await notePopup(event(), how);
    W.endFinishedTasks([{ id: "t1", url: opener.url }, { id: "t2", url: "https://maps.example/route" }]);
    expect(W.popupFroms.value).toHaveLength(1);
    W.endFinishedTasks([{ id: "t1", url: opener.url }]);
    expect(W.popupFroms.value).toEqual([]);
    await notePopup(event(), how);
    expect(W.popupFroms.value).toHaveLength(1);
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    await act(async () => {});
    expect(W.popupFroms.value).toEqual([]);
  });
});

describe("site information on the pop-up tab", () => {
  const popTab = { id: "t2", url: "https://maps.example/route", private: false, agent: false };

  it("says which site opened it and from which control, with nothing to press", async () => {
    await notePopup(event(), { run: async () => null, engine: async () => pressed("Directions"), toast: () => {} });
    await act(() => { render(h(TaskPermissions, { tab: popTab, name }), root); });
    const sec = root.querySelector("[data-popup-from]") as HTMLElement;
    expect(sec.textContent).toBe("Opened as a pop-upOpened by news.example when you used “Directions”");
    expect(sec.querySelector("button")).toBeNull();
  });

  it("shows nothing with the switch off", async () => {
    await notePopup(event(), { run: async () => null, engine: async () => pressed("Directions"), toast: () => {} });
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    await act(() => { render(h(TaskPermissions, { tab: popTab, name }), root); });
    expect(root.querySelector("[data-popup-from]")).toBeNull();
  });
});

describe("the mark in the pop-up tab's address (round fifty-four)", () => {
  const popTab = { id: "t2", url: "https://maps.example/route", private: false, agent: false };
  const how = (n: string | null) => ({ run: async () => null, engine: async () => (n ? pressed(n) : { kind: "none", armed: true }), toast: () => {} });
  const mount = async (tab: typeof popTab, onOpen = vi.fn()) => { await act(() => { render(h(TaskMarks, { tabId: tab.id, tab, onOpen }), root); }); return onOpen; };
  const mark = () => root.querySelector("[data-popup-mark]") as HTMLButtonElement | null;

  it("names the site that opened it and opens site information, nothing else", async () => {
    await notePopup(event(), how("Directions"));
    const onOpen = await mount(popTab);
    const m = must(mark(), "mark");
    expect(m.textContent).toBe("from news.example");
    expect(m.getAttribute("aria-label")).toBe("A pop-up from news.example, opened when you used “Directions”. Opens site information.");
    await act(() => { m.click(); });
    expect(onOpen).toHaveBeenCalledWith(m);
    expect(wv.answerPermission).not.toHaveBeenCalled();
  });

  it("falls back to the address when Mini couldn't tell what opened it", async () => {
    await notePopup(event(), how(null));
    await mount(popTab);
    expect(must(mark(), "mark").getAttribute("aria-label")).toContain("Mini couldn't tell which part of the page opened it.");
  });

  it("shows only while the tab is on the site the pop-up opened", async () => {
    await notePopup(event(), how("Directions"));
    await mount({ ...popTab, url: "https://maps.example/elsewhere" });
    expect(mark()).not.toBeNull();
    await mount({ ...popTab, url: "https://another.example/" });
    expect(mark()).toBeNull();
  });

  it("shows nothing on another tab, a private tab, or with the switch off", async () => {
    await notePopup(event(), how("Directions"));
    await mount({ ...popTab, id: "t9" });
    expect(mark()).toBeNull();
    await mount({ ...popTab, private: true });
    expect(mark()).toBeNull();
    await mount(popTab);
    expect(mark()).not.toBeNull();
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    await act(async () => {});
    await mount(popTab);
    expect(mark()).toBeNull();
  });

  it("goes when the tab closes", async () => {
    await notePopup(event(), how("Directions"));
    W.endFinishedTasks([{ id: "t1", url: opener.url }]);
    await mount(popTab);
    expect(mark()).toBeNull();
  });
});

describe("the mark on the control that opened it (round fifty-seven)", () => {
  const drew = () => {
    const calls: [string, string][] = [];
    const run = vi.fn(async (t: string, script: string) => { calls.push([t, script]); return script.includes("GREY=") ? { drawn: true } : 0; });
    return { run, calls, how: { run, engine: async () => pressed("Directions"), toast: () => {} } };
  };
  const marksDrawn = (calls: [string, string][]) => calls.filter(([, s]) => s.includes("GREY="));
  const cleared = (calls: [string, string][], id: string) => calls.some(([, s]) => !s.includes("GREY=") && s.includes("remove()") && s.includes(JSON.stringify(id)));

  it("leaves a quiet pop-out chip on the opener's control, at the box found, on the opener's own page", async () => {
    const { calls, how } = drew();
    await notePopup(event(), how);
    const [mark] = marksDrawn(calls);
    expect(mark?.[0]).toBe("t1");
    expect(mark?.[1]).toContain('"before:popup:t2"');
    expect(mark?.[1]).toContain("GREY=true");
    expect(mark?.[1]).toContain("NO=false");
    expect(mark?.[1]).toContain('AT={"x":10,"y":10,"w":80,"h":24}');
    expect(mark?.[1]).toContain('WANT="https://www.news.example"');
    expect(PM.popupOpenerMarks()).toEqual([{ id: "before:popup:t2", popupTabId: "t2", openerTabId: "t1" }]);
    expect(wv.answerPermission).not.toHaveBeenCalled();
  });

  it("draws nothing when nothing was found, for a private opener, or with the switch off", async () => {
    const a = drew();
    await notePopup(event(), { ...a.how, engine: async () => ({ kind: "none", armed: true }) });
    const b = drew();
    await notePopup(event({ opener: { ...opener, private: true } }), b.how);
    const c = drew();
    await notePopup(event(), { ...c.how, engine: async () => { settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false }; return pressed("Go"); } });
    expect([...marksDrawn(a.calls), ...marksDrawn(b.calls), ...marksDrawn(c.calls)]).toEqual([]);
    expect(PM.popupOpenerMarks()).toEqual([]);
  });

  it("goes when the pop-up closes, the opener moves on, or the switch goes off", async () => {
    const { calls, how } = drew();
    await notePopup(event(), how);
    W.endFinishedTasks([{ id: "t1", url: opener.url }]);
    expect(cleared(calls, "before:popup:t2")).toBe(true);
    expect(PM.popupOpenerMarks()).toEqual([]);

    await notePopup(event({ tabId: "t3" }), how);
    expect(PM.popupOpenerMarks()).toHaveLength(1);
    PM.endPopupOpenerMarks([{ id: "t1", url: opener.url }, { id: "t3", url: "https://maps.example/route" }]);
    expect(PM.popupOpenerMarks()).toHaveLength(1);
    PM.endPopupOpenerMarks([{ id: "t1", url: "https://www.news.example/next" }, { id: "t3", url: "https://maps.example/route" }]);
    expect(cleared(calls, "before:popup:t3")).toBe(true);
    expect(PM.popupOpenerMarks()).toEqual([]);

    await notePopup(event({ tabId: "t4" }), how);
    expect(PM.popupOpenerMarks()).toHaveLength(1);
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    await act(async () => {});
    expect(cleared(calls, "before:popup:t4")).toBe(true);
    expect(PM.popupOpenerMarks()).toEqual([]);
  });

  it("keeps at most four on one tab, the oldest going first", async () => {
    const { calls, how } = drew();
    for (const id of ["p1", "p2", "p3", "p4", "p5"]) await notePopup(event({ tabId: id }), how);
    expect(PM.popupOpenerMarks().map((m) => m.popupTabId)).toEqual(["p2", "p3", "p4", "p5"]);
    expect(cleared(calls, "before:popup:p1")).toBe(true);
  });

  it("site information on the opener lists the pop-ups it opened, with nothing to press", async () => {
    await notePopup(event(), drew().how);
    await notePopup(event({ tabId: "t3", url: "https://ads.example/" }), { run: async () => null, engine: async () => ({ kind: "none", armed: true }), toast: () => {} });
    await act(() => { render(h(TaskPermissions, { tab: opener, name }), root); });
    const sec = must(root.querySelector("[data-popups-opened]") as HTMLElement | null, "section");
    expect(sec.textContent).toBe("Pop-ups opened from this page" + "maps.example, opened when you used “Directions”" + "ads.example. Mini couldn't tell which part of the page opened it." + "Where Mini found the part of the page that opened one, it keeps a small mark there while the pop-up is open.");
    expect(sec.querySelector("button")).toBeNull();
    await act(() => { render(h(TaskPermissions, { tab: { ...opener, url: "https://www.news.example/next" }, name }), root); });
    expect(root.querySelector("[data-popups-opened]")).toBeNull();
  });
});
