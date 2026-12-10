// @vitest-environment happy-dom
// Labs, Ask from where it asked, round twenty: the card is the four-cell form (What, Where, Cost, Undo, in that order). The cells
// are words only: the three answers, the click guard and what is kept are exactly as before. With the switch off, no cells.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";
import type { PermissionPrompt } from "../core/prompts";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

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

const { PermissionBar } = await import("./Prompts");
const Live = await import("../live");
const A = await import("../askWhere");
const { ASK_GUARD_MS } = await import("../core/prompts");

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  wv.answerPermission.mockClear(); store.clear();
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  Live.prompts.value = []; Live.sitePerms.value = {}; A.taskAnswers.value = []; A.onceAnswers.value = [];
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const mount = async (vnode: ComponentChild, into: HTMLElement = root) => { await act(() => { render(vnode, into); }); await tick(); await tick(); };
const tab = (extra: Record<string, unknown> = {}) => ({ id: "t1", url: "https://meet.example.com/room", agent: false, ...extra });
const ask = (extra: Record<string, unknown> = {}) => {
  const p = { kind: "permission", requestId: "r1", wvId: "wv1", tabId: "t1", origin: "https://meet.example.com", permission: "camera", at: Date.now(), ...extra } as PermissionPrompt;
  Live.queuePrompt(p);
  return p;
};
const cells = () => [...root.querySelectorAll(".ask-cells .ask-cell")].map((c) => [c.querySelector("dt")?.textContent, c.querySelector("dd")?.textContent]);
const cell = (name: string) => root.querySelector(`.ask-cell[data-cell="${name}"] dd`)?.textContent ?? null;

describe("the four cells", () => {
  it("answers What, Where, Cost and Undo in that order, from the request and the tab", async () => {
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    expect(cells()).toEqual([
      ["What", "Camera for meet.example.com"],
      ["Where", "This tab. Mini couldn't tell which part of the page asked."],
      ["Cost", "meet.example.com sees live video from your camera while the page uses it."],
      ["Undo", "Allow once can't be taken back, and the site asks again next time. “For this task” lasts while this tab stays on example.com; Stop in site information ends it sooner."],
    ]);
    // Inside a description list, read with the card.
    expect(root.querySelector("dl.ask-cells")?.closest("[id^='ask-']")).not.toBeNull();
    expect(root.querySelector(".ask-where")?.getAttribute("aria-describedby")).toBe("ask-r1");
    // Nothing waiting and nobody waiting: no extra line.
    expect(root.querySelector(".ask-sub")).toBeNull();
  });

  it("an embedded frame: Where says so, and Cost names the frame's site, the one that gets it", async () => {
    await mount(h(PermissionBar, { prompt: ask({ origin: "https://ads.example", top: "https://news.example/story", includes: ["camera", "microphone"] }), extra: 0, privateTab: false, tab: tab({ url: "https://news.example/story" }) }));
    expect(cell("what")).toBe("Camera and microphone for ads.example");
    expect(root.querySelector('.ask-cell[data-cell="where"] .ask-frame')?.textContent).toBe("Asked by an embedded frame from ads.example, not by news.example itself.");
    expect(cell("where")).not.toContain("couldn't tell");
    expect(cell("cost")).toBe("ads.example sees live video from your camera while the page uses it. ads.example hears your microphone while the page uses it.");
    expect(cell("undo")).toContain("stays on news.example;");
  });

  it("the control the page says was used goes in Where", async () => {
    const col = document.createElement("div"); root.appendChild(col);
    const evalPage = vi.fn(async () => ({ kind: "element", box: { x: 380, y: 300, w: 140, h: 36 }, name: "Join with camera", vw: 1000, vh: 580 }));
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab(), evalPage }), col);
    expect(root.querySelector('.ask-cell[data-cell="where"] .ask-from')?.textContent).toBe("Asked right after you used “Join with camera”, outlined on the page.");
    expect(cell("where")).not.toContain("couldn't tell");
  });

  it("a run's tab: Undo says the task's yes also ends with the run, and who is waiting stays under the cells", async () => {
    await mount(h(PermissionBar, { prompt: ask({ waiting: { label: "Sam's task", since: Date.now() } }), extra: 2, privateTab: false, tab: tab({ agent: true }) }));
    expect(cell("undo")).toContain("stays on example.com and this task runs;");
    expect(root.querySelector(".ask-sub")?.textContent).toBe("Sam's task is waiting for your answer. 2 more waiting.");
  });

  it("changes no answer: the same three buttons, the guard still holds Allow, and Allow once is kept as before", async () => {
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    const btn = (l: string) => must([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === l), `button ${l}`);
    expect([...root.querySelectorAll(".ask-acts button")].map((b) => b.textContent)).toEqual(["Allow once", "Allow for this task", "Don't allow"]);
    expect(btn("Allow once").disabled).toBe(true);
    await act(async () => { btn("Allow once").click(); });
    expect(wv.answerPermission).not.toHaveBeenCalled();
    await act(async () => { await new Promise((r) => setTimeout(r, ASK_GUARD_MS + 20)); });
    await act(async () => { btn("Allow once").click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", true);
    expect(A.taskAnswers.value).toEqual([]);
    expect(A.onceAnswers.value).toHaveLength(1);
  });

  it("with the switch off, the old bar has no cells", async () => {
    settings.value = { ...DEFAULT_SETTINGS };
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    expect(root.querySelector(".ask-cells")).toBeNull();
  });
});
