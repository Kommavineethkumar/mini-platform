// @vitest-environment happy-dom
// Labs, Ask from where it asked, round twenty-three: a site's lasting answers leave a mark in the address that opens site
// information, and a request one of them settled without a card is said there for a few seconds. Shown only: nothing here answers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const store = new Map<string, unknown>();

vi.mock("../state", () => ({ settings }));
vi.mock("../webview", () => ({ wv: { answerPermission: vi.fn(async () => ({})) } }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v); }, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn() }, cap: vi.fn(async () => ({})), on: () => () => {}, handle: () => {},
  },
}));

const { TaskMarks } = await import("./AskMarks");
type MarkTab = import("./AskMarks").MarkTab;
const Live = await import("../live");
const A = await import("../askWhere");
const { AS_BEFORE_MS } = await import("../core/askBefore");

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  store.clear();
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  Live.sitePerms.value = {}; A.taskAnswers.value = []; A.onceAnswers.value = []; A.answeredAsBefore.value = {};
});
afterEach(() => { vi.useRealTimers(); render(null, root); root.remove(); document.body.innerHTML = ""; });

const own = { id: "t1", url: "https://meet.example.com/room", private: false, agent: false };
const mount = async (tab: MarkTab, onOpen = vi.fn()) => { await act(() => { render(h(TaskMarks, { tabId: tab.id, tab, onOpen }), root); }); return onOpen; };
const mark = () => root.querySelector(".ask-mark-site") as HTMLButtonElement | null;
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const status = () => root.querySelector('[role="status"]')?.textContent ?? "";

describe("the mark a site's lasting answers leave in the address", () => {
  it("shows the page's own lasting answers, struck when not allowed, and opens site information", async () => {
    Live.rememberAnswer("https://meet.example.com", "camera", "allow");
    Live.rememberAnswer("https://meet.example.com", "geolocation", "deny");
    Live.rememberAnswer("https://other.example", "microphone", "allow");
    const onOpen = await mount(own);
    const m = must(mark(), "site mark");
    expect(m.getAttribute("aria-label")).toBe("Camera allowed, location not allowed for meet.example.com. Site information changes them");
    expect(m.querySelectorAll(".ask-mark-p")).toHaveLength(2);
    expect(m.querySelectorAll(".ask-mark-p.no")).toHaveLength(1);
    await act(() => { m.click(); });
    expect(onOpen).toHaveBeenCalledWith(m);
    // Ask again in site information takes it off the mark; with none left there is no mark.
    await act(() => { Live.forgetAnswer("https://meet.example.com", "geolocation"); });
    expect(mark()?.querySelectorAll(".ask-mark-p")).toHaveLength(1);
    await act(() => { Live.forgetSiteAnswers("https://meet.example.com"); });
    expect(mark()).toBeNull();
  });

  it("is per profile, and never on a private or agent tab, or with the switch off", async () => {
    Live.rememberAnswer("https://meet.example.com", "camera", "allow", "work");
    await mount(own);
    expect(mark()).toBeNull();
    await mount({ ...own, profile: "work" });
    expect(mark()).not.toBeNull();
    Live.rememberAnswer("https://meet.example.com", "camera", "allow");
    await mount({ ...own, private: true });
    expect(mark()).toBeNull();
    await mount({ ...own, agent: true });
    expect(mark()).toBeNull();
    await mount(own);
    expect(mark()).not.toBeNull();
    await act(() => { settings.value = { ...DEFAULT_SETTINGS }; });
    expect(mark()).toBeNull();
    expect(root.textContent).toBe("");
  });

  it("keeps the task's mark beside it", async () => {
    Live.rememberAnswer("https://meet.example.com", "geolocation", "deny");
    A.noteTaskAnswer(own, "https://meet.example.com", "camera", "allow");
    await mount(own);
    expect(root.querySelectorAll(".ask-mark")).toHaveLength(2);
    expect(root.querySelector(".ask-mark:not(.ask-mark-site)")?.getAttribute("aria-label")).toBe("Camera allowed for this task. Site information");
  });
});

describe("a request settled as before", () => {
  it("says so on the mark and to screen readers for a few seconds, then goes quiet", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    Live.rememberAnswer("https://meet.example.com", "camera", "allow");
    await mount(own);
    expect(mark()?.classList.contains("as-before")).toBe(false);
    expect(status()).toBe("");
    await act(() => { A.noteAnsweredAsBefore(own, "https://meet.example.com", ["camera"], "allow"); });
    expect(mark()?.classList.contains("as-before")).toBe(true);
    expect(mark()?.textContent).toBe("Allowed as before");
    expect(status()).toBe("meet.example.com asked for your camera again. Allowed, as you chose before. The mark in the address changes it.");
    await act(() => { vi.advanceTimersByTime(AS_BEFORE_MS + 50); });
    expect(mark()?.classList.contains("as-before")).toBe(false);
    expect(status()).toBe("");
    // The lasting answer itself is unchanged: the mark only showed it.
    expect(Live.sitePerms.value).toEqual({ "https://meet.example.com": { camera: "allow" } });
  });

  it("is noted only for the page's own origin on the person's own tab, with the switch on", () => {
    A.noteAnsweredAsBefore(own, "https://ads.example.net", ["camera"], "deny");
    A.noteAnsweredAsBefore({ ...own, private: true }, "https://meet.example.com", ["camera"], "deny");
    A.noteAnsweredAsBefore({ ...own, agent: true }, "https://meet.example.com", ["camera"], "deny");
    expect(A.answeredAsBefore.value).toEqual({});
    settings.value = { ...DEFAULT_SETTINGS };
    A.noteAnsweredAsBefore(own, "https://meet.example.com", ["camera"], "deny");
    expect(A.answeredAsBefore.value).toEqual({});
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
    A.noteAnsweredAsBefore(own, "https://meet.example.com", ["camera"], "deny", 5);
    expect(A.answeredAsBefore.value).toEqual({ t1: { tabId: "t1", origin: "https://meet.example.com", permissions: ["camera"], decision: "deny", at: 5 } });
    // The switch going off forgets it.
    settings.value = { ...DEFAULT_SETTINGS };
    expect(A.answeredAsBefore.value).toEqual({});
  });
});
