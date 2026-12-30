// @vitest-environment happy-dom
// The app ⇄ shell handshake in the two places it went wrong on a Mac (rendered, no host):
//   * an app view in a native pop-out window (`/?pop=<app>/<view>`, PopWindow): "Mini did not answer the handshake within 4000 ms"
//   * an app view opened in the main window (the sidebar's Browser section, the app launcher): the frame layer
// An app that loads fast says `hello` before the shell's next paint. The frame must already be registered by then, and a
// hello that still comes first must be answered.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";

const HOST = "http://127.0.0.1:7410";
const APP: InstalledApp = {
  id: "dev.test.app", version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id: "dev.test.app", name: "Test app", version: "1.0.0", entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Test app", slots: ["pane", "window"], default: "pane" }], capabilities: [] },
} as unknown as InstalledApp;

type Mods = {
  store: typeof import("../state/store");
  api: typeof import("../api/client")["api"];
  bridge: typeof import("./bridge");
  PopWindow: typeof import("./PopWindow")["PopWindow"];
  FrameLayer: typeof import("./layer/FrameLayer")["FrameLayer"];
  AppFrame: typeof import("./AppFrame")["AppFrame"];
};
let m: Mods;

beforeAll(async () => {
  // The pop-out shell's address and the desktop's injected globals exist before the shell's modules load.
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(`${HOST}/?pop=dev.test.app/main`);
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: HOST, desktop: true, platform: "macos", windowId: "win_2", windows: true });
  (window as unknown as Record<string, unknown>).ipc = { postMessage: () => {} };
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  const client = await import("../api/client");
  await client.bootstrap();
  vi.spyOn(client.api, "appToken").mockResolvedValue({ token: "app-token", expiresAt: Date.now() + 86_400_000 } as never);
  vi.spyOn(client.api, "settings").mockResolvedValue({ sort: "recent" } as never);
  const store = await import("../state/store");
  store.apps.value = [APP];
  m = {
    store, api: client.api, bridge: await import("./bridge"),
    PopWindow: (await import("./PopWindow")).PopWindow, FrameLayer: (await import("./layer/FrameLayer")).FrameLayer,
    AppFrame: (await import("./AppFrame")).AppFrame,
  };
  // This loads the whole shell. Other tests do it with plain imports, which nothing times; here it counts against the hook, and a
  // slower computer needs more than the 10 seconds a hook has.
}, 120_000);

// happy-dom gives an iframe no window until its page has loaded; a browser gives it one at once, and that is the case
// that matters here. Each iframe gets a stand-in WindowProxy the moment it is asked for.
const proxies = new WeakMap<object, { postMessage: (d: unknown) => void; posted: Record<string, unknown>[] }>();
beforeAll(() => {
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
    configurable: true,
    get() {
      let p = proxies.get(this);
      if (!p) { const posted: Record<string, unknown>[] = []; p = { posted, postMessage: (d) => { posted.push(d as Record<string, unknown>); } }; proxies.set(this, p); }
      return p;
    },
  });
});

let root: HTMLElement | null = null;
afterEach(() => { if (root) { render(null, root); root.remove(); root = null; } });
const mount = (vnode: import("preact").VNode<any>) => { root = document.createElement("div"); document.body.appendChild(root); render(vnode, root); return root; };

/** What the shell sent to a frame, read off its window's postMessage. */
const spyOn = (win: Window) => (win as unknown as { posted: Record<string, unknown>[] }).posted;
const hello = (win: Window, id?: string, doc?: string) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "hello", ...(id ? { id } : {}), ...(doc ? { doc } : {}) }, source: win as unknown as MessageEventSource, origin: "null" }));
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

describe("delayed frame work", () => {
  const item = { id: "v_delayed", appId: APP.id, viewId: "main", slot: "pane" } satisfies import("../state/layout").ViewItem;
  const frame = (hidden = false, app = APP) => h(m.AppFrame, { item, app, hidden, layered: true });
  afterEach(() => { vi.useRealTimers(); vi.mocked(m.api.appToken).mockResolvedValue({ token: "app-token", expiresAt: Date.now() + 86_400_000 } as never); });

  for (const waitFor of ["token", "settings"] as const) {
    it(`uses current visibility when ${waitFor} delays hello across a hide`, async () => {
      let resume!: () => void;
      if (waitFor === "token") vi.mocked(m.api.appToken).mockImplementationOnce(() => new Promise((resolve) => { resume = () => resolve({ token: "delayed", expiresAt: Date.now() + 86_400_000 } as never); }));
      else vi.mocked(m.api.settings).mockImplementationOnce(() => new Promise((resolve) => { resume = () => resolve({} as never); }));
      const el = mount(frame());
      const win = el.querySelector("iframe")!.contentWindow!;
      hello(win, "delayed", "doc1");
      act(() => render(frame(true), el));
      resume();
      await settle();
      const posted = spyOn(win);
      expect(posted.filter((p) => p.type === "init")).toHaveLength(1);
      expect(posted.filter((p) => p.type === "visibility")).toEqual([{ mini: 1, type: "visibility", visible: false }]);
      expect(posted.filter((p) => p.type === "lifecycle")).toEqual([{ mini: 1, type: "lifecycle", state: "hidden" }]);
      posted.length = 0;
      act(() => render(frame(), el));
      expect(posted.filter((p) => p.type === "lifecycle")).toEqual([{ mini: 1, type: "lifecycle", state: "active" }]);
    });
  }

  it("answers only the newest document while ordinary frame hellos await settings", async () => {
    let resume!: () => void;
    vi.mocked(m.api.settings).mockImplementationOnce(() => new Promise((resolve) => { resume = () => resolve({} as never); }));
    const el = mount(frame());
    const win = el.querySelector("iframe")!.contentWindow!;
    hello(win, "old", "doc1"); hello(win, "new", "doc2");
    resume();
    await settle();
    expect(spyOn(win).filter((p) => p.type === "init").map((p) => p.re)).toEqual(["new"]);
    expect(spyOn(win).filter((p) => p.type === "lifecycle")).toHaveLength(1);
  });

  it("does not post or mark a disposed frame ready after its token resolves", async () => {
    let resume!: () => void;
    vi.mocked(m.api.appToken).mockImplementationOnce(() => new Promise((resolve) => { resume = () => resolve({ token: "late" } as never); }));
    const el = mount(frame());
    const win = el.querySelector("iframe")!.contentWindow!;
    const ctx = m.bridge.frameById(item.id)!;
    hello(win, "disposed", "doc1");
    act(() => render(null, el));
    resume();
    await settle();
    expect(spyOn(win).map((p) => p.type)).toEqual(["hello.wait"]); // said at once, while it was still there
    expect(ctx.ready).toBe(false);
    expect(m.bridge.frameById(item.id)).toBeUndefined();
  });

  it("ignores a disposed token rejection after a replacement frame is mounted", async () => {
    let rejectToken!: (error: Error) => void;
    vi.mocked(m.api.appToken).mockImplementationOnce(() => new Promise((_, reject) => { rejectToken = reject; }));
    const el = mount(frame());
    hello(el.querySelector("iframe")!.contentWindow!, "old", "doc1");
    act(() => render(frame(false, { ...APP, version: "2.0.0" }), el));
    rejectToken(new Error("departed document"));
    await settle();
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(m.bridge.frameById(item.id)!.ready).toBe(false);
  });

  it("avoids scheduling the load fallback for a ready document", async () => {
    const el = mount(frame());
    await act(async () => { await Promise.resolve(); });
    const iframe = el.querySelector("iframe")!;
    const schedule = vi.spyOn(globalThis, "setTimeout");
    try {
      act(() => { iframe.dispatchEvent(new Event("load")); });
      expect(schedule.mock.calls.filter(([, delay]) => delay === 1500)).toHaveLength(1);
      hello(iframe.contentWindow!, "ready", "doc1");
      await settle();
      expect(m.bridge.frameById(item.id)!.ready).toBe(true);
      schedule.mockClear();
      act(() => { iframe.dispatchEvent(new Event("load")); });
      expect(schedule.mock.calls.filter(([, delay]) => delay === 1500)).toHaveLength(0);
    } finally { schedule.mockRestore(); }
  });

  it("owns one load fallback timer and cancels it on replacement and unmount", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.mocked(m.api.appToken).mockResolvedValue({
      token: "app-token", expiresAt: Date.now() + 86_400_000, context: { workspace: "local:personal" },
    });
    const el = mount(frame());
    await act(async () => { await Promise.resolve(); });
    const timers = vi.getTimerCount();
    const iframe = el.querySelector("iframe")!;
    act(() => { iframe.dispatchEvent(new Event("load")); iframe.dispatchEvent(new Event("load")); });
    expect(vi.getTimerCount()).toBe(timers + 1);
    act(() => render(frame(false, { ...APP, version: "2.0.0" }), el));
    await act(async () => { await Promise.resolve(); });
    act(() => { vi.advanceTimersByTime(1500); });
    expect(el.querySelector(".fl-boot")).not.toBeNull();
    const replacement = el.querySelector("iframe")!;
    act(() => { replacement.dispatchEvent(new Event("load")); });
    const beforeUnmount = vi.getTimerCount();
    act(() => render(null, el));
    expect(vi.getTimerCount()).toBe(beforeUnmount - 2); // load fallback and the boot note's "taking longer than usual"; the token has no timer of its own (frameToken.ui.test.ts)
  });
});

describe("a pop-out window's app frame", () => {
  it("is registered with the bridge in the same task that created its iframe", () => {
    const el = mount(h(m.PopWindow, { appId: "dev.test.app", viewId: "main" }));
    const iframe = el.querySelector("iframe")!;
    expect(iframe).toBeTruthy();
    // Without a render pass or a timer in between: the effect must not wait for a paint the window may not make.
    expect(m.bridge.frameById("pop_win_2")).toBeDefined();
    expect(m.bridge.frameById("pop_win_2")!.win).toBe(iframe.contentWindow);
  });

  it("answers a hello that arrives right after the iframe was created (before any paint)", async () => {
    const el = mount(h(m.PopWindow, { appId: "dev.test.app", viewId: "main" }));
    const win = el.querySelector("iframe")!.contentWindow!;
    const posted = spyOn(win);
    hello(win);
    await settle();
    const init = posted.find((p) => p.type === "init");
    expect(init).toMatchObject({ mini: 1, type: "init", desktop: true, remindsDue: true, hostUrl: HOST, token: "app-token", app: { id: "dev.test.app", version: "1.0.0" }, view: { id: "main", instance: "pop_win_2", slot: "window" } });
    expect(posted.map((p) => p.type)).toEqual(expect.arrayContaining(["init", "visibility", "lifecycle", "motion", "sidebar"]));
    expect(m.bridge.frameById("pop_win_2")!.ready).toBe(true);
    expect(init).not.toHaveProperty("material");
  });

  it("tells the app its material under Liquid Glass (CONTRACT § 5)", async () => {
    const glass = await import("../state/glass");
    glass.setGlassSupported(true);
    glass.syncGlassPrefs({ "appearance.look": "liquid" }, glass.glassSnapshot());
    try {
      const el = mount(h(m.PopWindow, { appId: "dev.test.app", viewId: "main" }));
      const win = el.querySelector("iframe")!.contentWindow!;
      const posted = spyOn(win);
      hello(win);
      await settle();
      expect(posted.find((p) => p.type === "init")).toMatchObject({ type: "init", theme: m.store.resolvedTheme.value, material: "liquid" });
    } finally {
      glass.syncGlassPrefs({ "appearance.look": "classic" }, glass.glassSnapshot());
      glass.setGlassSupported(false);
    }
  });

  describe("warm handoffs (state/popHandoff.ts)", () => {
    const setURL = (url: string) => (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(url);
    const answer = (win: Window, re: unknown, body: Record<string, unknown> = { output: { received: true } }) =>
      window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "commandResult", re, ...body }, source: win as unknown as MessageEventSource, origin: "null" }));
    const saved = () => JSON.parse(sessionStorage.getItem("mini.pop.handoff.pop_win_2") ?? "null");
    const open = (cold?: unknown, extra = "") => {
      setURL(`${HOST}/?pop=dev.test.app/main${cold === undefined ? "" : `&params=${encodeURIComponent(JSON.stringify(cold))}`}${extra}`);
      m.store.resetPopHandoffForTests();
    };
    const frame = () => {
      const el = mount(h(m.PopWindow, { appId: "dev.test.app", viewId: "main" }));
      const win = el.querySelector("iframe")!.contentWindow!;
      const posted = spyOn(win);
      return {
        win, posted,
        inits: () => posted.filter((p) => p.type === "init").map((p) => p.view as { params?: unknown; resume?: boolean }),
        commands: () => posted.filter((p) => p.name === "view.params"),
      };
    };
    /** A current SDK's hello: a document token, and `handoff: 1` (it completes handoffs explicitly). */
    const hello2 = (win: Window, doc: string) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "hello", doc, handoff: 1 }, source: win as unknown as MessageEventSource, origin: "null" }));
    const done = (win: Window, handoff: string) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "handoff.done", handoff, ok: true }, source: win as unknown as MessageEventSource, origin: "null" }));
    const applied = { output: { received: true, applied: true } };
    const sent = (f: ReturnType<typeof frame>) => f.commands().map((p) => (p.args as { params: unknown }).params);
    const redelivered = (f: ReturnType<typeof frame>) => f.commands().map((p) => (p.args as { redelivered?: boolean }).redelivered === true);
    const handoffIds = (f: ReturnType<typeof frame>) => f.commands().map((p) => (p.args as { handoffId: string }).handoffId);
    beforeEach(() => { sessionStorage.clear(); });
    afterEach(() => { vi.restoreAllMocks(); vi.spyOn(m.api, "appToken").mockResolvedValue({ token: "app-token", expiresAt: Date.now() + 86_400_000 } as never); vi.spyOn(m.api, "settings").mockResolvedValue({ sort: "recent" } as never); open(); sessionStorage.clear(); });

    it("posts handoffs queued while loading after the cold init, in order, with ids, once per document even when its hello repeats", async () => {
      const cold = { tabId: "cold", moveTab: true, adoptFrom: "main" };
      open(cold);
      const first = { url: "https://first.example" }, second = { tabId: "second" };
      expect(m.store.receivePopParams(first)).toBe(true);
      // No document said hello yet: a move cannot be known to be completable, so it is refused, not accepted then lost.
      expect(m.store.receivePopParams({ tabId: "early", moveTab: true })).toBe(false);
      expect(m.store.receivePopParams(second)).toBe(true);
      expect(m.store.receivePopParams(second)).toBe(true); // a second hand-off is a new hand-off
      const f = frame();
      hello2(f.win, "doc1"); hello2(f.win, "doc1"); // the SDK repeats its hello (same document token)
      await settle();
      expect(f.inits()).toHaveLength(2);
      expect(f.inits()[1]).toEqual(f.inits()[0]);
      const coldId = (f.inits()[0] as { handoff?: string }).handoff;
      expect(f.inits()[0]).toMatchObject({ params: cold, resume: false, handoff: expect.stringMatching(/^h/) });
      expect(f.commands().map((p) => p.args)).toEqual([first, second, second].map((params) => ({ ...params, params, handoffId: expect.stringMatching(/^h/) })));
      expect(new Set([coldId, ...handoffIds(f)]).size).toBe(4);
      expect(f.posted.findIndex((p) => p.type === "init")).toBeLessThan(f.posted.findIndex((p) => p.name === "view.params"));
      done(f.win, coldId!);
      for (const c of f.commands()) answer(f.win, c.id, applied);
      await settle();
      expect(saved()).toMatchObject({ v: 3, confirmed: 4, state: { seq: 4, params: second, applied: true }, queue: [], inflight: [] });
    });

    it("does not complete a handoff the app failed (applied:false, handoff.done ok:false): the next document gets both again", async () => {
      open({ tabId: "cold", moveTab: true });
      const f = frame();
      hello2(f.win, "doc1");
      await settle();
      const coldId = (f.inits()[0] as { handoff: string }).handoff;
      window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "handoff.done", handoff: coldId, ok: false }, source: f.win as unknown as MessageEventSource, origin: "null" }));
      const move = { tabId: "A", moveTab: true };
      expect(m.store.receivePopParams(move)).toBe(true);
      const [cmd] = f.commands();
      answer(f.win, cmd.id, { output: { received: true, applied: false, error: "The page could not be opened." } });
      await settle();
      expect(saved()).toMatchObject({ confirmed: 0, state: { seq: 1, applied: false }, inflight: [{ seq: 2, params: move }] });
      hello2(f.win, "doc2");
      await settle();
      expect(f.inits().at(-1)).toMatchObject({ params: { tabId: "cold", moveTab: true }, resume: false, handoff: coldId });
      expect(f.commands()).toHaveLength(2);
      expect(f.commands()[1].args).toMatchObject({ handoffId: (cmd.args as { handoffId: string }).handoffId, redelivered: true });
    });

    it("an iframe reload redelivers (flagged) what its departing document never answered, after a resume init that does not include it", async () => {
      open({ tabId: "cold" });
      const f = frame();
      hello2(f.win, "doc1");
      await settle();
      done(f.win, (f.inits()[0] as { handoff: string }).handoff);
      const move = { tabId: "A", moveTab: true };
      m.store.receivePopParams(move); // the frame is ready: posted at once, to a document that is already navigating away
      expect(f.commands()).toHaveLength(1);
      let resolveSettings!: (value: never) => void;
      vi.mocked(m.api.settings).mockImplementationOnce(() => new Promise((resolve) => { resolveSettings = resolve; }));
      hello2(f.win, "doc2");
      const later = { tabId: "B", moveTab: true };
      m.store.receivePopParams(later);
      expect(f.commands()).toHaveLength(1);
      resolveSettings({} as never);
      await settle();
      expect(f.inits().at(-1)).toMatchObject({ params: { tabId: "cold" }, resume: true });
      expect(f.inits().at(-1)).not.toHaveProperty("handoff");
      expect(sent(f).slice(1)).toEqual([move, later]);
      expect(redelivered(f)).toEqual([false, true, false]);
      expect(handoffIds(f)[1]).toBe(handoffIds(f)[0]); // the same handoff, under the same id: the app can tell
      answer(f.win, f.commands()[0].id, applied); // a late answer from the departed document settles nothing
      await settle();
      expect(saved().inflight.map((e: { seq: number }) => e.seq)).toEqual([2, 3]);
      for (const c of f.commands().slice(1)) answer(f.win, c.id, applied);
      await settle();
      hello2(f.win, "doc3");
      await settle();
      expect(f.inits().at(-1)).toMatchObject({ params: later, resume: true });
      expect(f.commands()).toHaveLength(3);
    });

    it("keeps an unanswered handoff in flight past its wait, and gives it to the next document instead of skipping it", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        open({ tabId: "cold" });
        const f = frame();
        hello2(f.win, "doc1");
        await vi.advanceTimersByTimeAsync(10);
        const coldId = (f.inits()[0] as { handoff: string }).handoff;
        done(f.win, coldId);
        m.store.receivePopParams({ tabId: "A", moveTab: true });
        expect(f.commands()).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(11 * 60_000); // no answer: neither 15 s nor 10 min settles it
        expect(saved().inflight.map((e: { seq: number }) => e.seq)).toEqual([2]);
        hello2(f.win, "doc2"); // the document reloads
        await vi.advanceTimersByTimeAsync(10);
        expect(f.inits().at(-1)).toMatchObject({ params: { tabId: "cold" }, resume: true });
        expect(sent(f)).toEqual([{ tabId: "A", moveTab: true }, { tabId: "A", moveTab: true }]);
        expect(redelivered(f)).toEqual([false, true]);
      } finally { vi.useRealTimers(); }
    });

    it("hands an uncompleted cold move to the next document under its id (the app applies it idempotently)", async () => {
      const cold = { tabId: "cold", moveTab: true, adoptFrom: "main" };
      open(cold);
      const f = frame();
      hello2(f.win, "doc1");
      await settle();
      hello2(f.win, "doc2"); // reloaded before its app reported the move done
      await settle();
      const [a, b] = f.inits() as { params: unknown; resume: boolean; handoff?: string }[];
      expect(b).toMatchObject({ params: cold, resume: false, handoff: a.handoff });
      done(f.win, a.handoff!);
      hello2(f.win, "doc3");
      await settle();
      expect(f.inits().at(-1)).toMatchObject({ params: cold, resume: true });
    });

    it("gives an older SDK (no handoff support) at-most-once delivery, no repeated move, and refuses a warm move into it", async () => {
      const cold = { tabId: "cold", moveTab: true, adoptFrom: "main" };
      open(cold);
      const f = frame();
      hello(f.win);
      await settle();
      expect(f.inits()[0]).toMatchObject({ params: cold, resume: false });
      expect(f.inits()[0]).not.toHaveProperty("handoff");
      hello(f.win); // a tokenless hello: maybe a repeat, maybe a new document
      await settle();
      expect(f.inits().at(-1)).toMatchObject({ params: { tabId: "cold" }, resume: true }); // the move keys are gone
      expect(m.store.receivePopParams({ tabId: "x", moveTab: true })).toBe(false);
      expect(m.store.toasts.value.at(-1)?.text).toContain("out of date");
      expect(m.store.receivePopParams({ url: "https://a.example/" })).toBe(true);
      expect(f.commands()).toHaveLength(1);
      hello(f.win);
      await settle();
      expect(f.inits().at(-1)).toMatchObject({ params: { url: "https://a.example/" }, resume: true }); // handed out, at most once
      expect(f.commands()).toHaveLength(1); // never posted to a legacy document twice
    });

    it("resumes from the saved state after the shell reloads instead of replaying the cold open, and redelivers unanswered events", async () => {
      const cold = { tabId: "cold", moveTab: true, adoptFrom: "main" };
      sessionStorage.setItem("mini.pop.handoff.pop_win_2", JSON.stringify({ v: 3, last: 3, started: true, confirmed: 2, state: { seq: 2, id: "h2", params: { tabId: "warm" }, applied: true }, queue: [], inflight: [{ seq: 3, id: "h3", params: { tabId: "posted" } }] }));
      open(cold, "&shell=2");
      const f = frame();
      hello2(f.win, "doc1");
      await settle();
      expect(f.inits()).toEqual([expect.objectContaining({ params: { tabId: "warm" }, resume: true })]);
      expect(f.commands().map((p) => p.args)).toEqual([{ tabId: "posted", params: { tabId: "posted" }, handoffId: "h3", redelivered: true }]);
    });

    it("refuses an overflow (posted but unanswered events count) and takes a retry once one is answered", async () => {
      open();
      const accepted = Array.from({ length: 64 }, (_, n) => ({ url: `https://example.com/${n}` }));
      for (const params of accepted) expect(m.store.receivePopParams(params)).toBe(true);
      const retry = { tabId: "retry", moveTab: true };
      expect(m.store.receivePopParams(retry)).toBe(false);
      expect(m.store.toasts.value.at(-1)?.text).toContain("too many pending requests");
      expect(m.store.popParamsOverride.value?.params).toEqual(accepted.at(-1));
      const f = frame();
      hello2(f.win, "doc1");
      await settle();
      expect(sent(f)).toEqual(accepted);
      expect(m.store.receivePopParams(retry)).toBe(false); // all 64 still unanswered
      answer(f.win, f.commands()[0].id, applied);
      await settle();
      expect(m.store.receivePopParams(retry)).toBe(true);
      expect(sent(f).at(-1)).toEqual(retry);
      expect(f.commands()).toHaveLength(65);
    });

    it("a document that had no completion consumer at hello takes moves once it announces one (handoff.mode)", async () => {
      open({ tabId: "cold" });
      const f = frame();
      const msg = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: f.win as unknown as MessageEventSource, origin: "null" }));
      msg({ type: "hello", doc: "doc1" }); // a current SDK whose app has not subscribed `mini.onViewParams` yet
      await settle();
      expect(f.inits()[0]).not.toHaveProperty("handoff");
      const move = { tabId: "moved", moveTab: true };
      expect(m.store.receivePopParams(move)).toBe(false); // receipt-only: a move could not be completed
      msg({ type: "handoff.mode", complete: true });
      await settle();
      expect(m.store.receivePopParams(move)).toBe(true);
      await settle();
      expect(sent(f)).toEqual([move]);
      answer(f.win, f.commands()[0].id); // a bare receipt: not a completion of the move
      await settle();
      expect(m.store.popParamsOverride.value?.params).toEqual(move);
      msg({ type: "hello", doc: "doc2", handoff: 1 }); // the next document still gets it
      await settle();
      expect(sent(f).at(-1)).toEqual(move);
      expect(redelivered(f).at(-1)).toBe(true);
    });

    it("refuses a handoff it cannot save, and posts nothing for it", async () => {
      open({ tabId: "cold" });
      const f = frame();
      hello2(f.win, "doc1");
      await settle();
      const setItem = vi.spyOn(sessionStorage, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
      expect(m.store.receivePopParams({ tabId: "unsaved" })).toBe(false);
      expect(m.store.toasts.value.at(-1)?.text).toContain("cannot save the request");
      expect(f.commands()).toHaveLength(0);
      setItem.mockRestore();
    });
  });

  it("answers a hello the SDK repeats (it asks again while it hears nothing)", async () => {
    const el = mount(h(m.PopWindow, { appId: "dev.test.app", viewId: "main" }));
    const win = el.querySelector("iframe")!.contentWindow!;
    const posted = spyOn(win);
    hello(win, undefined, "same-doc"); hello(win, undefined, "same-doc"); hello(win, undefined, "same-doc");
    await settle();
    const inits = posted.filter((p) => p.type === "init");
    expect(inits.length).toBe(3);
    expect(new Set(inits.map((p) => JSON.stringify(p.view))).size).toBe(1);
    expect(m.bridge.frameById("pop_win_2")!.ready).toBe(true);
    // Without a document token (an older SDK) each hello may be a new document: a pop-out answers the latest one.
    posted.length = 0;
    hello(win); hello(win);
    await settle();
    expect(posted.filter((p) => p.type === "init").length).toBe(1);
    expect(m.bridge.frameById("pop_win_2")!.ready).toBe(true);
  });
});

describe("an app view in the main window's frame layer", () => {
  it("registers the frame as it is mounted and answers its first hello (the sidebar's Browser, the launcher)", async () => {
    const id = "v_sidebar_open";
    // What `openView({appId})` puts in the layout (the store's own pop-out mode is off for this test: the item is set directly).
    m.store.layout.value = { ...m.store.layout.value, items: [{ id, appId: APP.id, viewId: "main", slot: "pane" }] } as never;
    const el = mount(h("div", { class: "shell" }, h(m.FrameLayer, {})));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const iframe = el.querySelector(`.fl-host[data-frame="${id}"] iframe`) as HTMLIFrameElement;
    expect(iframe).toBeTruthy();
    expect(m.bridge.frameById(id)).toBeDefined(); // no paint needed
    const win = iframe.contentWindow!;
    const posted = spyOn(win);
    hello(win);
    await settle();
    expect(posted.find((p) => p.type === "init")).toMatchObject({ app: { id: APP.id }, view: { id: "main", instance: id, slot: "pane" } });
    expect(m.bridge.frameById(id)!.ready).toBe(true);
  });
});
