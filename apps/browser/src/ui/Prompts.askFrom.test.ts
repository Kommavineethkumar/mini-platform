// @vitest-environment happy-dom
// Labs, Ask from where it asked, round eighteen: site information lists what a site was allowed and where on the page it asked
// from. The card keeps what it already said (the control just used, or the embedded frame) with the answer; an Allow once is
// listed until the page changes; a lasting answer keeps where it asked from beside it; "Forget this site" takes every answer back.
// None of it answers a request or widens an answer.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, KV, type Settings } from "../core/types";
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
    ui: { toast: vi.fn() }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const { PermissionBar, TaskPermissions, AskedFromNote } = await import("./Prompts");
const Live = await import("../live");
const A = await import("../askWhere");
const { ASK_GUARD_MS, answerOnce, endOnce, answerForTask } = await import("../core/prompts");
const { askFromOf, askedFromLine, readAskFrom } = await import("../core/askAnchor");

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  wv.answerPermission.mockClear(); store.clear();
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  Live.prompts.value = []; Live.sitePerms.value = {}; Live.askedFrom.value = {}; A.taskAnswers.value = []; A.onceAnswers.value = [];
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const mount = async (vnode: ComponentChild) => { await act(() => { render(vnode, root); }); await tick(); await tick(); };
const armed = () => act(async () => { await new Promise((r) => setTimeout(r, ASK_GUARD_MS + 20)); });
const press = async (el: Element | null | undefined) => { await act(async () => { (el as HTMLButtonElement).click(); await new Promise((r) => setTimeout(r, 0)); }); };
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const tab = (extra: Record<string, unknown> = {}) => ({ id: "t1", url: "https://meet.example.com/room", agent: false, ...extra });
const site = { id: "t1", url: "https://meet.example.com/room", private: false, agent: false };
const ask = (extra: Record<string, unknown> = {}) => {
  const p = { kind: "permission", requestId: "r1", wvId: "wv1", tabId: "t1", origin: "https://meet.example.com", permission: "camera", at: Date.now(), ...extra } as PermissionPrompt;
  Live.queuePrompt(p);
  return p;
};
const element = { kind: "element", box: { x: 380, y: 300, w: 140, h: 36 }, name: "Join with camera", vw: 1000, vh: 580 };
/** The card in the Browser's frame, with a page script that finds the button just used. */
const card = async (props: Record<string, unknown> = {}) => {
  let n = 0;
  const evalPage = vi.fn(async () => (++n === 1 ? element : 1));
  await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab(), evalPage, ...props }));
};

describe("the rules", () => {
  it("keeps what the card said: the frame from the engine's origin first, else the control and who used it", () => {
    expect(askFromOf({ kind: "element", name: "Join with camera" }, null)).toEqual({ kind: "control", name: "Join with camera" });
    expect(askFromOf({ kind: "element", name: "Join" }, null, true)).toEqual({ kind: "control", name: "Join", agent: true });
    expect(askFromOf({ kind: "element", name: "x" }, "ads.example")).toEqual({ kind: "frame", site: "ads.example" });
    expect(askFromOf(null, "ads.example")).toEqual({ kind: "frame", site: "ads.example" });
    expect(askFromOf(null, null)).toBeUndefined();
    // A frame of the page's own site is not "another site's frame": nothing is said.
    expect(askFromOf({ kind: "frame", name: "" }, null)).toBeUndefined();
  });

  it("says it in plain words", () => {
    expect(askedFromLine({ kind: "control", name: "Join with camera" })).toBe("Asked when you used “Join with camera”");
    expect(askedFromLine({ kind: "control", name: "Join", agent: true })).toBe("Asked when the agent used “Join”");
    expect(askedFromLine({ kind: "control", name: "" })).toBe("Asked when you used a control on the page");
    expect(askedFromLine({ kind: "frame", site: "ads.example" })).toBe("Asked by an embedded frame from ads.example");
  });

  it("reads back only well-formed records, names tidied", () => {
    expect(readAskFrom({ kind: "control", name: "  Join\n with   camera " })).toEqual({ kind: "control", name: "Join with camera" });
    expect(readAskFrom({ kind: "frame", site: "ads.example" })).toEqual({ kind: "frame", site: "ads.example" });
    expect(readAskFrom({ kind: "frame", site: "a b/c" })).toBeNull();
    expect(readAskFrom({ kind: "control" })).toBeNull();
    expect(readAskFrom("x")).toBeNull();
    expect(readAskFrom([])).toBeNull();
  });

  it("an Allow once lasts on the list until the tab's address changes or it closes", () => {
    const a = answerOnce([], tab(), "https://meet.example.com", "camera", 1);
    expect(a).toEqual([{ tabId: "t1", url: "https://meet.example.com/room", origin: "https://meet.example.com", permission: "camera", at: 1 }]);
    expect(endOnce(a, [tab()])).toBe(a);
    expect(endOnce(a, [tab({ url: "https://meet.example.com/room#chat" })])).toEqual([]);
    expect(endOnce(a, [])).toEqual([]);
    // A tab on no web site keeps nothing.
    expect(answerOnce([], tab({ url: "mini://newtab" }), "https://meet.example.com", "camera", 1)).toEqual([]);
  });

  it("a task answer carries where it asked from, and nothing else changes", () => {
    const from = { kind: "control" as const, name: "Join" };
    const a = answerForTask([], tab(), "https://meet.example.com", "camera", "allow", 1, from);
    expect(a[0]).toMatchObject({ decision: "allow", from });
    expect(answerForTask([], tab(), "https://meet.example.com", "camera", "allow", 1)[0]).not.toHaveProperty("from");
  });
});

describe("the card keeps where it asked from with the answer", () => {
  it("Allow for this task: site information names the button", async () => {
    await card();
    await armed();
    await press(button("Allow for this task"));
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", true);
    expect(A.taskAnswers.value[0]).toMatchObject({ permission: "camera", decision: "allow", from: { kind: "control", name: "Join with camera" } });
    render(null, root);
    await mount(h(TaskPermissions, { tab: site, name: (p: string) => p }));
    expect(root.querySelector(".ask-from-line")?.textContent).toBe("Asked when you used “Join with camera”");
  });

  it("Don't allow by Escape keeps it too (the card's latest word, not its first)", async () => {
    await card();
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await new Promise((r) => setTimeout(r, 0)); });
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", false);
    expect(A.taskAnswers.value[0]).toMatchObject({ decision: "deny", from: { kind: "control", name: "Join with camera" } });
  });

  it("an embedded frame of another site is named by its site, from the engine's origin", async () => {
    await mount(h(PermissionBar, { prompt: ask({ origin: "https://cdn.ads.example" }), extra: 0, privateTab: false, tab: tab({ url: "https://www.news.example/story" }) }));
    await press(button("Don't allow"));
    expect(A.taskAnswers.value[0]?.from).toEqual({ kind: "frame", site: "ads.example" });
  });

  it("with nothing found, nothing is said", async () => {
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    await armed();
    await press(button("Allow for this task"));
    expect(A.taskAnswers.value[0]).not.toHaveProperty("from");
    render(null, root);
    await mount(h(TaskPermissions, { tab: site, name: (p: string) => p }));
    expect(root.querySelector(".ask-from-line")).toBeNull();
  });
});

describe("Allow once in site information", () => {
  it("is listed with where it asked from, offers no Stop, and is never applied to a later request", async () => {
    await card();
    await armed();
    await press(button("Allow once"));
    expect(wv.answerPermission).toHaveBeenCalledTimes(1);
    expect(A.taskAnswers.value).toEqual([]);
    expect(A.allowedForTask(tab(), "https://meet.example.com", "camera")).toBe(false);
    render(null, root);
    await mount(h(TaskPermissions, { tab: site, name: (p: string) => p }));
    expect(root.textContent).toContain("Allowed once on this page");
    expect(root.textContent).not.toContain("For this task");
    expect(root.querySelector(".ask-from-line")?.textContent).toBe("Asked when you used “Join with camera”");
    expect(root.querySelector('[aria-label^="Stop allowing"]')).toBeNull();
    expect(root.textContent).toContain("A yes given once can't be taken back. The site asks again next time.");
  });

  it("goes when the page changes", async () => {
    A.noteOnceAnswer(tab(), "https://meet.example.com", "camera");
    expect(A.onceAnswersOf("t1")).toHaveLength(1);
    A.endFinishedTasks([tab({ url: "https://meet.example.com/other" })]);
    expect(A.onceAnswersOf("t1")).toEqual([]);
  });

  it("Always allow, by the person's press, makes it lasting with where it asked from; private and agent tabs get no lasting answer", async () => {
    A.noteOnceAnswer(tab(), "https://meet.example.com", "camera+microphone", 1, { kind: "control", name: "Join with camera" });
    await mount(h(TaskPermissions, { tab: site, name: (p: string) => p }));
    await press(root.querySelector('[aria-label="Always allow camera and microphone for meet.example.com"]'));
    expect(Live.sitePerms.value).toEqual({ "https://meet.example.com": { camera: "allow", microphone: "allow" } });
    expect(Live.askedFromOf("https://meet.example.com", "camera")).toEqual({ kind: "control", name: "Join with camera" });
    expect(store.get(KV.askFrom)).toEqual({ "https://meet.example.com": { camera: { kind: "control", name: "Join with camera" }, microphone: { kind: "control", name: "Join with camera" } } });
    expect(A.onceAnswersOf("t1")).toEqual([]);
    for (const t of [{ ...site, private: true }, { ...site, agent: true }]) {
      A.noteOnceAnswer(tab(), "https://meet.example.com", "camera");
      render(null, root);
      await mount(h(TaskPermissions, { tab: t, name: (p: string) => p }));
      expect(button("Always allow")).toBeUndefined();
      expect(button("Always block")).toBeUndefined();
    }
  });

  it("is not kept with the switch off", () => {
    settings.value = { ...DEFAULT_SETTINGS };
    A.noteOnceAnswer(tab(), "https://meet.example.com", "camera");
    expect(A.onceAnswers.value).toEqual([]);
  });
});

describe("remembered answers keep where they asked from", () => {
  it("shown beside the answer with the switch on, gone with Ask again, and dropped when answered again without one", async () => {
    Live.rememberAnswer("https://meet.example.com", "camera", "allow", undefined, { kind: "frame", site: "ads.example" });
    await mount(h(AskedFromNote, { origin: "https://meet.example.com", permission: "camera" }));
    expect(root.textContent).toBe("Asked by an embedded frame from ads.example");
    settings.value = { ...DEFAULT_SETTINGS };
    await tick();
    expect(root.textContent).toBe("");
    Live.forgetAnswer("https://meet.example.com", "camera");
    expect(Live.askedFrom.value).toEqual({});
    Live.rememberAnswer("https://meet.example.com", "camera", "allow", undefined, { kind: "control", name: "Join" });
    // The classic bar remembers with no place: the old place would be wrong, so it goes.
    Live.rememberAnswer("https://meet.example.com", "camera", "deny");
    expect(Live.askedFromOf("https://meet.example.com", "camera")).toBeUndefined();
  });

  it("is kept per profile, like the answers", () => {
    Live.rememberAnswer("https://meet.example.com", "camera", "allow", "project-a", { kind: "control", name: "Join" });
    expect(Live.askedFromOf("https://meet.example.com", "camera")).toBeUndefined();
    expect(Live.askedFromOf("https://meet.example.com", "camera", "project-a")).toEqual({ kind: "control", name: "Join" });
  });

  it("Forget this site takes back every answer and where it asked from", () => {
    Live.rememberAnswer("https://meet.example.com", "camera", "allow", undefined, { kind: "control", name: "Join" });
    Live.rememberAnswer("https://meet.example.com", "geolocation", "deny");
    Live.rememberAnswer("https://other.example", "camera", "deny", undefined, { kind: "control", name: "Go" });
    Live.forgetSiteAnswers("https://meet.example.com");
    expect(Live.sitePerms.value).toEqual({ "https://other.example": { camera: "deny" } });
    expect(Object.keys(Live.askedFrom.value)).toEqual(["https://other.example"]);
  });

  it("reads back only well-formed records", async () => {
    store.set(KV.askFrom, { "https://a.example": { camera: { kind: "control", name: "Join" }, bad: { kind: "nope" } }, "https://b.example": "x", "https://c.example": { camera: 3 } });
    await Live.loadAskedFrom();
    expect(Live.askedFrom.value).toEqual({ "https://a.example": { camera: { kind: "control", name: "Join" } } });
  });
});
