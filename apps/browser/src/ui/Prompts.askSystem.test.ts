// @vitest-environment happy-dom
// Labs, Ask from where it asked, round seventy: on a Mac the card says, before the answer, that macOS may ask once more after a
// yes for the camera, microphone, location or screen, and stops saying it for a kind once a yes for it was given on this Mac. It is
// words only: the three answers and what the engine is told are unchanged. Never off a Mac, never with the switch off, and a
// private tab's yes is not kept.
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
const plat = { v: "mac" };

vi.mock("../state", () => ({ settings }));
vi.mock("../webview", () => ({ wv }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("@mini/sdk/shortcut", () => ({ detectPlatform: () => plat.v }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v); }, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn() }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const { PermissionBar } = await import("./Prompts");
const Live = await import("../live");
const A = await import("../askWhere");
const S = await import("../askSystem");
const { KV } = await import("../core/types");
const { ASK_GUARD_MS } = await import("../core/prompts");

let root: HTMLElement;
beforeEach(() => {
  vi.useRealTimers();
  root = document.createElement("div"); document.body.appendChild(root);
  wv.answerPermission.mockClear(); store.clear(); plat.v = "mac";
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  Live.prompts.value = []; Live.sitePerms.value = {}; A.taskAnswers.value = []; A.onceAnswers.value = []; S.systemAsked.value = [];
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const mount = async (vnode: ComponentChild) => { await act(() => { render(vnode, root); }); await tick(); await tick(); };
const tab = (extra: Record<string, unknown> = {}) => ({ id: "t1", url: "https://meet.example.com/room", agent: false, ...extra });
const ask = (extra: Record<string, unknown> = {}) => {
  const p = { kind: "permission", requestId: "r1", wvId: "wv1", tabId: "t1", origin: "https://meet.example.com", permission: "camera", at: Date.now(), ...extra } as PermissionPrompt;
  Live.queuePrompt(p);
  return p;
};
const note = () => root.querySelector("[data-os-note]")?.textContent ?? null;
const press = async (label: string) => {
  await act(async () => { await new Promise((r) => setTimeout(r, ASK_GUARD_MS + 20)); });
  await act(async () => { must([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label), label).click(); await new Promise((r) => setTimeout(r, 0)); });
  await tick();
};

describe("the macOS note on the card", () => {
  it("says, before the answer, that macOS may ask once more, and is read with the card", async () => {
    await mount(h(PermissionBar, { prompt: ask({ includes: ["camera", "microphone"] }), extra: 0, privateTab: false, tab: tab() }));
    expect(note()).toBe("After you allow, macOS may also ask once whether Mini can use your camera and microphone. If you say no there, the site gets nothing. You can change it later in System Settings, under Privacy & Security.");
    const card = must(root.querySelector(".ask-where"), "card");
    const described = must(root.querySelector(`#${card.getAttribute("aria-describedby")}`), "description");
    expect(described.querySelector("[data-os-note]")).not.toBeNull();
    // The answers are exactly the three, unchanged.
    expect([...root.querySelectorAll(".ask-acts button")].map((b) => b.textContent)).toEqual(["Allow once", "Allow for this task", "Don't allow"]);
  });

  it("is not said off a Mac, for what macOS doesn't guard, or with the switch off", async () => {
    plat.v = "windows";
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    expect(note()).toBeNull();
    render(null, root);
    plat.v = "mac";
    Live.prompts.value = [];
    await mount(h(PermissionBar, { prompt: ask({ requestId: "r2", permission: "notifications" }), extra: 0, privateTab: false, tab: tab() }));
    expect(note()).toBeNull();
    render(null, root);
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    Live.prompts.value = [];
    await mount(h(PermissionBar, { prompt: ask({ requestId: "r3" }), extra: 0, privateTab: false, tab: tab() }));
    expect(note()).toBeNull();
    expect(S.systemNoteFor({ permission: "camera" })).toBeNull();
  });

  it("a yes keeps the kind, so the next card for it says nothing; the engine gets the same yes", async () => {
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    await press("Allow once");
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", true);
    expect(wv.answerPermission).toHaveBeenCalledTimes(1);
    expect(S.systemAsked.value).toEqual(["camera"]);
    expect(store.get(KV.askSystem)).toEqual(["camera"]);
    render(null, root);
    Live.prompts.value = [];
    await mount(h(PermissionBar, { prompt: ask({ requestId: "r2", includes: ["camera", "microphone"] }), extra: 0, privateTab: false, tab: tab() }));
    expect(note()).toContain("whether Mini can use your microphone.");
  });

  it("Don't allow keeps nothing, and a private tab's yes is not kept", async () => {
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    await press("Don't allow");
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", false);
    expect(S.systemAsked.value).toEqual([]);
    render(null, root);
    Live.prompts.value = [];
    await mount(h(PermissionBar, { prompt: ask({ requestId: "r2" }), extra: 0, privateTab: true, tab: tab() }));
    expect(note()).not.toBeNull();
    await press("Allow once");
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r2", true);
    expect(S.systemAsked.value).toEqual([]);
    expect(store.has(KV.askSystem)).toBe(false);
  });

  it("reads back what was kept on this computer, only the kinds it knows", async () => {
    store.set(KV.askSystem, ["camera", "https://a.example"]);
    await S.loadSystemAsked();
    expect(S.systemAsked.value).toEqual(["camera"]);
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    expect(note()).toBeNull();
  });
});
