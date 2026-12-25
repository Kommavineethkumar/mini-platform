// Labs, Ask from where it asked (browse.html#ask-where): with `labsAskWhere` off the permission bar is the old Allow / Block bar;
// on, a card under the address offers Allow once, Allow for this task and Don't allow, Escape answers Don't allow, and only
// "for this task" is kept (in askWhere.ts, never stored), until the tab closes, leaves the site or the run lets go.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const store = new Map<string, unknown>();
const wv = { answerPermission: vi.fn(async (..._a: unknown[]) => ({})) };
const toast = vi.fn();

vi.mock("../state", () => ({ settings }));
vi.mock("../webview", () => ({ wv }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v); }, delete: async () => {}, list: async () => [] },
    ui: { toast }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const { PermissionBar, TaskPermissions, cardMayTakeFocus } = await import("./Prompts");
const Live = await import("../live");
const A = await import("../askWhere");
const { ASK_GUARD_MS, embeddedAsker, endTasks, parsePrompt, permissionKey, permissionsPhrase, registrableDomain, originParts, taskAllows } = await import("../core/prompts");

let root: HTMLElement;
const on = () => { settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true }; };
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  wv.answerPermission.mockClear(); toast.mockClear(); store.clear();
  settings.value = { ...DEFAULT_SETTINGS };
  Live.prompts.value = []; Live.sitePerms.value = {}; A.taskAnswers.value = []; A.onceAnswers.value = [];
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

const mount = async (vnode: any) => { await act(() => { render(vnode, root); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
/** Wait out the card's click guard (the Allow buttons ignore presses for ASK_GUARD_MS after it appears). */
const armed = async () => { await act(async () => { await new Promise((r) => setTimeout(r, ASK_GUARD_MS + 20)); }); };
const buttons = () => [...root.querySelectorAll("button")].map((b) => b.textContent?.trim());
const click = async (label: string) => { await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!.click(); await new Promise((r) => setTimeout(r, 0)); }); };
const tab = (extra: Record<string, unknown> = {}) => ({ id: "t1", url: "https://maps.example.com/route", agent: false, ...extra });
const ask = (extra: Record<string, unknown> = {}) => {
  const p = { kind: "permission", requestId: "r1", wvId: "wv1", tabId: "t1", origin: "https://www.maps.example.com", permission: "geolocation", at: Date.now(), ...extra } as never;
  Live.queuePrompt(p);
  return p;
};

describe("with the switch off (the default)", () => {
  it("is the old bar: Block, Allow and a remember box; no card, nothing kept for a task", async () => {
    expect(DEFAULT_SETTINGS.labsAskWhere).toBe(false);
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    expect(buttons()).toEqual(["Block", "Allow"]);
    expect(root.querySelector('input[type="checkbox"]')).not.toBeNull();
    expect(root.querySelector(".ask-where")).toBeNull();
    expect(root.querySelector('[role="alertdialog"]')?.getAttribute("aria-label")).toBe("maps.example.com wants to know your location");
    await click("Allow");
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", true);
    expect(A.taskAnswers.value).toEqual([]);
    A.noteTaskAnswer(tab(), "https://www.maps.example.com", "geolocation", "allow");
    expect(A.taskAnswers.value).toEqual([]);
    expect(A.allowedForTask(tab(), "https://www.maps.example.com", "geolocation")).toBe(false);
  });
});

describe("with the switch on", () => {
  beforeEach(on);

  it("draws a card naming the site (its registrable domain in bold) and the permission, with the three answers in keyboard order", async () => {
    await mount(h(PermissionBar, { prompt: ask(), extra: 1, privateTab: false, tab: tab() }));
    const card = root.querySelector(".ask-where")!;
    expect(card.getAttribute("role")).toBe("alertdialog");
    expect(card.getAttribute("aria-label")).toBe("maps.example.com wants to know your location");
    expect(card.querySelector("b")?.textContent).toBe("example.com");
    expect(card.textContent).toContain("maps.example.com wants to know your location");
    expect(card.textContent).toContain("1 more waiting");
    expect(buttons()).toEqual(["Allow once", "Allow for this task", "Don't allow"]);
    expect(root.querySelector('input[type="checkbox"]')).toBeNull();
    // The card itself takes focus, not a button: Tab then reaches Allow once first, and a stray Enter allows nothing.
    expect(document.activeElement).toBe(card);
  });

  it("Allow once allows this request only: nothing is remembered or kept for the task", async () => {
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    await armed();
    await click("Allow once");
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", true);
    expect(Live.prompts.value).toEqual([]);
    expect(Live.sitePerms.value).toEqual({});
    expect(A.taskAnswers.value).toEqual([]);
    expect(A.allowedForTask(tab(), "https://www.maps.example.com", "geolocation")).toBe(false);
  });

  it("Allow for this task allows now and again on this tab while it stays on the site; never stored for the site", async () => {
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    await armed();
    await click("Allow for this task");
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", true);
    expect(Live.sitePerms.value).toEqual({});
    expect(store.size).toBe(0);
    expect(A.taskAnswers.value).toEqual([expect.objectContaining({ tabId: "t1", origin: "https://www.maps.example.com", permission: "geolocation", site: "example.com", decision: "allow" })]);
    expect(A.allowedForTask(tab({ url: "https://example.com/other" }), "https://www.maps.example.com", "geolocation")).toBe(true);
    // Another permission, another origin or another tab is not covered.
    expect(A.allowedForTask(tab(), "https://www.maps.example.com", "camera")).toBe(false);
    expect(A.allowedForTask(tab(), "https://ads.example.net", "geolocation")).toBe(false);
    expect(A.allowedForTask(tab({ id: "t2" }), "https://www.maps.example.com", "geolocation")).toBe(false);
  });

  it("the task ends when the tab moves to another site or closes", async () => {
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    await armed();
    await click("Allow for this task");
    A.endFinishedTasks([tab({ url: "https://www.example.com/next" })]); // same site: still going
    expect(A.taskAnswers.value).toHaveLength(1);
    expect(A.allowedForTask(tab({ url: "https://other.example.org/" }), "https://www.maps.example.com", "geolocation")).toBe(false);
    A.endFinishedTasks([tab({ url: "https://other.example.org/" })]); // another site: gone, and coming back asks again
    expect(A.taskAnswers.value).toEqual([]);
    expect(A.allowedForTask(tab(), "https://www.maps.example.com", "geolocation")).toBe(false);
    A.noteTaskAnswer(tab(), "https://www.maps.example.com", "geolocation", "allow");
    A.endFinishedTasks([]); // the tab closed
    expect(A.taskAnswers.value).toEqual([]);
  });

  it("on a tab an agent run drives, the task is also that run: it ends when the run lets go", async () => {
    const agentTab = tab({ agent: true, run: { id: "run1" } });
    await mount(h(PermissionBar, { prompt: ask({ agent: true, waiting: { run: "run1", label: "Sam's task", since: Date.now() } }), extra: 0, privateTab: false, tab: agentTab }));
    expect(root.textContent).toContain("Sam's task is waiting for your answer");
    await armed();
    await click("Allow for this task");
    expect(A.taskAnswers.value[0]).toMatchObject({ run: "run1" });
    expect(A.allowedForTask(agentTab, "https://www.maps.example.com", "geolocation")).toBe(true);
    expect(A.allowedForTask(tab({ agent: true, run: { id: "run2" } }), "https://www.maps.example.com", "geolocation")).toBe(false);
    expect(A.allowedForTask(tab({ agent: false, run: { id: "run1" } }), "https://www.maps.example.com", "geolocation")).toBe(false);
    A.endFinishedTasks([tab({ agent: false, run: { id: "run1" } })]);
    expect(A.taskAnswers.value).toEqual([]);
  });

  it("Don't allow answers no this time; nothing lasting, and the next request asks again", async () => {
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    await click("Don't allow");
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", false);
    expect(Live.prompts.value).toEqual([]);
    expect(Live.sitePerms.value).toEqual({});
    expect(A.allowedForTask(tab(), "https://www.maps.example.com", "geolocation")).toBe(false);
    expect(A.taskAnswers.value).toEqual([expect.objectContaining({ decision: "deny" })]);
  });

  it("Escape answers Don't allow, once", async () => {
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(wv.answerPermission).toHaveBeenCalledTimes(1);
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", false);
    expect(Live.prompts.value).toEqual([]);
  });

  it("Escape typed in another field (the address) is not an answer", async () => {
    const field = document.createElement("input");
    document.body.appendChild(field);
    field.focus();
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    expect(document.activeElement).toBe(field);
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await new Promise((r) => setTimeout(r, 0)); });
    expect(wv.answerPermission).not.toHaveBeenCalled();
  });

  it("round twenty-six: a card in a pane the person is not in never takes focus; it takes it when they come back", async () => {
    // A split: the Browser pane is not focused, so its document has nothing focused and no focus of its own.
    const has = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    const card = root.querySelector(".ask-where");
    expect(document.activeElement).not.toBe(card);
    // The person moves to the Browser pane: the waiting card takes focus then, so Tab and Escape reach it.
    has.mockReturnValue(true);
    await act(async () => { window.dispatchEvent(new Event("focus")); await new Promise((r) => setTimeout(r, 0)); });
    expect(document.activeElement).toBe(card);
    // Coming back never takes focus from a field they moved to, nor after the card was answered.
    const field = document.createElement("input");
    document.body.appendChild(field);
    field.focus();
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(document.activeElement).toBe(field);
    has.mockRestore();
    expect(wv.answerPermission).not.toHaveBeenCalled();
  });

  it("cardMayTakeFocus: only from nothing, and only while the Browser's own document has focus", () => {
    const body = {} as HTMLElement, field = {} as Element;
    expect(cardMayTakeFocus({ activeElement: body, body, hasFocus: () => true })).toBe(true);
    expect(cardMayTakeFocus({ activeElement: null, body, hasFocus: () => true })).toBe(true);
    expect(cardMayTakeFocus({ activeElement: body, body, hasFocus: () => false })).toBe(false);
    expect(cardMayTakeFocus({ activeElement: field, body, hasFocus: () => true })).toBe(false);
    // An engine with no hasFocus is treated as focused, as before.
    expect(cardMayTakeFocus({ activeElement: body, body })).toBe(true);
  });

  it("hangs from the address field when there is one", async () => {
    const br = document.createElement("div"); br.className = "br";
    const omni = document.createElement("div"); omni.className = "omni";
    (omni as any).getBoundingClientRect = () => ({ left: 132, top: 0, width: 400, height: 28, right: 532, bottom: 28 });
    const slot = document.createElement("div");
    (slot as any).getBoundingClientRect = () => ({ left: 12, top: 0, width: 900, height: 600, right: 912, bottom: 600 });
    br.append(omni, slot); root.appendChild(br);
    await act(() => { render(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }), slot); });
    const card = slot.querySelector(".ask-where") as HTMLElement;
    expect(card.classList.contains("anchored")).toBe(true);
    expect(card.style.getPropertyValue("--ask-x")).toBe("120px");
    render(null, slot);
  });

  it("site information lists the task's answers: Stop takes a yes back, Always block is the lasting block", async () => {
    const site = { id: "t1", url: "https://maps.example.com/route", private: false, agent: false };
    A.noteTaskAnswer(tab(), "https://www.maps.example.com", "geolocation", "allow");
    A.noteTaskAnswer(tab(), "https://www.maps.example.com", "camera", "deny");
    await mount(h(TaskPermissions, { tab: site, name: (p: string) => p }));
    expect(root.textContent).toContain("For this task");
    expect(root.textContent).toContain("geolocation for maps.example.com");
    expect(root.querySelector('[aria-label="Stop allowing camera for maps.example.com"]')).toBeNull();
    await act(async () => { (root.querySelector('[aria-label="Stop allowing geolocation for maps.example.com"]') as HTMLButtonElement).click(); });
    expect(A.taskAnswers.value.map((x) => x.permission)).toEqual(["camera"]);
    await act(async () => { (root.querySelector('[aria-label="Always block camera for maps.example.com"]') as HTMLButtonElement).click(); });
    expect(Live.sitePerms.value).toEqual({ "https://www.maps.example.com": { camera: "deny" } });
    expect(A.taskAnswers.value).toEqual([]);
    // A private tab never gets a lasting block from here.
    A.noteTaskAnswer(tab(), "https://www.maps.example.com", "camera", "deny");
    render(null, root);
    await mount(h(TaskPermissions, { tab: { ...site, private: true }, name: (p: string) => p }));
    expect([...root.querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Always block");
  });

  it("a click in the first moments can't approve: the Allow buttons wait out the guard; Don't allow works at once", async () => {
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    const allow = () => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Allow once")!;
    expect(allow().disabled).toBe(true);
    // A press meant for the page lands on the card as it appears: nothing is answered.
    await click("Allow once");
    await click("Allow for this task");
    expect(wv.answerPermission).not.toHaveBeenCalled();
    expect(Live.prompts.value).toHaveLength(1);
    expect(A.taskAnswers.value).toEqual([]);
    await act(async () => { await new Promise((r) => setTimeout(r, ASK_GUARD_MS - 200)); });
    expect(allow().disabled).toBe(true); // still inside the 600 ms
    await armed();
    expect(allow().disabled).toBe(false);
    await click("Allow once");
    expect(wv.answerPermission).toHaveBeenCalledTimes(1);
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", true);
  });

  it("Don't allow is never guarded", async () => {
    await mount(h(PermissionBar, { prompt: ask(), extra: 0, privateTab: false, tab: tab() }));
    expect([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Don't allow")!.disabled).toBe(false);
    await click("Don't allow");
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", false);
  });

  it("names an embedded frame from another site as the asker, and puts no answer first", async () => {
    const news = tab({ url: "https://www.news.example/story" });
    await mount(h(PermissionBar, { prompt: ask({ origin: "https://cdn.ads.example", permission: "camera" }), extra: 0, privateTab: false, tab: news }));
    const card = root.querySelector(".ask-where")!;
    expect(card.querySelector("b")?.textContent).toBe("ads.example");
    expect(card.querySelector(".ask-frame")?.textContent).toBe("Asked by an embedded frame from ads.example, not by news.example itself.");
    expect(card.getAttribute("aria-label")).toBe("cdn.ads.example, embedded in news.example, wants to use your camera");
    // "For this task" is the page's site, which is what the task is scoped to.
    expect(card.textContent).toContain("lasts while this tab stays on news.example");
    expect(root.querySelector(".btn.primary")).toBeNull();
    // A task yes covers that frame's origin only, never the page's own.
    await armed();
    await click("Allow for this task");
    expect(A.allowedForTask(news, "https://cdn.ads.example", "camera")).toBe(true);
    expect(A.allowedForTask(news, "https://www.news.example", "camera")).toBe(false);
  });

  it("says nothing extra when the page's own site (a subdomain included) asked", async () => {
    await mount(h(PermissionBar, { prompt: ask({ origin: "https://maps.example.com" }), extra: 0, privateTab: false, tab: tab({ url: "https://www.example.com/" }) }));
    expect(root.querySelector(".ask-frame")).toBeNull();
    expect(root.querySelector(".btn.primary")?.textContent).toBe("Allow once");
  });

  it("names every permission one request covers, and keeps a task yes for all of them together", async () => {
    await mount(h(PermissionBar, { prompt: ask({ permission: "camera", includes: ["camera", "microphone"] }), extra: 0, privateTab: false, tab: tab() }));
    expect(root.querySelector(".ask-where")!.getAttribute("aria-label")).toBe("maps.example.com wants to use your camera and microphone");
    await armed();
    await click("Allow for this task");
    expect(A.taskAnswers.value[0]).toMatchObject({ permission: "camera+microphone" });
    // A request for the camera alone is not what was answered: it asks again.
    expect(A.allowedForTask(tab(), "https://www.maps.example.com", "camera")).toBe(false);
    expect(A.allowedForTask(tab(), "https://www.maps.example.com", "camera+microphone")).toBe(true);
  });

  it("site information shows nothing with the switch off", async () => {
    A.taskAnswers.value = [{ tabId: "t1", origin: "https://a.example", permission: "camera", site: "a.example", decision: "allow", at: 1 }];
    settings.value = { ...DEFAULT_SETTINGS };
    await mount(h(TaskPermissions, { tab: { id: "t1", url: "https://a.example/", private: false, agent: false }, name: (p: string) => p }));
    expect(root.innerHTML).toBe("");
  });
});

describe("the rules (core/prompts.ts)", () => {
  it("names the registrable domain of the asking host", () => {
    expect(registrableDomain("maps.example.com")).toBe("example.com");
    expect(registrableDomain("news.bbc.co.uk")).toBe("bbc.co.uk");
    expect(registrableDomain("example.com")).toBe("example.com");
    expect(registrableDomain("127.0.0.1")).toBe("127.0.0.1");
    expect(registrableDomain("localhost")).toBe("localhost");
    expect(originParts("https://www.maps.example.com")).toEqual({ lead: "maps.", site: "example.com" });
    expect(originParts("https://example.com:8443")).toEqual({ lead: "", site: "example.com" });
  });

  it("ends nothing when every task is still going (same array back)", () => {
    const a = [{ tabId: "t1", origin: "https://a.example", permission: "camera", site: "a.example", decision: "allow" as const, at: 1 }];
    expect(endTasks(a, [{ id: "t1", url: "https://a.example/x" }])).toBe(a);
    expect(taskAllows(a, { id: "t1", url: "https://a.example/x" }, "https://a.example", "camera")).toBe(true);
    expect(taskAllows(a, { id: "t1", url: "mini://newtab" }, "https://a.example", "camera")).toBe(false);
  });

  it("tells an embedded frame of another site from the page", () => {
    expect(embeddedAsker({ origin: "https://cdn.ads.example" }, "https://news.example/a")).toEqual({ frame: "ads.example", page: "news.example" });
    expect(embeddedAsker({ origin: "https://maps.example.com" }, "https://example.com/")).toBeNull();
    // The engine's own top origin wins over the tab's address.
    expect(embeddedAsker({ origin: "https://a.example", top: "https://b.example" }, "https://a.example/")).toEqual({ frame: "a.example", page: "b.example" });
    expect(embeddedAsker({ origin: "https://a.example" }, "mini://newtab")).toBeNull();
    expect(embeddedAsker({ origin: "https://a.example" })).toBeNull();
  });

  it("reads a frame's top origin and a request that covers several permissions, defensively", () => {
    const ctx = { wvId: "w", tabId: "t", now: 1 };
    const p = parsePrompt({ event: "permission", requestId: "r", origin: "https://a.example", permission: "camera", includes: ["camera", "microphone", 3, ""], top: "https://b.example" }, ctx) as never;
    expect(p).toMatchObject({ top: "https://b.example", includes: ["camera", "microphone"] });
    expect(permissionKey(p)).toBe("camera+microphone");
    expect(permissionsPhrase(p)).toBe("use your camera and microphone");
    expect(permissionsPhrase({ permission: "geolocation", includes: ["geolocation", "camera"] })).toBe("know your location and use your camera");
    const one = parsePrompt({ event: "permission", requestId: "r", origin: "https://a.example", permission: "camera", includes: ["camera"] }, ctx) as never;
    expect(one).not.toHaveProperty("includes");
    expect(permissionKey(one)).toBe("camera");
  });
});
