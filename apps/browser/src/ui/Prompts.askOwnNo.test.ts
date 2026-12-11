// @vitest-environment happy-dom
// Labs, Ask from where it asked, round fifty: the person's own Don't allow leaves a mark too, like every other answer. The button
// that asked keeps the struck chip (grey, each glyph struck through) and the address keeps a struck icon that opens site
// information, for as long as that no is the answer: the page changing, the same request answered again, the task ending or the
// switch going off take it away; Always block keeps it. It only shows: the engine gets the same no, and nothing else is answered.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";
import type { PermissionPrompt } from "../core/prompts";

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
    ui: { toast: vi.fn(), toastError: vi.fn() }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const { PermissionBar } = await import("./Prompts");
const { TaskMarks } = await import("./AskMarks");
const Live = await import("../live");
const M = await import("../askPageMarks");
const A = await import("../askWhere");
const { noMarkLabel } = await import("../core/askAnchor");

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  wv.answerPermission.mockClear(); store.clear();
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  Live.prompts.value = []; Live.sitePerms.value = {}; A.taskAnswers.value = []; A.onceAnswers.value = [];
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const mount = async (vnode: Parameters<typeof render>[0]) => { await act(() => { render(vnode, root); }); await tick(); await tick(); };
const click = async (label: string) => { await act(async () => { must([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)).click(); await new Promise((r) => setTimeout(r, 0)); }); await tick(); };
const ORIGIN = "https://meet.example.com";
const tab = (extra: Record<string, unknown> = {}) => ({ id: "t1", url: "https://meet.example.com/room", agent: false, ...extra });
const ask = (extra: Record<string, unknown> = {}) => {
  const p = { kind: "permission", requestId: "r1", wvId: "wv1", tabId: "t1", origin: ORIGIN, permission: "camera", at: Date.now(), ...extra } as PermissionPrompt;
  Live.queuePrompt(p);
  return p;
};
const element = { kind: "element", box: { x: 380, y: 300, w: 140, h: 36 }, name: "Join with camera", vw: 1000, vh: 580 };
const pageScript = (scripts: string[], found: unknown = element) => vi.fn(async (s: string) => { scripts.push(s); return s.includes("WANT=") && !s.includes("NO=") ? found : true; });
const isNoChip = (s: string) => s.includes("NO=true") && s.includes("PATHS=");
const isClearMark = (s: string) => s.includes("data-mini-ask-mark") && !s.includes("PATHS=");
type Args = { arm?: boolean; clear?: boolean; origin?: string; pressedWithin?: number; draw?: boolean; key?: string };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}

describe("Don't allow leaves the struck chip on the button that asked", () => {
  it("the page script draws it on the outlined control; the engine still gets no; it goes when the page changes", async () => {
    const scripts: string[] = [];
    await mount(h(PermissionBar, { prompt: ask({ requestId: "n1" }), extra: 0, privateTab: false, tab: tab(), evalPage: pageScript(scripts) }));
    await click("Don't allow");
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "n1", false);
    expect(wv.answerPermission).toHaveBeenCalledTimes(1);
    const chip = must(scripts.find(isNoChip));
    expect(chip).toContain('var ID="n1"');
    expect(chip).toContain("ONCE=true");
    expect(chip).toContain("data-no");
    expect(M.pageNoMarks()).toEqual([{ id: "n1" }]);
    // It is a no's chip, not a yes's mark.
    expect(M.pageYesMarks()).toEqual([]);
    // Same page: it stays. Another page on the same site: it goes, though the task's "Not this time" stays in site information.
    M.endPageMarks([{ id: "t1", url: "https://meet.example.com/room" }]);
    expect(M.pageNoMarks()).toHaveLength(1);
    M.endPageMarks([{ id: "t1", url: "https://meet.example.com/other" }]);
    expect(M.pageNoMarks()).toEqual([]);
    expect(scripts.some((s) => isClearMark(s) && s.includes('var ID="n1"'))).toBe(true);
  });

  it("answering the same request again takes it away; Always block keeps it until Ask again", async () => {
    const scripts: string[] = [];
    await mount(h(PermissionBar, { prompt: ask({ requestId: "n2" }), extra: 0, privateTab: false, tab: tab(), evalPage: pageScript(scripts) }));
    await click("Don't allow");
    expect(M.pageNoMarks()).toHaveLength(1);
    // Always block in site information: the task's answer becomes lasting, and the chip still says something true.
    await act(() => { Live.rememberAnswer(ORIGIN, "camera", "deny"); A.forgetTaskAnswer("t1", ORIGIN, "camera"); });
    expect(M.pageNoMarks()).toHaveLength(1);
    await act(() => { Live.forgetAnswer(ORIGIN, "camera"); });
    expect(M.pageNoMarks()).toEqual([]);

    render(null, root);
    await mount(h(PermissionBar, { prompt: ask({ requestId: "n3" }), extra: 0, privateTab: false, tab: tab(), evalPage: pageScript(scripts) }));
    await click("Don't allow");
    expect(M.pageNoMarks()).toHaveLength(1);
    await act(() => { A.noteTaskAnswer(tab(), ORIGIN, "camera", "allow"); });
    expect(M.pageNoMarks()).toEqual([]);
  });

  it("where the engine drew the outline, the engine takes it down and the page script draws the chip at the engine's box", async () => {
    const calls: Args[] = [];
    const scripts: string[] = [];
    const anchorPage = vi.fn(async (a: Args) => { calls.push(a); return a.origin ? { ...element, name: "Start video", armed: true } : { cleared: 1 }; });
    await mount(h(PermissionBar, { prompt: ask({ requestId: "n4", includes: ["camera", "microphone"] }), extra: 0, privateTab: false, tab: tab(), evalPage: pageScript(scripts), anchorPage }));
    await click("Don't allow");
    expect(calls).toContainEqual({ clear: true, key: "hold:n4" });
    // No engine mark: the engine's page layer has only the yes chip.
    expect(calls.some((c) => c.key?.startsWith("mark:"))).toBe(false);
    const chip = must(scripts.find((s) => s.includes('"before:no:n4"')));
    expect(chip).toContain("NO=true");
    expect(chip).toContain('AT={"x":380,"y":300,"w":140,"h":36}');
    expect(M.pageNoMarks()).toEqual([{ id: "n4", markId: "before:no:n4" }]);
    await act(() => { A.forgetTaskAnswer("t1", ORIGIN, "camera+microphone"); });
    expect(M.pageNoMarks()).toEqual([]);
    expect(scripts.some((s) => isClearMark(s) && s.includes('"before:no:n4"'))).toBe(true);
  });

  it("never on a private tab, for a frame, with nothing found, or after a yes; and it goes when the switch goes off", async () => {
    const scripts: string[] = [];
    await mount(h(PermissionBar, { prompt: ask({ requestId: "n5" }), extra: 0, privateTab: true, tab: tab(), evalPage: pageScript(scripts) }));
    await click("Don't allow");
    render(null, root);
    const frame = { kind: "frame", box: { x: 0, y: 0, w: 300, h: 200 }, name: "", vw: 1000, vh: 580 };
    await mount(h(PermissionBar, { prompt: ask({ requestId: "n6", origin: "https://ads.example" }), extra: 0, privateTab: false, tab: tab(), evalPage: pageScript(scripts, frame) }));
    await click("Don't allow");
    render(null, root);
    await mount(h(PermissionBar, { prompt: ask({ requestId: "n7" }), extra: 0, privateTab: false, tab: tab(), evalPage: pageScript(scripts, null) }));
    await click("Don't allow");
    expect(scripts.some(isNoChip)).toBe(false);
    expect(M.pageNoMarks()).toEqual([]);
    render(null, root);
    await mount(h(PermissionBar, { prompt: ask({ requestId: "n8" }), extra: 0, privateTab: false, tab: tab(), evalPage: pageScript(scripts) }));
    await click("Don't allow");
    expect(M.pageNoMarks()).toHaveLength(1);
    await act(() => { settings.value = { ...DEFAULT_SETTINGS }; });
    expect(M.pageNoMarks()).toEqual([]);
  });
});

describe("Don't allow leaves a struck mark in the address", () => {
  const no = (extra: Record<string, unknown> = {}) => ({ tabId: "t1", origin: ORIGIN, permission: "camera+microphone", site: "example.com", decision: "deny" as const, at: 1, ...extra });

  it("one struck icon per permission, that opens site information; never for a yes", async () => {
    A.taskAnswers.value = [no(), { ...no(), permission: "geolocation", decision: "allow", at: 2 }];
    const onOpen = vi.fn();
    await mount(h(TaskMarks, { tabId: "t1", onOpen }));
    const mark = root.querySelector("[data-own-no]") as HTMLButtonElement;
    expect(mark.getAttribute("aria-label")).toBe("You didn't allow camera and microphone on this site this time. Site information");
    expect(mark.querySelectorAll(".ask-mark-p.no")).toHaveLength(2);
    await act(() => { mark.click(); });
    expect(onOpen).toHaveBeenCalledWith(mark);
    // The yes keeps its own mark, unstruck.
    expect(root.querySelectorAll(".ask-mark:not([data-own-no]) .ask-mark-p.no")).toHaveLength(0);
  });

  it("goes when the task ends, the same request is answered again, or the switch goes off", async () => {
    A.taskAnswers.value = [no()];
    await mount(h(TaskMarks, { tabId: "t1", onOpen: vi.fn() }));
    expect(root.querySelector("[data-own-no]")).not.toBeNull();
    // Another tab's no is not this tab's.
    await mount(h(TaskMarks, { tabId: "t2", onOpen: vi.fn() }));
    expect(root.querySelector("[data-own-no]")).toBeNull();
    await mount(h(TaskMarks, { tabId: "t1", onOpen: vi.fn() }));
    // The tab leaves the site: the task ends.
    await act(() => { A.endFinishedTasks([{ id: "t1", url: "https://news.example.org/" }]); });
    expect(root.querySelector("[data-own-no]")).toBeNull();
    // Answered again, with a yes for the task: the no is replaced.
    await act(() => { A.taskAnswers.value = [no()]; });
    expect(root.querySelector("[data-own-no]")).not.toBeNull();
    await act(() => { A.noteTaskAnswer(tab(), ORIGIN, "camera+microphone", "allow"); });
    expect(root.querySelector("[data-own-no]")).toBeNull();
    await act(() => { A.taskAnswers.value = [no()]; });
    await act(() => { settings.value = { ...DEFAULT_SETTINGS }; });
    expect(root.textContent).toBe("");
    expect(root.querySelector("[data-own-no]")).toBeNull();
  });

  it("names up to three permissions in plain words", () => {
    expect(noMarkLabel(["geolocation"])).toBe("You didn't allow location on this site this time. Site information");
    expect(noMarkLabel(["camera", "microphone", "notifications"])).toBe("You didn't allow camera, microphone and notifications on this site this time. Site information");
  });
});
