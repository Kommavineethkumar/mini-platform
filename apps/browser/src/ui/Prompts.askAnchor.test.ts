// @vitest-environment happy-dom
// Labs, Ask from where it asked, second step: the card asks the page what raised the request (through the tab's page script) and,
// where the page can tell, points at it and names it while it is outlined on the page; the outline goes when the card does. The
// answers are exactly the same either way. Also: the mark a task's yes leaves in the address, and Always allow in site information.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const store = new Map<string, unknown>();
const wv = { answerPermission: vi.fn(async (..._a: unknown[]) => ({})) };

vi.mock("../state", () => ({ settings }));
vi.mock("../webview", () => ({ wv }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v); }, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn() }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const { PermissionBar, TaskPermissions } = await import("./Prompts");
const { TaskMarks } = await import("./AskMarks");
const Live = await import("../live");
const M = await import("../askPageMarks");
const A = await import("../askWhere");
const { ASK_GUARD_MS } = await import("../core/prompts");
const { ASK_ANCHOR_FRESH_MS } = await import("../core/askAnchor");

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  wv.answerPermission.mockClear(); store.clear();
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  Live.prompts.value = []; Live.sitePerms.value = {}; A.taskAnswers.value = []; A.onceAnswers.value = [];
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const mount = async (vnode: any) => { await act(() => { render(vnode, root); }); await tick(); await tick(); };
const armed = () => act(async () => { await new Promise((r) => setTimeout(r, ASK_GUARD_MS + 20)); });
const click = async (label: string) => { await act(async () => { must([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)).click(); await new Promise((r) => setTimeout(r, 0)); }); };
const tab = (extra: Record<string, unknown> = {}) => ({ id: "t1", url: "https://meet.example.com/room", agent: false, ...extra });
const ask = (extra: Record<string, unknown> = {}) => {
  const p = { kind: "permission", requestId: "r1", wvId: "wv1", tabId: "t1", origin: "https://meet.example.com", permission: "camera", at: Date.now(), ...extra } as never;
  Live.queuePrompt(p);
  return p;
};
const rect = (el: Element, left: number, top: number, width: number, height: number) => { (el as any).getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height }); };
/** The Browser's own frame around the card: `.br` holding the card's parent and the page area at x 0, 1000 wide. */
const frame = () => {
  const br = document.createElement("div"); br.className = "br";
  const col = document.createElement("div"); const page = document.createElement("div"); page.className = "br-page";
  br.append(col, page); root.appendChild(br);
  rect(col, 0, 0, 1000, 700); rect(page, 0, 120, 1000, 580);
  return col;
};
const element = { kind: "element", box: { x: 380, y: 300, w: 140, h: 36 }, name: "Join with camera", vw: 1000, vh: 580 };
/** What a test's engine stand-in is asked: any of the engine's anchor calls (arm, clear, or find and draw). */
type Args = { arm?: boolean; clear?: boolean; origin?: string; pressedWithin?: number; draw?: boolean; key?: string };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}

describe("the card asks the page what raised the request", () => {
  it("names the control just used, points at it, and clears its outline when answered; the answer is unchanged", async () => {
    const scripts: string[] = [];
    const evalPage = vi.fn(async (s: string) => { scripts.push(s); return scripts.length === 1 ? element : 1; });
    const col = frame();
    await act(() => { render(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab(), evalPage }), col); });
    await tick(); await tick();
    const card = col.querySelector(".ask-where") as HTMLElement;
    expect(scripts[0]).toContain('WANT="https://meet.example.com"');
    expect(scripts[0]).toContain("GESTURE=true");
    expect(card.querySelector(".ask-from")?.textContent).toBe("Asked right after you used “Join with camera”, outlined on the page.");
    expect(card.classList.contains("at-page")).toBe(true);
    // The middle of the button is at 450; the pointer sits 28 px in from the card's edge.
    expect(card.style.getPropertyValue("--ask-x")).toBe("422px");
    expect(card.style.getPropertyValue("--ask-tip")).toBe("28px");
    await armed();
    await act(async () => { must([...card.querySelectorAll("button")].find((b) => b.textContent === "Allow once")).click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", true);
    expect(A.taskAnswers.value).toEqual([]);
    // Main stops drawing a settled prompt; the card going takes its outline with it.
    expect(Live.prompts.value).toEqual([]);
    await act(() => { render(null, col); });
    expect(scripts[1]).toContain('var ID="r1"');
    expect(scripts[1]).not.toContain("WANT=");
  });

  it("on a tab an agent run drives, it says the agent used it", async () => {
    const evalPage = vi.fn(async () => element);
    await mount(h(PermissionBar, { prompt: ask({ agent: true }), extra: 0, privateTab: false, tab: tab({ agent: true, run: { id: "run1" } }), evalPage }));
    expect(root.querySelector(".ask-from")?.textContent).toContain("right after the agent used");
  });

  it("an old request looks only for an embedded frame, and the frame line says it is outlined", async () => {
    const evalPage = vi.fn(async (_s: string) => ({ kind: "frame", box: { x: 600, y: 40, w: 300, h: 250 }, vw: 1000, vh: 580 }));
    await mount(h(PermissionBar, { prompt: ask({ origin: "https://ads.example.net", at: Date.now() - ASK_ANCHOR_FRESH_MS - 500 }), extra: 0, privateTab: false, tab: tab(), evalPage }));
    expect(evalPage.mock.calls[0]?.[0]).toContain("GESTURE=false");
    expect(root.querySelector(".ask-frame")?.textContent).toBe("Asked by an embedded frame from example.net, not by example.com itself. The frame is outlined on the page.");
    expect(root.querySelector(".ask-from")).toBeNull();
  });

  it("when the page can't tell (or the engine can't run page scripts) the card stays under the address, as before", async () => {
    const evalPage = vi.fn(async () => { throw new Error("unsupported"); });
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab(), evalPage }));
    const card = must(root.querySelector(".ask-where"));
    expect(card.classList.contains("at-page")).toBe(false);
    expect(root.querySelector(".ask-from")).toBeNull();
    render(null, root);
    await mount(h(PermissionBar, { prompt: ask({ requestId: "r2" }), extra: 0, privateTab: false, tab: tab(), evalPage: vi.fn(async () => ({ kind: "none", vw: 1000, vh: 600 })) }));
    expect(root.querySelector(".ask-from")).toBeNull();
  });

  it("an armed engine answers first: its pressed control, no page script, and its own outline cleared with the request", async () => {
    const evalPage = vi.fn(async () => ({ kind: "none", vw: 1000, vh: 580 }));
    const calls: Args[] = [];
    const anchorPage = vi.fn(async (a: Args) => { calls.push(a); return a.origin ? { ...element, name: "Start video", armed: true } : { cleared: 1 }; });
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab(), evalPage, anchorPage }));
    // Round twenty-nine: on the person's own tab the outline's key asks the engine to hold the page too.
    expect(calls[0]).toMatchObject({ origin: "https://meet.example.com", draw: true, key: "hold:r1" });
    expect(calls[0].pressedWithin).toBeGreaterThanOrEqual(ASK_ANCHOR_FRESH_MS);
    expect(root.querySelector(".ask-from")?.textContent).toBe("Asked right after you used “Start video”, outlined on the page.");
    expect(evalPage).not.toHaveBeenCalled();
    // The card going does not take the outline down while the request still waits (round thirteen); the request leaving does.
    await act(() => { render(null, root); });
    expect(calls).toHaveLength(1);
    await act(() => { Live.dropTabPrompts("t1"); });
    expect(calls[1]).toEqual({ clear: true, key: "hold:r1" });
  });

  it("an armed engine that found nothing is believed; an unarmed one or one without the op falls back to the page script", async () => {
    const evalPage = vi.fn(async () => element);
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab(), evalPage, anchorPage: vi.fn(async () => ({ kind: "none", vw: 1000, vh: 580, armed: true })) }));
    expect(root.querySelector(".ask-from")).toBeNull();
    expect(evalPage).not.toHaveBeenCalled();
    render(null, root);
    await mount(h(PermissionBar, { prompt: ask({ requestId: "r2" }), extra: 0, privateTab: false, tab: tab(), evalPage, anchorPage: vi.fn(async () => ({ kind: "none", vw: 1000, vh: 580, armed: false })) }));
    expect(root.querySelector(".ask-from")?.textContent).toContain("Join with camera");
    render(null, root);
    const evalPage3 = vi.fn(async () => element);
    await mount(h(PermissionBar, { prompt: ask({ requestId: "r3" }), extra: 0, privateTab: false, tab: tab(), evalPage: evalPage3, anchorPage: vi.fn(async () => { throw new Error("unsupported"); }) }));
    expect(evalPage3).toHaveBeenCalled();
    expect(root.querySelector(".ask-from")?.textContent).toContain("Join with camera");
  });

  it("an old request asks the engine with no press window, so only a frame can be named", async () => {
    const anchorPage = vi.fn(async (_a: Args) => ({ kind: "none", vw: 1000, vh: 580, armed: true }));
    await mount(h(PermissionBar, { prompt: ask({ at: Date.now() - ASK_ANCHOR_FRESH_MS - 500 }), extra: 0, privateTab: false, tab: tab(), anchorPage }));
    expect(anchorPage.mock.calls[0]?.[0]).toMatchObject({ pressedWithin: 0 });
  });

  it("with the switch off the page is never asked", async () => {
    settings.value = { ...DEFAULT_SETTINGS };
    const evalPage = vi.fn(async () => element);
    const anchorPage = vi.fn(async () => element);
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab(), evalPage, anchorPage }));
    expect(evalPage).not.toHaveBeenCalled();
    expect(anchorPage).not.toHaveBeenCalled();
  });

  it("the classic bar remembers every permission a request covers, so a later camera-and-microphone request is answered for both", async () => {
    settings.value = { ...DEFAULT_SETTINGS };
    await mount(h(PermissionBar, { prompt: ask({ includes: ["camera", "microphone"] }), extra: 0, privateTab: false, tab: tab() }));
    await click("Allow");
    expect(Live.sitePerms.value).toEqual({ "https://meet.example.com": { camera: "allow", microphone: "allow" } });
  });
});

describe("the mark on the page's own button lasts as long as the request, round thirteen", () => {
  const kept = { kind: "kept", box: { x: 380, y: 300, w: 140, h: 36 }, vw: 1000, vh: 580 };

  it("stays while the card is hidden behind another tab, is measured when it comes back, and goes when the request is dropped", async () => {
    const scripts: string[] = [];
    const evalPage = vi.fn(async (s: string) => { scripts.push(s); return s.includes("WANT=") ? element : s.includes("__miniAsk") ? kept : 1; });
    const p = ask({ requestId: "k1" });
    let col = frame();
    await act(() => { render(h(PermissionBar, { prompt: p, extra: 0, privateTab: false, tab: tab(), evalPage }), col); });
    await tick(); await tick();
    expect(scripts).toHaveLength(1);
    // Another tab is shown: the card goes, the request still waits, so the outline is not cleared.
    await act(() => { render(null, col); });
    expect(scripts).toHaveLength(1);
    // Back on the tab: the card measures the kept outline instead of looking again (the gesture is long past) and points at it.
    root.innerHTML = ""; col = frame();
    await act(() => { render(h(PermissionBar, { prompt: p, extra: 0, privateTab: false, tab: tab(), evalPage }), col); });
    await tick(); await tick();
    expect(scripts[1]).toContain("__miniAsk");
    expect(scripts[1]).not.toContain("WANT=");
    expect(col.querySelector(".ask-from")?.textContent).toBe("Asked right after you used “Join with camera”, outlined on the page.");
    expect((col.querySelector(".ask-where") as HTMLElement).classList.contains("at-page")).toBe(true);
    await act(() => { render(null, col); });
    // The tab navigated (or closed): the request is dropped with no card drawn, and the outline is cleared all the same.
    await act(() => { Live.dropTabPrompts("t1"); });
    expect(scripts[2]).toContain('var ID="k1"');
    expect(wv.answerPermission).not.toHaveBeenCalled();
  });

  it("a card that comes back after finding nothing looks only for an embedded frame", async () => {
    const evalPage = vi.fn(async (_s: string) => ({ kind: "none", vw: 1000, vh: 580 }));
    const p = ask({ requestId: "k2" });
    await mount(h(PermissionBar, { prompt: p, extra: 0, privateTab: false, tab: tab(), evalPage }));
    render(null, root);
    await mount(h(PermissionBar, { prompt: p, extra: 0, privateTab: false, tab: tab(), evalPage }));
    expect(evalPage.mock.calls[0]?.[0]).toContain("GESTURE=true");
    expect(evalPage.mock.calls[1]?.[0]).toContain("GESTURE=false");
  });

  it("turning the switch off clears it, and nothing is answered", async () => {
    const scripts: string[] = [];
    const evalPage = vi.fn(async (s: string) => { scripts.push(s); return s.includes("WANT=") ? element : 1; });
    await mount(h(PermissionBar, { prompt: ask({ requestId: "k3" }), extra: 0, privateTab: false, tab: tab(), evalPage }));
    await act(() => { settings.value = { ...DEFAULT_SETTINGS }; });
    expect(scripts.some((x) => x.includes('var ID="k3"') && !x.includes("WANT="))).toBe(true);
    expect(wv.answerPermission).not.toHaveBeenCalled();
    expect(Live.prompts.value.map((x) => x.requestId)).toEqual(["k3"]);
  });
});

describe("round fourteen: the mark a yes leaves on the button, and a request held past 65 s", () => {
  const pageScript = (scripts: string[]) => vi.fn(async (s: string) => { scripts.push(s); return s.includes("WANT=") ? element : true; });
  const answer = async (label: string) => { await armed(); await click(label); };
  // A yes's mark; round fifty's struck chip after Don't allow is the same script with NO=true.
  const isMark = (s: string) => s.includes("ONCE=") && s.includes("PATHS=") && !s.includes("NO=true");
  const isClearMark = (s: string) => s.includes("data-mini-ask-mark") && !s.includes("PATHS=");

  it("Allow once leaves a mark through the page script, takes the outline down, and the mark goes when the tab navigates", async () => {
    const scripts: string[] = [];
    await mount(h(PermissionBar, { prompt: ask({ requestId: "y1" }), extra: 0, privateTab: false, tab: tab(), evalPage: pageScript(scripts) }));
    await answer("Allow once");
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "y1", true);
    const mark = must(scripts.find(isMark));
    expect(mark).toContain('var ID="y1"');
    expect(mark).toContain("ONCE=true");
    await tick();
    expect(scripts.indexOf(mark)).toBeLessThan(scripts.findIndex((s) => s.includes('var ID="y1"') && s.includes("data-mini-ask]") && !isMark(s)));
    expect(M.pageYesMarks()).toEqual([{ id: "y1", by: "page", scope: "once" }]);
    // The same page: it stays. Another address on the tab: it goes.
    M.endPageMarks([{ id: "t1", url: "https://meet.example.com/room" }]);
    expect(M.pageYesMarks()).toHaveLength(1);
    M.endPageMarks([{ id: "t1", url: "https://meet.example.com/room/2" }]);
    expect(M.pageYesMarks()).toEqual([]);
    expect(scripts.some((s) => isClearMark(s) && s.includes('var ID="y1"'))).toBe(true);
  });

  it("Allow for this task keeps it while the task's answer lasts; Stop in site information takes it away", async () => {
    const scripts: string[] = [];
    await mount(h(PermissionBar, { prompt: ask({ requestId: "y2" }), extra: 0, privateTab: false, tab: tab(), evalPage: pageScript(scripts) }));
    await answer("Allow for this task");
    expect(scripts.find(isMark)).toContain("ONCE=false");
    expect(M.pageYesMarks()).toEqual([{ id: "y2", by: "page", scope: "task" }]);
    // A move inside the site does not end the task, so the mark stays.
    M.endPageMarks([{ id: "t1", url: "https://meet.example.com/other" }]);
    expect(M.pageYesMarks()).toHaveLength(1);
    await act(() => { A.forgetTaskAnswer("t1", "https://meet.example.com", "camera"); });
    expect(M.pageYesMarks()).toEqual([]);
    expect(scripts.some((s) => isClearMark(s) && s.includes('var ID="y2"'))).toBe(true);
  });

  it("never on a private tab, never after Don't allow, and nothing with the switch off", async () => {
    const scripts: string[] = [];
    await mount(h(PermissionBar, { prompt: ask({ requestId: "y3" }), extra: 0, privateTab: true, tab: tab(), evalPage: pageScript(scripts) }));
    await answer("Allow once");
    expect(scripts.some(isMark)).toBe(false);
    render(null, root);
    await mount(h(PermissionBar, { prompt: ask({ requestId: "y4" }), extra: 0, privateTab: false, tab: tab(), evalPage: pageScript(scripts) }));
    await click("Don't allow");
    expect(scripts.some(isMark)).toBe(false);
    expect(M.pageYesMarks()).toEqual([]);
    render(null, root);
    await mount(h(PermissionBar, { prompt: ask({ requestId: "y5" }), extra: 0, privateTab: false, tab: tab(), evalPage: pageScript(scripts) }));
    await answer("Allow for this task");
    expect(M.pageYesMarks()).toHaveLength(1);
    await act(() => { settings.value = { ...DEFAULT_SETTINGS }; });
    expect(M.pageYesMarks()).toEqual([]);
  });

  it("where the engine drew the outline, the engine draws the mark and clears it when the task ends", async () => {
    const calls: Args[] = [];
    const anchorPage = vi.fn(async (a: Args) => { calls.push(a); return a.origin ? { ...element, name: "Start video", armed: true, ...(a.key?.startsWith("mark:") ? { marked: true } : {}) } : { cleared: 1 }; });
    const evalPage = vi.fn(async () => 1);
    await mount(h(PermissionBar, { prompt: ask({ requestId: "y6", includes: ["camera", "microphone"] }), extra: 0, privateTab: false, tab: tab(), evalPage, anchorPage }));
    await answer("Allow for this task");
    await tick();
    expect(calls[1]).toEqual({ origin: "https://meet.example.com", pressedWithin: 0, draw: true, key: "mark:camera+microphone:hold:y6" });
    expect(calls[2]).toEqual({ clear: true, key: "hold:y6" });
    expect(M.pageYesMarks()).toEqual([{ id: "y6", by: "engine", scope: "task" }]);
    await act(() => { A.forgetTaskAnswer("t1", "https://meet.example.com", "camera+microphone"); });
    expect(calls).toContainEqual({ clear: true, key: "mark:hold:y6" });
    expect(M.pageYesMarks()).toEqual([]);
  });

  it("a request held past 65 s keeps its outline: renewed every 20 s through the path that drew it, until answered", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const scripts: string[] = [];
      await mount(h(PermissionBar, { prompt: ask({ requestId: "h1" }), extra: 0, privateTab: false, tab: tab(), evalPage: pageScript(scripts) }));
      const renewals = () => scripts.filter((s) => s.includes("__miniAskRenew") && !s.includes("WANT=")).length;
      expect(renewals()).toBe(0);
      vi.advanceTimersByTime(20_000);
      expect(renewals()).toBe(1);
      vi.advanceTimersByTime(60_000);
      expect(renewals()).toBe(4);
      await act(() => { Live.dropTabPrompts("t1"); });
      vi.advanceTimersByTime(60_000);
      expect(renewals()).toBe(4);
      // The engine's outline is renewed by the engine: the same call with the outline's own key.
      const calls: Args[] = [];
      render(null, root);
      await mount(h(PermissionBar, { prompt: ask({ requestId: "h2" }), extra: 0, privateTab: false, tab: tab(), anchorPage: vi.fn(async (a: Args) => { calls.push(a); return { ...element, armed: true }; }) }));
      vi.advanceTimersByTime(20_000);
      expect(calls[1]).toEqual({ origin: "https://meet.example.com", pressedWithin: 0, draw: true, key: "hold:h2" });
    } finally { vi.useRealTimers(); }
  });

  it("the card that comes back to an engine's outline asks the engine where it is now", async () => {
    const calls: Args[] = [];
    const anchorPage = vi.fn(async (a: Args) => { calls.push(a); return { ...element, name: "Start video", armed: true, ...(calls.length > 1 ? { box: { x: 100, y: 40, w: 140, h: 36 }, renewed: true } : {}) }; });
    const p = ask({ requestId: "h3" });
    await mount(h(PermissionBar, { prompt: p, extra: 0, privateTab: false, tab: tab(), anchorPage }));
    render(null, root);
    const col = frame();
    await act(() => { render(h(PermissionBar, { prompt: p, extra: 0, privateTab: false, tab: tab(), anchorPage }), col); });
    await tick(); await tick();
    expect(calls[1]).toEqual({ origin: "https://meet.example.com", pressedWithin: 0, draw: true, key: "hold:h3" });
    expect(col.querySelector(".ask-from")?.textContent).toBe("Asked right after you used “Start video”, outlined on the page.");
    // The middle of the button is now at 170.
    expect((col.querySelector(".ask-where") as HTMLElement).style.getPropertyValue("--ask-x")).toBe("142px");
  });
});

describe("round twenty-nine: the page waits for the answer", () => {
  it("on the person's own tab the outline holds the page, through either path, and the card says so", async () => {
    const scripts: string[] = [];
    const evalPage = vi.fn(async (s: string) => { scripts.push(s); return scripts.length === 1 ? { ...element, held: true } : 1; });
    await mount(h(PermissionBar, { prompt: ask({ requestId: "w1" }), extra: 0, privateTab: false, tab: tab(), evalPage }));
    expect(scripts[0]).toContain("HOLD=true");
    expect(root.querySelector("[data-cell='where'] .ask-held")?.textContent).toBe("The rest of the page waits for your answer, typing included. It still scrolls.");
    // The page script's outline is found by the request id alone, so its clear and renewal are unchanged.
    await act(() => { Live.dropTabPrompts("t1"); });
    expect(scripts.at(-1)).toContain('var ID="w1"');
    render(null, root);
    // A private tab is held too: nothing is kept, and its page waits the same way.
    await mount(h(PermissionBar, { prompt: ask({ requestId: "w2" }), extra: 0, privateTab: true, tab: tab(), evalPage: vi.fn(async (s: string) => (s.includes("HOLD=true") ? element : { kind: "none", vw: 1, vh: 1 })) }));
    expect(root.querySelector(".ask-held")).not.toBeNull();
  });

  it("never on a tab an agent run drives: its clicks would vanish without a word", async () => {
    const scripts: string[] = [];
    const calls: Args[] = [];
    const evalPage = vi.fn(async (s: string) => { scripts.push(s); return element; });
    await mount(h(PermissionBar, { prompt: ask({ requestId: "w3", agent: true }), extra: 0, privateTab: false, tab: tab({ agent: true, run: { id: "run1" } }), evalPage }));
    expect(scripts[0]).toContain("HOLD=false");
    expect(root.querySelector(".ask-held")).toBeNull();
    render(null, root);
    const anchorPage = vi.fn(async (a: Args) => { calls.push(a); return a.origin ? { ...element, armed: true } : { cleared: 1 }; });
    await mount(h(PermissionBar, { prompt: ask({ requestId: "w4", agent: true }), extra: 0, privateTab: false, tab: tab({ agent: true, run: { id: "run1" } }), anchorPage }));
    expect(calls[0]).toMatchObject({ draw: true, key: "w4" });
    expect(root.querySelector(".ask-held")).toBeNull();
    await act(() => { Live.dropTabPrompts("t1"); });
    expect(calls).toContainEqual({ clear: true, key: "w4" });
  });

  it("nothing is held, and nothing said, when nothing on the page was found to point at", async () => {
    await mount(h(PermissionBar, { prompt: ask({ requestId: "w5" }), extra: 0, privateTab: false, tab: tab(), evalPage: vi.fn(async () => ({ kind: "none", vw: 1000, vh: 580 })) }));
    expect(root.querySelector(".ask-held")).toBeNull();
  });
});

describe("the mark in the address", () => {
  it("shows what this tab's task allows and opens site information; nothing for another tab or the switch off (a no has its own mark)", async () => {
    const onOpen = vi.fn();
    A.taskAnswers.value = [
      { tabId: "t1", origin: "https://meet.example.com", permission: "camera+microphone", site: "example.com", decision: "allow", at: 1 },
      { tabId: "t1", origin: "https://meet.example.com", permission: "geolocation", site: "example.com", decision: "deny", at: 2 },
      { tabId: "t2", origin: "https://maps.example.org", permission: "geolocation", site: "example.org", decision: "allow", at: 3 },
    ];
    await mount(h(TaskMarks, { tabId: "t1", onOpen }));
    const mark = root.querySelector(".ask-mark") as HTMLButtonElement;
    expect(mark.getAttribute("aria-label")).toBe("Camera and microphone allowed for this task. Site information");
    expect(mark.querySelectorAll("svg")).toHaveLength(2);
    await act(() => { mark.click(); });
    expect(onOpen).toHaveBeenCalledWith(mark);
    // Stopping it in site information takes the mark away.
    await act(() => { A.forgetTaskAnswer("t1", "https://meet.example.com", "camera+microphone"); });
    expect(root.querySelector(".ask-mark:not([data-own-no])")).toBeNull();
    A.noteTaskAnswer(tab(), "https://meet.example.com", "camera", "allow");
    await tick();
    expect(root.querySelector(".ask-mark:not([data-own-no])")).not.toBeNull();
    await act(() => { settings.value = { ...DEFAULT_SETTINGS }; });
    expect(root.querySelector(".ask-mark")).toBeNull();
  });
});

describe("Always allow in site information", () => {
  const site = { id: "t1", url: "https://meet.example.com/room", private: false, agent: false };

  it("turns the task's yes into a lasting allow for each permission it covered, on the page's own origin only", async () => {
    A.noteTaskAnswer(tab(), "https://meet.example.com", "camera+microphone", "allow");
    A.noteTaskAnswer(tab(), "https://ads.example.net", "geolocation", "allow");
    await mount(h(TaskPermissions, { tab: site, name: (p: string) => p }));
    // An embedded frame's yes can be stopped or blocked for good, but not allowed for good (site information could not list it).
    expect(root.querySelector('[aria-label="Always allow geolocation for ads.example.net"]')).toBeNull();
    expect(root.querySelector('[aria-label="Always block geolocation for ads.example.net"]')).not.toBeNull();
    await act(async () => { (root.querySelector('[aria-label="Always allow camera and microphone for meet.example.com"]') as HTMLButtonElement).click(); });
    expect(Live.sitePerms.value).toEqual({ "https://meet.example.com": { camera: "allow", microphone: "allow" } });
    expect(A.taskAnswers.value.map((x) => x.permission)).toEqual(["geolocation"]);
    await vi.waitFor(() => expect(store.size).toBe(1)); // saved after a look at what other windows stored
  });

  it("Always block covers each permission of the answer too", async () => {
    A.noteTaskAnswer(tab(), "https://meet.example.com", "camera+microphone", "deny");
    await mount(h(TaskPermissions, { tab: site, name: (p: string) => p }));
    expect(root.querySelector('[aria-label^="Always allow"]')).toBeNull(); // a no is never turned into an allow
    await act(async () => { (root.querySelector('[aria-label="Always block camera and microphone for meet.example.com"]') as HTMLButtonElement).click(); });
    expect(Live.sitePerms.value).toEqual({ "https://meet.example.com": { camera: "deny", microphone: "deny" } });
  });

  it("is never offered on a private tab or a tab an agent drives", async () => {
    A.noteTaskAnswer(tab(), "https://meet.example.com", "camera", "allow");
    await mount(h(TaskPermissions, { tab: { ...site, private: true }, name: (p: string) => p }));
    expect(root.textContent).not.toMatch(/Always allow|Allow for a while/);
    render(null, root);
    A.taskAnswers.value = [{ tabId: "t1", origin: "https://meet.example.com", permission: "camera", site: "example.com", run: "run1", decision: "allow", at: 1 }];
    await mount(h(TaskPermissions, { tab: { ...site, agent: true }, name: (p: string) => p }));
    expect(root.textContent).not.toMatch(/Always allow|Allow for a while/);
  });
});
