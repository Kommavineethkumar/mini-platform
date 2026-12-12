// @vitest-environment happy-dom
// Labs, Ask from where it asked, round sixty-six: a pop-up that is sent on to another site as it opens keeps its mark in the
// address, and site information says where it was sent on from. It only shows: the pop-up opened before any of this ran.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";
import { POPUP_SETTLE_MS } from "../core/askPopup";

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

const { notePopup, followPopupEvent } = await import("../askPopup");
const PM = await import("../askPopupMarks");
const { TaskPermissions } = await import("./Prompts");
const { TaskMarks } = await import("./AskMarks");
const W = await import("../askWhere");

const opener = { id: "t1", url: "https://news.example/story", private: false, agent: false };
const signIn = { id: "t2", url: "https://accounts.example/signin", private: false, agent: false };
const pressed = (n: string) => ({ kind: "element", box: { x: 10, y: 10, w: 80, h: 24 }, name: n, vw: 800, vh: 600 });
const how = { run: async () => null, engine: async () => pressed("Sign in"), toast: () => {} };
const event = () => ({ opener, tabId: "t2", url: "https://news.example/auth/start", front: true, plain: "news.example opened in a new tab", at: Date.now() });

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  W.popupFroms.value = []; W.taskAnswers.value = []; W.onceAnswers.value = []; W.agentNoes.value = [];
  PM.resetPopupOpenerMarksForTests();
});
afterEach(() => { vi.useRealTimers(); render(null, root); root.remove(); document.body.innerHTML = ""; });

const mount = async (tab: typeof signIn) => { await act(() => { render(h(TaskMarks, { tabId: tab.id, tab, onOpen: vi.fn() }), root); }); };
const mark = () => root.querySelector("[data-popup-mark]");

describe("a pop-up sent on as it opens", () => {
  it("keeps its mark on the site it lands on, and site information says where it started", async () => {
    await notePopup(event(), how);
    followPopupEvent("t2", { event: "navigated", url: signIn.url });
    followPopupEvent("t2", { event: "loaded" });
    await mount(signIn);
    expect(mark()?.textContent).toBe("from news.example");
    await act(() => { render(h(TaskPermissions, { tab: signIn, name: (p: string) => p }), root); });
    const sec = root.querySelector("[data-popup-from]") as HTMLElement;
    expect(sec.querySelector("[data-popup-via]")?.textContent).toBe("It first opened news.example, which sent it on to accounts.example.");
    expect(sec.querySelector("button")).toBeNull();
    expect(wv.answerPermission).not.toHaveBeenCalled();
  });

  it("follows a redirect that already happened while Mini looked at the opener", async () => {
    await notePopup(event(), { ...how, tabAt: () => ({ url: signIn.url, loaded: false }) });
    await mount(signIn);
    expect(mark()).not.toBeNull();
  });

  it("loses the mark as before when the person goes on to another site after it settled", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await notePopup(event(), how);
    followPopupEvent("t2", { event: "navigated", url: signIn.url, loading: false });
    vi.setSystemTime(Date.now() + POPUP_SETTLE_MS + 50);
    followPopupEvent("t2", { event: "navigated", url: "https://elsewhere.example/" });
    await mount({ ...signIn, url: "https://elsewhere.example/" });
    expect(mark()).toBeNull();
  });

  it("follows nothing with the switch off, and a private pop-up keeps nothing", async () => {
    await notePopup({ ...event(), opener: { ...opener, private: true } }, how);
    followPopupEvent("t2", { event: "navigated", url: signIn.url });
    expect(W.popupFroms.value).toEqual([]);
    await notePopup(event(), how);
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    await act(async () => {});
    W.followPopup("t2", { url: signIn.url });
    expect(W.popupFroms.value).toEqual([]);
    await mount(signIn);
    expect(mark()).toBeNull();
  });
});
