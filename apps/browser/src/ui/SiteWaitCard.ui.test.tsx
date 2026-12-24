// Sites that wait while you focus (Labs) in the Browser: from the shell's word to the card, against a fake Focus and a fake engine.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const MIN = 60_000, T = new Date(2026, 11, 24, 23, 50).getTime();
type Heard = (e: unknown) => void;
type Input = { id?: string; url?: string; title?: string; opened?: boolean };
const h = vi.hoisted(() => ({
  store: new Map<string, unknown>(), listeners: new Map<string, Set<Heard>>(), calls: [] as { action: string; input: Input }[],
  waits: undefined as unknown, focusGone: false, slow: null as Promise<void> | null, keeps: true,
  openView: vi.fn(async () => {}), media: vi.fn(async () => {}), ready: true, params: {} as Record<string, unknown>,
}));
const fire = (name: string, e?: unknown) => { for (const fn of [...(h.listeners.get(name) ?? [])]) fn(e); };
const wv = vi.hoisted(() => ({
  create: vi.fn(async () => ({ id: "wv1" })), navigate: vi.fn(async () => ({})), back: vi.fn(async () => ({ navigated: true })), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})),
  close: vi.fn(async () => ({})), list: vi.fn(async () => ({ webviews: [] })), zoom: vi.fn(async () => ({})), eval: vi.fn(async () => ({})), capture: vi.fn(async () => ({})), onEvent: vi.fn(() => () => {}),
}));
vi.mock("../webview", async (orig) => ({ ...(await orig<typeof import("../webview")>()), wv }));
vi.mock("../tabActions", async (orig) => ({ ...(await orig<typeof import("../tabActions")>()), activate: async (id: string) => { tabs.value = { ...tabs.peek(), activeId: id }; } }));
vi.mock("../media", () => ({ controlTabMedia: h.media }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }), refreshRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }), hostRole: async () => "desktop",
  viewId: () => "main", viewInstance: () => "i1", viewParams: () => h.params, ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }), openBrowserView: vi.fn(), windowScale: () => 1,
  mini: {
    app: { id: "dev.mini.browser" }, context: { workspace: "local:one" },
    on: (name: string, fn: Heard) => {
      // The SDK refuses host events before the handshake, as the real one does.
      if (!h.ready && name !== "command" && name !== "visibility") throw new Error("mini is not ready yet");
      const set = h.listeners.get(name) ?? new Set(); h.listeners.set(name, set.add(fn)); return () => { set.delete(fn); };
    },
    handle: () => {}, cap: vi.fn(async () => ({})),
    kv: { get: async (k: string) => structuredClone(h.store.get(k)), set: async (k: string, v: unknown) => { h.store.set(k, structuredClone(v)); }, delete: async (k: string) => { h.store.delete(k); }, list: async () => [], invalidate: () => {} },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: h.openView, focus: vi.fn() },
    call: async (action: string, input: Input) => {
      h.calls.push({ action, input });
      if (h.focusGone) throw new Error("No app provides it.");
      if (action === "focus.sites.now.v1") { const answer = h.waits; if (h.slow) await h.slow; return answer ? { waits: answer } : {}; }
      return { kept: h.keeps && input.opened !== true };
    },
  },
}));

const { boot, tabs } = await import("../state");
const { KV } = await import("../core/types");
const { openTab } = await import("../tabActions");
const { audible } = await import("../pageAudio");
const { blockedTabs } = await import("../orgPolicy");
const P = await import("../pages");
const W = await import("../sitesWait");
const L = await import("../sitesWaitLive");
const { SiteWaitCard } = await import("./SiteWaitCard");

const Host = () => { const wait = W.waitingHere.value, tab = tabs.value.tabs.find((t) => t.id === tabs.value.activeId); return wait && tab ? <SiteWaitCard key={tab.id} tab={tab} wait={wait} onError={(e) => { throw e; }} /> : <p>page</p>; };
let root: HTMLDivElement, offs: (() => void)[] = [];
const settle = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const text = () => root.textContent ?? "";
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.startsWith(name));
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`No ${name}`); b.click(); await settle(); };
const keeps = () => h.calls.filter((c) => c.action === "focus.sites.keep.v1").map((c) => c.input);
const asks = () => h.calls.filter((c) => c.action === "focus.sites.now.v1").length;
const block = (over = {}) => ({ startedAt: T, until: T + 25 * MIN, title: "Write the plan", sites: ["youtube.com"], ...over });
const word = async (on: boolean) => { fire("command", { name: "labs.siteswait", args: { on } }); await settle(); };
const focusSays = async (waits: unknown) => { h.waits = waits; fire("command", { name: "focus.changed", args: {} }); await settle(); };
const tab = (id: string, url: string, over = {}) => ({ id, url, title: "", pinned: false, private: false, agent: false, lastActive: 1, ...over });
const put = async (list: ReturnType<typeof tab>[], activeId: string) => { tabs.value = { ...tabs.peek(), tabs: list as never, activeId }; await settle(); };
const go = async (id: string) => { tabs.value = { ...tabs.peek(), activeId: id }; await settle(); };
const patch = (id: string, over: object) => { tabs.value = { ...tabs.peek(), tabs: tabs.peek().tabs.map((t) => (t.id === id ? { ...t, ...over } : t)) }; };
const move = async (id: string, over: object) => { patch(id, over); await settle(); };
const DOC = tab("doc", "https://docs.example/plan", { title: "Autumn plan" });
const FILM = tab("film", "https://www.youtube.com/watch?v=1", { title: "Last year's film" });

beforeEach(async () => {
  vi.useFakeTimers({ now: T });
  h.store.clear(); h.listeners.clear(); h.calls.length = 0; h.waits = undefined; h.focusGone = false; h.slow = null; h.keeps = true; h.params = {};
  h.media.mockClear(); h.openView.mockClear(); wv.create.mockClear(); wv.navigate.mockClear(); wv.back.mockClear();
  audible.value = new Set(); blockedTabs.value = {}; P.pages.value = {}; P.visible.value = true;
  W.resetSitesWaitForTests();
  h.ready = false; offs = [W.watchSitesWait()]; h.ready = true;
  offs.push(L.startSitesWait());
  root = document.createElement("div"); document.body.append(root);
  await put([DOC, FILM], "doc");
  act(() => { render(<Host />, root); });
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); for (const off of offs) off(); vi.useRealTimers(); });

describe("with the switch off", () => {
  it("asks nothing, keeps nothing and covers nothing, whatever Focus does", async () => {
    h.waits = block();
    fire("command", { name: "focus.changed", args: {} }); fire("context.changed"); fire("events.lagged"); fire("visibility", true);
    await go("film"); await settle(5 * MIN);
    expect(h.calls).toEqual([]);
    expect(h.store.size).toBe(0);
    expect(text()).toBe("page");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("and on, with no block: one question, then no timer at all", async () => {
    await word(true);
    expect(asks()).toBe(1);
    await go("film"); await settle(60 * MIN);
    expect(asks()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("turned off during a block, every site opens at once and nothing stays behind", async () => {
    await word(true); await focusSays(block()); await go("film"); await press("Open it anyway");
    expect(h.store.has(W.OPENED_KEY)).toBe(true);
    let answer = () => {}; h.slow = new Promise((r) => { answer = r; });
    fire("command", { name: "focus.changed", args: {} });
    await word(false);
    answer(); await settle();
    expect(text()).toBe("page");
    expect(W.focusBlock.value).toBeNull();
    expect(h.store.has(W.OPENED_KEY)).toBe(false);
  });
});

describe("the card", () => {
  beforeEach(async () => { h.waits = block(); await word(true); });

  it("says the site, until when and what for, and the page is kept once Focus has it", async () => {
    await go("film");
    expect(root.querySelector("h2")?.textContent).toBe("youtube.com");
    const at = new Date(T + 25 * MIN).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    expect(text()).toContain(`Waiting until ${at}, when your focus block ends.`);
    expect(text()).toContain("You are focusing on Write the plan");
    expect(text()).not.toContain("Kept for you");
    await settle(1000);
    expect(keeps()).toEqual([{ id: expect.stringMatching(/^film\./), url: "https://www.youtube.com/watch?v=1", title: "Last year's film" }]);
    expect(text()).toContain("Kept for you.");
    expect(root.querySelectorAll(".btn.primary")).toHaveLength(1);
  });

  it("does not say it is kept when Focus did not take it", async () => {
    h.keeps = false;
    await go("film"); await settle(1000);
    expect(text()).not.toContain("Kept for you");
  });

  it("comes up over a page that is showing when the block starts, and goes at pause, at the end and at a cancel", async () => {
    await focusSays(undefined); await go("film");
    expect(text()).toBe("page");
    for (const _ of ["start", "resume"]) {
      await focusSays(block());
      expect(text()).toContain("Waiting until");
      await focusSays(undefined); // paused or cancelled
      expect(text()).toBe("page");
    }
    await focusSays(block());
    await focusSays(block({ until: T + 40 * MIN })); // more time
    await settle(26 * MIN);
    expect(text()).toContain("Waiting until");
    await settle(15 * MIN); // over midnight, and nobody said it ended
    expect(text()).toBe("page");
  });

  it("opens by itself after a sleep past the end, though no timer ran meanwhile", async () => {
    await go("film");
    vi.setSystemTime(T + 8 * 60 * MIN);
    fire("visibility", true); await settle();
    expect(text()).toBe("page");
  });

  it("goes back to the tab the person was on", async () => {
    await go("film");
    await press("Back to Autumn plan");
    expect(tabs.peek().activeId).toBe("doc");
    expect(text()).toBe("page");
  });

  it("names the page another pane showed once that pane has let it go", async () => {
    P.owners.value = { doc: { instance: "other", at: Date.now() } };
    await go("film");
    // This pane has never had it in front, so nothing here remembers it either.
    expect(text()).toContain("Back to Focus");
    P.owners.value = {}; await settle();
    expect(text()).toContain("Back to Autumn plan");
  });

  it("goes back within the tab when that is where they were, leaving the page before as it was", async () => {
    P.pages.value = { doc: { loading: false, wvId: "wv-doc", canBack: true } as never };
    await move("doc", { url: "https://youtube.com/" });
    expect(text()).toContain("Back to Autumn plan");
    wv.back.mockImplementationOnce(async () => { patch("doc", { url: DOC.url }); return { navigated: true }; });
    await press("Back to Autumn plan"); await settle(2000);
    expect(wv.back).toHaveBeenCalledWith("wv-doc");
    expect(wv.navigate).not.toHaveBeenCalled();
    expect(text()).toBe("page");
  });

  it("leads to Focus when there is nothing else to go back to", async () => {
    await put([FILM], "film"); await go("film");
    await press("Back to");
    expect([h.openView.mock.calls.length, tabs.peek().activeId]).toEqual([1, "film"]);
    expect(h.openView).toHaveBeenCalledWith({ app: "dev.mini.focus", view: "main" });
  });

  it("opens anyway in one press for five minutes, in every window, then waits again", async () => {
    await go("film"); await settle(1000);
    const [first] = keeps();
    await press("Open it anyway for 5 minutes");
    expect(text()).toBe("page");
    expect(keeps().at(-1)).toEqual({ id: first?.id, opened: true });
    expect(h.store.get(W.OPENED_KEY)).toEqual({ block: T, until: { "youtube.com": T + 1000 + 5 * MIN } });
    await settle(4 * MIN);
    expect(text()).toBe("page");
    await settle(1 * MIN + 100);
    expect(text()).toContain("Waiting until");
    // The other window's press reaches this one through what is stored.
    h.store.set(W.OPENED_KEY, { block: T, until: { "youtube.com": Date.now() + 5 * MIN } });
    fire("storage.changed", { appId: "dev.mini.browser", workspace: "local:one", key: W.OPENED_KEY }); await settle();
    expect(text()).toBe("page");
  });

  it("keeps to what was opened when the view is new, and forgets it with the next block", async () => {
    await go("film"); await press("Open it anyway");
    W.focusBlock.value = null; fire("events.lagged"); await settle();
    expect(text()).toBe("page");
    await focusSays(block({ startedAt: T + MIN, until: T + 30 * MIN }));
    expect(text()).toContain("Waiting until");
  });

  it("covers a private tab but writes none of it down", async () => {
    await put([DOC, { ...FILM, private: true }], "film"); await settle(2000);
    expect(text()).toContain("Not kept, because this tab is private.");
    await press("Open it anyway");
    expect(text()).toBe("page");
    expect(keeps()).toEqual([]);
    expect(JSON.stringify([...h.store])).not.toContain("youtube");
  });

  it("leaves an agent's tab alone", async () => {
    await put([DOC, { ...FILM, agent: true }], "film"); await settle(2000);
    expect(text()).toBe("page");
    expect(keeps()).toEqual([]);
    expect(h.media).not.toHaveBeenCalled();
  });

  it("gives way to the organisation's own card", async () => {
    blockedTabs.value = { film: { why: "blocked_domain", host: "youtube.com", url: FILM.url, title: "", text: "" } };
    await go("film");
    expect(text()).toBe("page");
  });

  it("nothing waits when Focus is gone, and an older answer never replaces a newer one", async () => {
    h.focusGone = true; await focusSays(block()); await go("film");
    expect(text()).toBe("page");
    h.focusGone = false;
    let answer = () => {}; h.slow = new Promise((r) => { answer = r; });
    fire("command", { name: "focus.changed", args: {} }); // asked while the block still ran
    h.slow = null; await focusSays(undefined);
    answer(); await settle();
    expect(text()).toBe("page");
  });
});

describe("what is told to Focus", () => {
  beforeEach(async () => { h.waits = block(); await word(true); });

  it("a page that moves on to another address while it waits is one page, with its own title and never the last page's", async () => {
    P.pages.value = { doc: { loading: true, wvId: "w" } as never };
    await move("doc", { url: "https://youtube.com/" }); await settle(1000);
    expect(keeps()).toEqual([expect.objectContaining({ url: "https://youtube.com/", title: "" })]);
    await move("doc", { url: "https://www.youtube.com/", title: "Videos" }); await settle(1000);
    expect(keeps().map((k) => [k.url, k.title])).toEqual([["https://youtube.com/", ""], ["https://www.youtube.com/", "Videos"]]);
    expect(new Set(keeps().map((k) => k.id)).size).toBe(1);
  });

  it("each page the person reaches for in turn is its own, and one they left is still kept", async () => {
    await go("film"); await settle(1000);
    await go("doc"); await settle(1000);
    await move("film", { url: "https://youtube.com/watch?v=2", title: "Another" });
    await go("film"); await settle(1000);
    expect(keeps().map((k) => k.url)).toEqual(["https://www.youtube.com/watch?v=1", "https://youtube.com/watch?v=2"]);
    expect(new Set(keeps().map((k) => k.id)).size).toBe(2);
  });

  it("the page in front when the block ends is open again, so it is not kept", async () => {
    await go("film"); await settle(1000);
    await focusSays(undefined);
    expect(keeps().at(-1)).toMatchObject({ opened: true });
  });
});

describe("the page under the card", () => {
  beforeEach(async () => { h.waits = block(); await word(true); });

  it("is paused when the block finds it playing, or when it starts to play there", async () => {
    await focusSays(undefined);
    P.pages.value = { film: { loading: false, wvId: "w" } as never }; await go("film");
    audible.value = new Set(["film"]); await settle();
    expect(h.media).not.toHaveBeenCalled();
    await focusSays(block());
    expect(h.media).toHaveBeenCalledWith("film", "pause");
  });
  it("goes on playing when it already did in the background and the person only came to look", async () => {
    P.pages.value = { film: { loading: false, wvId: "w" } as never }; audible.value = new Set(["film"]); await settle();
    expect(h.media).not.toHaveBeenCalled();
    await go("film"); await settle(1000);
    expect(text()).toContain("Waiting until");
    expect(h.media).not.toHaveBeenCalled();
  });
  it("is not asked for until it may show, when it was never opened", async () => {
    const stops = P.startPageEffects();
    await go("film"); await settle(1000);
    const asked = () => (wv.create.mock.calls as unknown as [{ url: string }][]).filter(([a]) => a.url === FILM.url).length;
    expect(asked()).toBe(0);
    await press("Open it anyway"); await settle(1000);
    expect(asked()).toBe(1);
    for (const s of stops) s();
  });
});

describe("whichever way a page comes in front", () => {
  const asked = (url: string) => (wv.create.mock.calls as unknown as [{ url: string }][]).filter(([a]) => a.url === url).length;
  let stops: (() => void)[] = [];
  beforeEach(() => { h.waits = block(); stops = P.startPageEffects(); });
  afterEach(() => { for (const s of stops) s(); });

  it("a link opened from Reader, or by any other app, waits like one opened here, and the site is not asked for", async () => {
    await word(true);
    await act(async () => { await openTab("https://youtube.com/watch?v=9"); }); await settle(1000);
    expect(text()).toContain("Waiting until");
    expect(asked("https://youtube.com/watch?v=9")).toBe(0);
    expect(keeps().map((k) => k.url)).toEqual(["https://youtube.com/watch?v=9"]);
  });

  // A pane beside this one, and Mini after a restart, are a new document that reads its tabs from what is stored.
  it.each([["a tab that comes back after a restart", {}, "film"], ["a tab shown in a split pane", { tabId: "film" }, "doc"]])("%s waits from the start", async (_, params, stored) => {
    await act(async () => { tabs.value = { ...tabs.peek(), tabs: [], activeId: null }; });
    h.store.set(KV.tabs, { tabs: [DOC, FILM], groups: [], activeId: stored, rev: 1 }); h.params = params;
    await word(true);
    await act(async () => { await boot({ wipePrivate: false }); }); await settle(1000);
    expect(tabs.peek().activeId).toBe("film");
    expect(text()).toContain("Waiting until");
    expect(asked(FILM.url)).toBe(0);
    await focusSays(undefined); await settle(1000);
    expect(text()).toBe("page");
    expect(asked(FILM.url)).toBe(1);
  });
});
