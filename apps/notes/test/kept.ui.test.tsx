// @vitest-environment happy-dom
// "Kept about this" with other apps that keep things (`kept.items`): the real panel, the real sources seam, the real
// client and parsers, against fake providers (test/kept-contract.ts). Notes' own sections come first and at once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { createKeptClient, type KeptClient } from "../src/kept/client";
import { fakeHost, replying, type FakeProvider } from "./kept-contract";

const NOTES_SECTIONS = [{ id: "cites", title: "Notes that cite it", total: 1, notes: [{ id: "n_1", title: "Reading list", kind: "note", pinned: false, createdAt: 1, updatedAt: Date.now(), snippet: "first the README" }] }];

const state = vi.hoisted(() => ({
  client: null as KeptClient | null,
  notesAnswer: null as null | (() => Promise<unknown>),
  listeners: new Map<string, (a: unknown) => void>(),
  ui: { setTitle: () => {}, toast: () => {}, openView: (_o: unknown) => {} },
}));
vi.mock("../src/kept/host", () => ({ keptClient: () => state.client }));
vi.mock("../src/api", () => ({ api: {}, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, hostUrl: "http://127.0.0.1:4321",
    view: { id: "about", slot: "sidebar-panel", params: { url: "https://github.com/mini/mini/blob/main/README.md", title: "Mini README" } },
    on: (name: string, cb: (a: unknown) => void) => { state.listeners.set(name, cb); return () => {}; },
    typed: () => ({ call: (action: string) => { if (action !== "notes.about.v1") throw new Error(action); return state.notesAnswer?.(); } }),
    call: async () => ({}),
    ui: state.ui,
  },
}));
import { AboutPanel } from "../src/about/AboutPanel";

const AGENT_LIST = { sources: [{ id: "memory", label: "Memory", icon: "agent", private: true }, { id: "skills", label: "Skills", icon: "wand" }], items: [] };
const AGENT_ABOUT = { sections: [
  { id: "memory", label: "Memory about this", total: 3, items: [{ id: "m_1", source: "memory", title: "Prefers metric units", snippet: "Use km and kg", badge: "Preference", scope: "About you", open: { view: "memory", params: { id: "m_1" } } }] },
  { id: "skills", label: "Skills for this site", total: 1, items: [{ id: "s_1", source: "skills", title: "<img src=x onerror=alert(1)> GitHub triage", badge: "Team skill", open: { view: "skills", params: { id: "s_1" } } }] },
] };
const BROWSER_ABOUT = { sections: [{ id: "bookmarks", label: "Bookmarks for this page", total: 1, items: [{ id: "b_1", source: "bookmarks", title: "Mini on GitHub", open: { view: "main", params: { bookmark: "b_1" } } }] }] };
const agent = (x: Partial<FakeProvider> = {}) => replying({ appId: "dev.mini.agent", appName: "Agent", ns: "agent" }, { about: AGENT_ABOUT, list: AGENT_LIST }, x);
const browser = (x: Partial<FakeProvider> = {}) => replying({ appId: "dev.mini.browser", appName: "Browser", ns: "browser" }, { about: BROWSER_ABOUT, list: { sources: [{ id: "bookmarks", label: "Bookmarks" }], items: [] } }, x);

const host = document.createElement("div");
document.body.append(host);
const openView = vi.spyOn(state.ui, "openView");
const use = (providers: FakeProvider[], timeoutMs = 200) => { state.client = createKeptClient({ ...fakeHost(providers).deps, timeoutMs }); };
beforeEach(() => {
  openView.mockClear(); state.listeners.clear();
  state.notesAnswer = async () => ({ subject: null, sections: NOTES_SECTIONS });
  use([]);
});
afterEach(() => { render(null, host); });
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(); };
const mount = async () => { await act(async () => { render(<AboutPanel />, host); }); await tick(); };
const text = (sel: string, root: ParentNode = host) => [...root.querySelectorAll(sel)].map((el) => el.textContent?.replace(/\s+/g, " ").trim());

describe("other apps' sections in the panel", () => {
  it("come after Notes' own, under a heading with each app's name and icon, in app-name order", async () => {
    use([browser(), agent()]);
    await mount();
    await wait(20);
    expect(text(".about-body > .about-sec h3")).toEqual(["Notes that cite it 1"]);
    expect(text(".about-app-head")).toEqual(["Agent", "Browser"]);
    const icons = [...host.querySelectorAll<HTMLImageElement>(".about-app-head img")].map((i) => i.getAttribute("src"));
    // Icons load as images in the test DOM only when they resolve; when they do, they are Mini's, for the app asked.
    for (const src of icons) expect(src).toMatch(/^http:\/\/127\.0\.0\.1:4321\/api\/v1\/apps\/dev\.mini\.(agent|browser)\/icon$/);
    expect(text(".about-app h4")).toEqual(["Memory about this 3", "Skills for this site 1", "Bookmarks for this page 1"]);
    expect(text(".about-app .about-more")).toEqual(["and 2 more"]);
    // Every section and app is a region named by its heading.
    for (const el of host.querySelectorAll("[aria-labelledby]")) expect(host.querySelector(`#${CSS.escape(el.getAttribute("aria-labelledby") ?? "")}`)).toBeTruthy();
  });

  it("marks a private source with a lock, and draws an answer's text as text", async () => {
    use([agent()]);
    await mount();
    await wait(20);
    const [memory, skills] = [...host.querySelectorAll(".about-app .about-sec")];
    expect(memory?.querySelector("h4 .lock")?.getAttribute("aria-label")).toBe("Only you can see this");
    expect(skills?.querySelector(".lock")).toBeNull();
    expect(host.querySelector(".about-app img[src='x']")).toBeNull();
    expect(text(".kept-item .title")).toEqual(["Prefers metric units", "<img src=x onerror=alert(1)> GitHub triage"]);
    expect(text(".kept-item .sub")).toEqual(["Use km and kg", "Preference · About you", "Team skill"]);
  });

  it("opens a row in the app Notes asked, in that app's own view", async () => {
    use([agent()]);
    await mount();
    await wait(20);
    await act(async () => { host.querySelector<HTMLElement>(".kept-item")?.click(); });
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.agent", view: "memory", params: { id: "m_1" } });
    // Arrow keys walk Notes' rows and other apps' rows alike.
    const rows = [...host.querySelectorAll<HTMLElement>("button.item")];
    expect(rows).toHaveLength(3);
    rows[0]?.focus();
    await act(async () => { rows[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
    expect(document.activeElement).toBe(rows[2]);
  });

  it("shows Notes' own sections at once; a slow app fills in when it answers", async () => {
    use([agent({ delayMs: 60 })], 1_000);
    await mount();
    expect(text(".about-body > .about-sec h3")).toEqual(["Notes that cite it 1"]);
    expect(host.querySelector(".about-app")).toBeNull();
    await wait(120);
    expect(text(".about-app-head")).toEqual(["Agent"]);
  });

  it.each([
    ["absent", [] as FakeProvider[]],
    ["disabled", [agent({ disabled: true })]],
    ["too slow", [agent({ delayMs: 300 })]],
    ["refusing", [agent({ rule: "deny" })]],
    ["erroring", [agent({ throws: { code: "internal", message: "Agent memory is locked" } })]],
    ["answering nonsense", [replying({ appId: "x.app", appName: "X", ns: "x" }, { about: "<b>hi</b>", list: 5 })]],
  ])("an app that is %s shows nothing and leaves Notes' sections as they are", async (_name, providers) => {
    use(providers, 40);
    await mount();
    await wait(80);
    expect(host.querySelector(".about-app")).toBeNull();
    expect(text(".about-body > .about-sec h3")).toEqual(["Notes that cite it 1"]);
    expect(host.textContent).not.toContain("Agent memory is locked");
    expect(host.querySelector(".about-error")).toBeNull();
  });

  it("says nothing is kept only when no app has anything either, after they all answered", async () => {
    state.notesAnswer = async () => ({ subject: null, sections: [] });
    use([agent({ delayMs: 60 })], 1_000);
    await mount();
    expect(host.querySelector(".mini-empty")).toBeNull(); // not before the Agent answered
    await wait(120);
    expect(host.querySelector(".mini-empty")).toBeNull();
    expect(text(".about-app-head")).toEqual(["Agent"]);
    use([], 40);
    state.listeners.get("context")?.({});
    await wait(20);
    expect(text(".mini-empty .et")).toEqual(["Nothing kept about this page yet"]);
  });

  it("when Notes' own lookup fails, says so, and other apps' sections still show", async () => {
    state.notesAnswer = async () => { throw new Error("Notes could not be read."); };
    use([agent()]);
    await mount();
    await wait(20);
    expect(host.querySelector(".about-error")?.textContent).toContain("Notes could not be read.");
    expect(text(".about-app-head")).toEqual(["Agent"]);
  });

  it("drops another app's rows the moment the subject changes", async () => {
    use([agent()]);
    await mount();
    await wait(20);
    expect(host.querySelector(".about-app")).toBeTruthy();
    let answer!: (v: unknown) => void;
    state.notesAnswer = () => new Promise((r) => { answer = r; });
    use([agent({ delayMs: 200 })], 1_000);
    await act(async () => { state.listeners.get("command")?.({ name: "view.params", args: { url: "https://example.com/post", title: "A post" } }); });
    await tick();
    expect(host.querySelector(".about-app")).toBeNull();
    await act(async () => { answer({ subject: null, sections: [] }); });
    await wait(250);
    expect(text(".about-app-head")).toEqual(["Agent"]);
  });
});

describe("nothing of another app's is kept", () => {
  it("keeps nothing of another app's: no storage call is made from the panel", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    use([agent()]);
    await mount();
    await wait(20);
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });
});

describe("an app that asked the person (a rule says ask)", () => {
  it("is asked once, then once more when the panel is back (the person may have said yes in Requests since), and no more", async () => {
    let rule: "ask" | undefined = "ask";
    const host2 = fakeHost([{ ...agent(), get rule() { return rule; } } as FakeProvider]);
    state.client = createKeptClient({ ...host2.deps, timeoutMs: 200 });
    const abouts = () => host2.calls.filter((c) => c.action === "agent.kept.about.v1").length;
    await mount();
    await wait(20);
    expect(abouts()).toBe(1);
    expect(text(".about-app-head")).toEqual([]);
    // Coming back while the request still waits: asked once more, and left alone after that.
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await wait(20);
    expect(abouts()).toBe(2);
    await act(async () => { state.listeners.get("visibility")?.(true); });
    await wait(20);
    expect(abouts()).toBe(2);
    render(null, host);
    // A fresh view: asked once, the person says yes, and the way back shows the app's rows.
    state.client = createKeptClient({ ...host2.deps, timeoutMs: 200 });
    await mount();
    await wait(20);
    rule = undefined;
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await wait(20);
    expect(text(".about-app-head")).toEqual(["Agent"]);
  });
});

describe("the optional check does not turn unknown into an empty result", () => {
  const nothing = "Nothing kept about this page yet";
  const unavailable = "Could not check all apps.";
  const waiting = "Some checks are waiting for approval.";
  beforeEach(() => { state.notesAnswer = async () => ({ subject: null, sections: [] }); });
  const saw = (words: string) => host.querySelector(".about-body")?.textContent?.includes(words);

  it("keeps the empty state for confirmed zero rows and for no applicable app", async () => {
    const empty = replying({ appId: "dev.mini.browser", appName: "Browser", ns: "browser" },
      { about: { sections: [] }, list: { sources: [], items: [] } });
    use([empty]);
    await mount(); await wait(20);
    expect(saw(nothing)).toBe(true);
    expect(saw(unavailable)).toBe(false);
    use([]);
    await act(async () => { state.listeners.get("context")?.({}); });
    await wait(20);
    expect(saw(nothing)).toBe(true);
    expect(saw(unavailable)).toBe(false);
  });

  it.each(["unreadable", "malformed"] as const)("shows an unavailable check for an %s catalogue", async (kind) => {
    state.client = createKeptClient({
      ...fakeHost([]).deps,
      catalog: async () => {
        if (kind === "unreadable") throw new Error("internal-discovery-receipt");
        return { notActions: [] };
      },
    });
    await mount(); await wait(20);
    expect(saw(unavailable)).toBe(true);
    expect(saw(nothing)).toBe(false);
    expect(saw("internal-discovery-receipt")).toBe(false);
  });

  it("reports an unavailable check, not zero rows, after a known Browser feed fails", async () => {
    use([browser({ throws: { code: "internal", message: "do-not-display-provider-error" } })]);
    await mount(); await wait(20);
    expect(saw(unavailable)).toBe(true);
    expect(saw(nothing)).toBe(false);
    expect(saw("do-not-display-provider-error")).toBe(false);
  });

  it("distinguishes waiting for approval from zero rows without retrying", async () => {
    const donor = fakeHost([browser({ rule: "ask" })]);
    state.client = createKeptClient({ ...donor.deps, timeoutMs: 100 });
    await mount(); await wait(30);
    expect(saw(waiting)).toBe(true);
    expect(saw(nothing)).toBe(false);
    expect(saw(unavailable)).toBe(false);
    expect(donor.calls.filter((c) => c.action === "browser.kept.about.v1")).toHaveLength(1);
  });

  it("leaves successful Browser rows intact when another app cannot be checked", async () => {
    use([browser(), agent({ rule: "deny" })]);
    await mount(); await wait(25);
    expect(saw("Mini on GitHub")).toBe(true);
    expect(saw(unavailable)).toBe(true);
    expect(saw(nothing)).toBe(false);
    expect(text(".about-app-head")).toEqual(["Browser"]);
  });

  it("does not carry an unavailable notice over to a different page", async () => {
    use([browser({ throws: { code: "internal", message: "hidden-marker" } })]);
    await mount(); await wait(20);
    expect(saw(unavailable)).toBe(true);
    use([browser({ delayMs: 80 })]);
    await act(async () => { state.listeners.get("command")?.({ name: "view.params", args: { url: "https://new-page.invalid/one", title: "New page" } }); });
    await tick();
    expect(saw(unavailable)).toBe(false);
    expect(saw(nothing)).toBe(false);
    await wait(105);
    expect(saw("Mini on GitHub")).toBe(true);
    expect(saw(unavailable)).toBe(false);
  });
});
