// Native page hosting against a fake host.webview: placement, visibility rules, events, iframe fallback.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hush, said, saidText } from "./test-support/said";

const store = new Map<string, unknown>();
let roleNow: string | null = null;
let handler: ((e: unknown) => void) | null = null;
let onPressure: ((e: { level: "critical" }) => void) | undefined;
const emit = (e: unknown) => { if (!handler) throw new Error("no webview handler"); handler(e); };
let n = 0;
const wv = {
  create: vi.fn(async (_a: unknown) => ({ id: `wv${++n}` })),
  navigate: vi.fn(async () => ({})), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})),
  back: vi.fn(async () => ({})), forward: vi.fn(async () => ({})), reload: vi.fn(async () => ({})), stop: vi.fn(async () => ({})),
  syncCookies: vi.fn(async () => ({})), adopt: vi.fn(async (): Promise<object> => ({ adopted: false })),
  close: vi.fn(async () => ({})), zoom: vi.fn(async () => ({})), find: vi.fn(async () => ({ found: true })),
  eval: vi.fn(async (_id: string, _s: string): Promise<unknown> => ({})),
  capture: vi.fn(), list: vi.fn(), cancelDownload: vi.fn(),
  onEvent: vi.fn((fn: (e: unknown) => void) => { handler = fn; return () => {}; }),
};

vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", async () => ({
  standalone: false,
  isVisible: () => true,
  iframeRect: async () => ({ x: 100, y: 50, w: 900, h: 700 }),
  refreshRect: async () => ({ x: 100, y: 50, w: 900, h: 700 }),
  hostRole: async () => roleNow,
  viewId: () => "main",
  viewInstance: () => "i1",
  viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    on: (name: string, fn: typeof onPressure) => {
      if (name === "memoryPressure") onPressure = fn;
      return () => { if (name === "memoryPressure") onPressure = undefined; };
    },
    kv: {
      get: async (k: string) => store.get(k),
      set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); },
      delete: async (k: string) => { store.delete(k); },
      list: async () => [],
    },
    ui: { ...(await import("./test-support/said")).sayingUi, openView: vi.fn() },
    cap: vi.fn(async () => ({})),
  },
}));

const { MiniApiError } = await import("@mini/sdk");
const P = await import("./pages");
const S = await import("./state");
const PS = await import("./profileState");

const flush = () => new Promise((r) => setTimeout(r, 0));
const open = (id: string, url: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url, now: Date.now(), ...extra } as Parameters<typeof S.dispatch>[0]);
/** The page leases the view keeps under browser.owners, as the tests read them back. */
type Owners = Record<string, { instance?: string } & Record<string, unknown>>;

let stop: (() => void)[] = [];
beforeEach(async () => {
  for (const s of stop) s();
  stop = [];
  store.clear(); n = 0; handler = null; roleNow = null;
  for (const f of Object.values(wv)) f.mockClear();
  wv.create.mockImplementation(async () => ({ id: `wv${++n}` }));
  wv.list.mockReset();
  for (const id of new Set([...Object.keys(P.pages.value), ...Object.keys(P.iframeSrc.value)])) await P.closePage(id);
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  S.history.value = [];
  P.mode.value = "unknown"; P.visible.value = true; P.cover.value = false;
  const el = document.createElement("div");
  el.getBoundingClientRect = () => ({ left: 10, top: 40, width: 800, height: 600, right: 810, bottom: 640 }) as DOMRect;
  P.setContainer(el);
  stop = P.startPageEffects();
});

describe("native webview placement", () => {
  it("uses the shell width for a full-width Browser card even before innerWidth updates", async () => {
    const el = document.createElement("div");
    try {
      vi.stubGlobal("innerWidth", 900);
      el.dataset.fillWidth = "";
      el.getBoundingClientRect = () => new DOMRect(0, 40, 624, 600);
      P.setContainer(el);
      wv.create.mockResolvedValueOnce({ id: "cef_full" });
      await open("a", "https://a.example/");
      await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("cef_full"));
      expect(wv.create).toHaveBeenCalledWith(expect.objectContaining({ bounds: { x: 100, y: 90, w: 900, h: 600 } }));
    } finally { vi.unstubAllGlobals(); }
  });

  it("keeps a flush right edge when the iframe shrinks before the shell rect arrives", async () => {
    const el = document.createElement("div");
    try {
      vi.stubGlobal("innerWidth", 624);
      el.getBoundingClientRect = () => new DOMRect(0, 40, 624, 600);
      P.setContainer(el);
      wv.create.mockResolvedValueOnce({ id: "cef_test" });
      await open("a", "https://a.example/");
      await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("cef_test"));
      const bounds = { x: 100, y: 90, w: 900, h: 600 };
      expect(wv.create).toHaveBeenCalledWith(expect.objectContaining({ bounds }));
      expect(wv.setBounds).toHaveBeenCalledWith("cef_test", bounds);
      P.cover.value = true;
      await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith("cef_test"));
      wv.setBounds.mockClear();
      P.cover.value = false;
      await vi.waitFor(() => expect(wv.setBounds).toHaveBeenCalledWith("cef_test", bounds));
    } finally { vi.unstubAllGlobals(); }
  });

  it("keeps a narrow split inside its frame and remeasures before first show", async () => {
    const el = document.createElement("div");
    el.getBoundingClientRect = () => new DOMRect(10, 40, 155, 125);
    P.setContainer(el);
    wv.create.mockImplementationOnce(async () => {
      el.getBoundingClientRect = () => new DOMRect(10, 40, 1200, 900);
      return { id: "late" };
    });
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("late"));
    expect(wv.create).toHaveBeenCalledWith(expect.objectContaining({ bounds: { x: 110, y: 90, w: 155, h: 125 } }));
    expect(wv.setBounds).toHaveBeenCalledWith("late", { x: 110, y: 90, w: 890, h: 660 });
    expect(wv.setBounds).toHaveBeenCalledBefore(wv.show);
  });

  it("does not reveal a page over a Mini overlay opened during split placement", async () => {
    const el = document.createElement("div");
    el.getBoundingClientRect = () => new DOMRect(10, 40, 320, 480);
    wv.create.mockImplementationOnce(async () => {
      P.setContainer(el);
      return { id: "moving" };
    });
    wv.setBounds.mockImplementationOnce(async () => { P.cover.value = true; return {}; });
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith("moving"));
    expect(wv.show).not.toHaveBeenCalled();
    P.cover.value = false;
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("moving"));
  });

  it("places a moving page on each shell rect without waiting another frame or hiding it", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    const el = document.createElement("div");
    wv.hide.mockClear(); wv.show.mockClear();
    const raf = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(42);
    try {
      P.setContainer(el);
      for (const width of [820, 850, 880, 850, 820]) {
        el.getBoundingClientRect = () => new DOMRect(10, 40, width, 600);
        P.onShellRect();
        await flush();
        expect(wv.setBounds).toHaveBeenLastCalledWith("wv1", { x: 110, y: 90, w: width, h: 600 });
      }
      expect(wv.hide).not.toHaveBeenCalled();
      expect(wv.show).not.toHaveBeenCalled();
    } finally { raf.mockRestore(); }
  });

  it("hides a collapsed split until it has a usable page box again", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    const el = document.createElement("div");
    el.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
    P.setContainer(el);
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith("wv1"));
    wv.show.mockClear();
    P.scheduleSync();
    await flush();
    expect(wv.show).not.toHaveBeenCalled();
    el.getBoundingClientRect = () => new DOMRect(10, 40, 320, 480);
    P.scheduleBounds();
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    expect(wv.setBounds).toHaveBeenCalledWith("wv1", { x: 110, y: 90, w: 320, h: 480 });
  });

  it("creates the active tab's webview at rect + container offset and shows it", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    expect(wv.create).toHaveBeenCalledWith(expect.objectContaining({ url: "https://a.example/", bounds: { x: 110, y: 90, w: 800, h: 600 }, private: false, agent: false }));
    expect(P.mode.value).toBe("native");
  });

  it("shows only the active tab and hides the others", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    await open("b", "https://b.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv2"));
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith("wv1"));
  });

  it.each(["b", "c"])("waits for native hide before showing only the last selected tab %s", async (last) => {
    for (const [id, view] of [["c", "wv1"], ["b", "wv2"], ["a", "wv3"]]) {
      await open(id, `https://${id}.example/`);
      await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith(view));
    }
    wv.show.mockClear();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    wv.hide.mockImplementationOnce(async () => { await pending; return {}; });
    try {
      await S.dispatch({ type: "activate", id: "b", now: Date.now() });
      await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith("wv3"));
      await flush();
      if (last === "c") await S.dispatch({ type: "activate", id: "c", now: Date.now() });
      expect(wv.show).not.toHaveBeenCalled();
    } finally { finish(); }
    await vi.waitFor(() => expect(wv.show.mock.calls).toEqual([[last === "c" ? "wv1" : "wv2"]]));
  });

  async function prepareTabSwitch() {
    await open("b", "https://b.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv2"));
    wv.show.mockClear();
    wv.hide.mockClear();
  }

  it("does not block a reveal on a page that the host already removed", async () => {
    await prepareTabSwitch();
    wv.hide.mockRejectedValueOnce(new MiniApiError("not_found", "That page is not open."));
    await S.dispatch({ type: "activate", id: "b", now: Date.now() });
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    expect(wv.hide).toHaveBeenCalledTimes(1);
  });

  it.each(["close", "menu", "retry"])("waits for a pending %s hide before revealing the destination", async (reason) => {
    await prepareTabSwitch();
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    if (reason === "retry") wv.hide.mockRejectedValueOnce(new Error("temporarily unavailable"));
    wv.hide.mockImplementationOnce(async () => { await pending; return {}; });
    let release: (() => void) | undefined;
    try {
      if (reason === "close") P.hidePageNow("a");
      if (reason === "menu") {
        wv.capture.mockResolvedValueOnce(undefined);
        release = (await import("./shell")).occlude("menu");
        await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith("wv2"));
        release();
        release = undefined;
      }
      await S.dispatch({ type: "activate", id: "b", now: Date.now() });
      await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith("wv2"));
      await flush();
      expect(wv.show).not.toHaveBeenCalled();
      expect(wv.hide).toHaveBeenCalledTimes(reason === "retry" ? 2 : 1);
    } finally { finish(); release?.(); }
    await vi.waitFor(() => expect(wv.show.mock.calls).toEqual([["wv1"]]));
  });

  it("keeps the next native page hidden after persistent failure and recovers on a later sync", async () => {
    await prepareTabSwitch();
    wv.hide.mockRejectedValue(new Error("host offline"));
    try {
      await S.dispatch({ type: "activate", id: "b", now: Date.now() });
      await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith("wv2"));
      await flush();
      expect(wv.show).not.toHaveBeenCalled();
      const attempts = wv.hide.mock.calls.length;
      await flush();
      expect(wv.hide).toHaveBeenCalledTimes(attempts);
    } finally { wv.hide.mockResolvedValue({}); }
    P.scheduleSync();
    await vi.waitFor(() => expect(wv.show.mock.calls).toEqual([["wv1"]]));
  });

  it("hides when the view is not visible or the app covers the page", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalled());
    wv.hide.mockClear();
    P.visible.value = false;
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith("wv1", { reason: "occluded" }));
    wv.show.mockClear();
    P.visible.value = true;
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    wv.hide.mockClear();
    P.cover.value = true;
    await vi.waitFor(() => expect(wv.hide).toHaveBeenCalledWith("wv1"));
    // no `overlays` signal any more: opening a menu must not touch the page
    expect((P as Record<string, unknown>).overlays).toBeUndefined();
  });

  it("defers creating the active tab while the view is hidden and creates it once shown", async () => {
    P.visible.value = false;
    await open("a", "https://a.example/");
    await flush();
    expect(wv.create).not.toHaveBeenCalled();
    P.visible.value = true;
    await vi.waitFor(() => expect(wv.create).toHaveBeenCalledWith(expect.objectContaining({ url: "https://a.example/", visible: true })));
  });

  it("sends bounds and visibility only when they changed", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    await flush(); await flush();
    wv.setBounds.mockClear(); wv.show.mockClear();
    P.scheduleSync(); P.scheduleBounds();
    await new Promise((r) => setTimeout(r, 400)); // ensurePage resumes from its ownership wait (about 80 ms) in this time
    expect(wv.setBounds).not.toHaveBeenCalled();
    expect(wv.show).not.toHaveBeenCalled();
  });

  it("does not create webviews for internal pages and closes pages of closed tabs", async () => {
    await open("h", "mini://history");
    await flush();
    expect(wv.create).not.toHaveBeenCalled();
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    await S.dispatch({ type: "close", id: "a" });
    await vi.waitFor(() => expect(wv.close).toHaveBeenCalledWith("wv1"));
  });

  it("passes private and agent flags through", async () => {
    await open("p", "https://p.example/", { private: true });
    await vi.waitFor(() => expect(wv.create).toHaveBeenCalledWith(expect.objectContaining({ private: true })));
    await open("g", "https://g.example/", { agent: true, activate: false });
    await P.ensurePage(S.tabs.value.tabs.find((t) => t.id === "g")!);
    expect(wv.create).toHaveBeenLastCalledWith(expect.objectContaining({ agent: true, private: false }));
  });

  it("says a page's form is clean only when the page answers so in time", async () => {
    const { FORM_CHECK_MS } = await import("./tabManager");
    await open("ask", "https://ask.fixture.invalid/");
    await vi.waitFor(() => expect(P.pages.value.ask?.wvId).toBeTruthy());
    const previous = wv.eval.getMockImplementation();
    const says = (answer: () => Promise<unknown>) => { wv.eval.mockImplementation(answer); return P.formIsClean("ask"); };
    try {
      expect(await says(async () => false)).toBe(true);
      expect(await says(async () => true)).toBe(false);
      expect(await says(async () => ({}))).toBe(false);
      expect(await says(async () => { throw new Error("gone"); })).toBe(false);
      vi.useFakeTimers();
      const late = says(() => new Promise(() => {}));
      await vi.advanceTimersByTimeAsync(FORM_CHECK_MS);
      expect(await late).toBe(false);
    } finally { vi.useRealTimers(); if (previous) wv.eval.mockImplementation(previous); }
  });

  it("leaves a background tab awake when the mocked Host reports a same-address load during its clean-form check", async () => {
    const { FORM_DIRTY_SCRIPT } = await import("./tabManager");
    const url = "https://form.fixture.invalid/";
    await open("form", url);
    await vi.waitFor(() => expect(P.pages.value.form?.wvId).toBe("wv1"));
    await open("other", "https://other.fixture.invalid/");
    await vi.waitFor(() => expect(P.pages.value.other?.wvId).toBe("wv2"));
    await open("active", "mini://newtab");
    expect(S.tabs.value.activeId).toBe("active");
    wv.close.mockClear(); // setup may close a previous case's fixture views before reusing their IDs
    let reply!: (value: boolean) => void;
    const oldClean = new Promise<boolean>(resolve => { reply = resolve; });
    const previous = wv.eval.getMockImplementation();
    wv.eval.mockImplementation(async (id, script) => script === FORM_DIRTY_SCRIPT ? (id === "wv1" ? oldClean : true) : {});
    try {
      if (!onPressure) throw new Error("Expected the synthetic memory-pressure listener");
      onPressure({ level: "critical" });
      await vi.waitFor(() => expect(wv.eval).toHaveBeenCalledWith("wv1", FORM_DIRTY_SCRIPT));
      emit({ type: "webview.event", id: "wv1", event: "loading", url, loading: true });
      reply(false);
      // The original pass continued to its next background candidate.
      await vi.waitFor(() => expect(wv.eval).toHaveBeenCalledWith("wv2", FORM_DIRTY_SCRIPT));
      expect(P.pages.value.form?.wvId).toBe("wv1");
      expect(S.tabs.value.tabs.find(t => t.id === "form")?.sleeping).not.toBe(true);
      expect(wv.close).not.toHaveBeenCalledWith("wv1");
    } finally { if (previous) wv.eval.mockImplementation(previous); }
  });

  it("sleeping closes the webview; activating wakes it with a new one", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    await open("b", "https://b.example/");
    await vi.waitFor(() => expect(P.pages.value.b?.wvId).toBe("wv2"));
    await P.sleepTab("a");
    expect(wv.close).toHaveBeenCalledWith("wv1");
    expect(S.tabs.value.tabs.find((t) => t.id === "a")?.sleeping).toBe(true);
    await S.dispatch({ type: "activate", id: "a", now: Date.now() });
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv3"));
  });

  it("BRW-29: a tab that slept wakes where it was scrolled and says so once its page has loaded", async () => {
    const L = await import("./live");
    hush(L);
    wv.eval.mockImplementation(async (_id: string, script: string) => (script.includes("scrollY") ? [0, 640] : {}));
    try {
      await open("a", "https://a.example/");
      await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
      await open("b", "https://b.example/");
      await vi.waitFor(() => expect(P.pages.value.b?.wvId).toBe("wv2"));
      await P.sleepTab("a");
      expect(S.tabs.value.tabs.find((t) => t.id === "a")?.sleeping).toBe(true);
      await S.dispatch({ type: "activate", id: "a", now: Date.now() });
      await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv3"));
      expect(wv.eval).not.toHaveBeenCalledWith("wv3", "window.scrollTo(0, 640)");
      emit({ type: "webview.event", id: "wv3", event: "loaded", url: "https://a.example/" });
      await vi.waitFor(() => expect(wv.eval).toHaveBeenCalledWith("wv3", "window.scrollTo(0, 640)"));
      expect(saidText(L)).toContain("Woke up · back where you left it");
      // Said once: a later load of the same page is an ordinary load.
      hush(L);
      emit({ type: "webview.event", id: "wv3", event: "loaded", url: "https://a.example/" });
      await flush();
      expect(said(L)).toEqual([]);
    } finally { wv.eval.mockImplementation(async () => ({})); }
  });

  it("BRW-29: a tab woken from the top of its page restores nothing and says only that it woke", async () => {
    const L = await import("./live");
    hush(L);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    await open("b", "https://b.example/");
    await vi.waitFor(() => expect(P.pages.value.b?.wvId).toBe("wv2"));
    await P.sleepTab("a");
    await S.dispatch({ type: "activate", id: "a", now: Date.now() });
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv3"));
    emit({ type: "webview.event", id: "wv3", event: "loaded", url: "https://a.example/" });
    await vi.waitFor(() => expect(saidText(L)).toContain("Woke up · the page loaded again"));
    expect(wv.eval.mock.calls.some(([, script]) => String(script).startsWith("window.scrollTo"))).toBe(false);
  });
});

describe("webview events", () => {
  it.each(["private", "agent"])("does not read the colour from %s tabs", async kind => {
    await open("a", "https://a.example/", { [kind]: true, activate: true });
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    emit({ type: "webview.event", id: "wv1", event: "loaded", url: "https://a.example/" });
    expect(wv.eval).not.toHaveBeenCalledWith("wv1", expect.stringContaining("theme-color"));
  });

  it.each(["reload", "other origin"])("drops a late page colour after a change to %s", async (change) => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    const loaded = { type: "webview.event", id: "wv1", event: "loaded", url: "https://a.example/" };
    let finish!: (value: string) => void;
    wv.eval.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve; }));
    emit(loaded);
    expect(wv.eval).toHaveBeenCalledWith("wv1", expect.stringContaining("theme-color"));
    if (change === "reload") {
      wv.eval.mockResolvedValueOnce("rgb(12, 34, 56)");
      emit(loaded);
    } else {
      emit({ ...loaded, event: "navigated", loading: false, url: "https://b.example/" });
    }
    await flush();
    finish("rgb(1, 2, 3)");
    await flush();
    expect(P.pages.value.a.color).toBe(change === "reload" ? "rgb(12, 34, 56)" : undefined);
    emit({ type: "webview.event", id: "wv1", event: "loading" });
    expect(P.pages.value.a.color).toBeUndefined();
  });

  it("marks same-address load completion without treating fragment navigation as a completed load", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    emit({ type: "webview.event", id: "wv1", event: "loaded", url: "https://a.example/" });
    const first = P.pages.value.a;
    emit({ type: "webview.event", id: "wv1", event: "navigated", loading: false, url: "https://a.example/#summary" });
    await flush();
    expect(P.pages.value.a.loadCompletion).toBe(first.loadCompletion);
    emit({ type: "webview.event", id: "wv1", event: "loaded", url: "https://a.example/#summary" });
    expect(P.pages.value.a.loadStart).toBe(first.loadStart);
    expect(P.pages.value.a.loadCompletion).not.toBe(first.loadCompletion);
  });

  it.each(["navigate", "back", "forward", "reload"] as const)("waits for the delayed load after idle %s", async (op) => {
    wv.list.mockResolvedValue({ webviews: [{ id: "wv1", loading: false }] } as never);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.loading).toBe(false));
    if (op === "back" || op === "forward") wv[op].mockResolvedValueOnce({ navigated: true });
    if (op === "navigate") await P.navigate("a", "https://a.example/next");
    else await P.control("a", op);
    let done = false;
    const idle = P.waitLoaded("a", 500).then((result) => { done = true; return result; });
    await flush();
    expect(done).toBe(false);
    emit({ type: "webview.event", id: "wv1", event: "loading" });
    emit({ type: "webview.event", id: "wv1", event: "loaded" });
    expect(await idle).toBe(true);
  });

  it.each(["navigate", "back", "forward", "reload"] as const)("restores idle state if %s fails", async (op) => {
    wv.list.mockResolvedValue({ webviews: [{ id: "wv1", loading: false }] } as never);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.loading).toBe(false));
    wv[op].mockRejectedValueOnce(new Error("host failed"));
    const next = P.waitNextLoad("a", 60);
    const action = op === "navigate" ? P.navigate("a", "https://a.example/next") : P.control("a", op);
    await expect(action).rejects.toThrow("host failed");
    if (op === "navigate") expect(P.pages.value.a?.failed).toBe("host failed");
    else expect(P.pages.value.a?.failed).toBeUndefined();
    expect(await P.waitLoaded("a", 100)).toBe(true);
    expect(await next).toBe(false);
  });

  it.each(["back", "forward", "reload"] as const)("takes the note of a page that did not open away on %s, and keeps it when there is nowhere to go", async (op) => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    emit({ type: "webview.event", id: "wv1", event: "loadError", error: "Could not connect to 127.0.0.1: Connection refused" });
    expect(P.pages.value.a?.failed).toContain("refused");
    if (op !== "reload") {
      wv[op].mockResolvedValueOnce({ navigated: false });
      await P.control("a", op);
      expect(P.pages.value.a?.failed).toContain("refused");
      wv[op].mockResolvedValueOnce({ navigated: true });
    }
    await P.control("a", op);
    expect(P.pages.value.a?.failed).toBeUndefined();
  });

  it.each(["back", "forward"] as const)("does not complete a next-load waiter for idle no-op %s", async (op) => {
    wv.list.mockResolvedValue({ webviews: [{ id: "wv1", loading: false }] } as never);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.loading).toBe(false));
    const next = P.waitNextLoad("a", 60);
    wv[op].mockResolvedValueOnce({ navigated: false });
    await P.control("a", op);
    expect(await P.waitLoaded("a", 100)).toBe(true);
    expect(await next).toBe(false);
  });

  it.each(["back", "forward", "reload"] as const)("ignores an initial snapshot after %s starts", async (op) => {
    let resolve!: (value: any) => void;
    wv.list.mockImplementation(() => new Promise((r) => { resolve = r; }) as never);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(resolve).toBeTypeOf("function"));
    let completed = false;
    if (op !== "reload") wv[op].mockResolvedValueOnce({ navigated: true });
    const next = P.waitNextLoad("a", 1000).then((result) => { completed = result; return result; });
    await P.control("a", op);
    resolve({ webviews: [{ id: "wv1", loading: false }] });
    await flush();
    expect(P.pages.value.a?.loading).toBe(true);
    expect(completed).toBe(false);
    emit({ type: "webview.event", id: "wv1", event: "loaded" });
    expect(await next).toBe(true);
  });

  it.each(["back", "forward"] as const)("clears the spinner after a no-op %s without completing a load waiter", async (op) => {
    let resolve!: (value: any) => void;
    wv.list.mockImplementationOnce(() => new Promise((r) => { resolve = r; }) as never)
      .mockResolvedValue({ webviews: [{ id: "wv1", loading: false }] } as never);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(resolve).toBeTypeOf("function"));
    const next = P.waitNextLoad("a", 100);
    wv[op].mockResolvedValueOnce({ navigated: false });
    await P.control("a", op);
    resolve({ webviews: [{ id: "wv1", loading: false }] });
    await flush();
    expect(P.pages.value.a?.loading).toBe(false);
    expect(await next).toBe(false);
  });

  it("notifies idle waiters but not next-load waiters after a confirmed no-op", async () => {
    wv.list.mockResolvedValue({ webviews: [{ id: "wv1", loading: true }] } as never);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    const idle = P.waitLoaded("a", 100);
    const next = P.waitNextLoad("a", 100);
    wv.list.mockResolvedValue({ webviews: [{ id: "wv1", loading: false }] } as never);
    wv.back.mockResolvedValueOnce({ navigated: false });
    await P.control("a", "back");
    expect(await idle).toBe(true);
    expect(await next).toBe(false);
  });

  it("does not treat an ambiguous legacy response as a completed load", async () => {
    let resolve!: (value: any) => void;
    wv.list.mockImplementationOnce(() => new Promise((r) => { resolve = r; }) as never)
      .mockResolvedValue({ webviews: [{ id: "wv1", loading: false }] } as never);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(resolve).toBeTypeOf("function"));
    await P.control("a", "back");
    resolve({ webviews: [{ id: "wv1", loading: false }] });
    await flush();
    expect(P.pages.value.a?.loading).toBe(true);
    emit({ type: "webview.event", id: "wv1", event: "loading" });
    emit({ type: "webview.event", id: "wv1", event: "loaded" });
    expect(P.pages.value.a?.loading).toBe(false);
  });

  it.each((["navigate", "back", "forward", "reload"] as const).flatMap((start) => (["back", "forward"] as const).map((op) => [start, op] as const)))("does not settle pending %s after no-op %s", async (start, op) => {
    wv.list.mockResolvedValue({ webviews: [{ id: "wv1", loading: false }] } as never);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.loading).toBe(false));
    if (start === "back" || start === "forward") wv[start].mockResolvedValueOnce({ navigated: true });
    if (start === "navigate") await P.navigate("a", "https://a.example/next");
    else await P.control("a", start);
    let done = false;
    const idle = P.waitLoaded("a", 1000).then((result) => { done = true; return result; });
    wv[op].mockResolvedValueOnce({ navigated: false });
    await P.control("a", op);
    await flush();
    expect(done).toBe(false);
    expect(P.pages.value.a?.loading).toBe(true);
    emit({ type: "webview.event", id: "wv1", event: "loading" });
    emit({ type: "webview.event", id: "wv1", event: "loaded" });
    expect(await idle).toBe(true);
  });

  it.each(["back", "forward"] as const)("keeps an existing load after a no-op %s", async (op) => {
    wv.list.mockResolvedValue({ webviews: [{ id: "wv1", loading: true }] } as never);
    wv[op].mockResolvedValueOnce({ navigated: false });
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    await P.control("a", op);
    expect(P.pages.value.a?.loading).toBe(true);
  });

  it.each(["back", "forward"] as const)("ignores a no-op %s snapshot after a newer load", async (op) => {
    let resolve!: (value: any) => void;
    wv.list.mockResolvedValueOnce({ webviews: [{ id: "wv1", loading: true }] } as never)
      .mockImplementationOnce(() => new Promise((r) => { resolve = r; }) as never);
    wv[op].mockResolvedValueOnce({ navigated: false });
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    const control = P.control("a", op);
    await vi.waitFor(() => expect(resolve).toBeTypeOf("function"));
    emit({ type: "webview.event", id: "wv1", event: "loading" });
    resolve({ webviews: [{ id: "wv1", loading: false }] });
    await control;
    expect(P.pages.value.a?.loading).toBe(true);
  });

  it("does not report a stopped load as a completed navigation", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    const next = P.waitNextLoad("a", 50);
    await P.control("a", "stop");
    expect(P.pages.value.a?.loading).toBe(false);
    expect(await next).toBe(false);
  });

  it("waits for an answer from a new address, and knows when Stop came before one", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    expect(P.pages.value.a).toMatchObject({ loading: true, unanswered: true });
    // Nothing ever showed in this tab: a card with Try again takes the empty page's place.
    await P.control("a", "stop");
    expect(P.pages.value.a).toMatchObject({ loading: false, stopped: true, failed: "You stopped it before the site answered." });
    await P.retryPage("a");
    expect(P.pages.value.a).toMatchObject({ loading: true, unanswered: true, failed: undefined, stopped: undefined });
    emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://a.example/" });
    expect(P.pages.value.a).toMatchObject({ loading: true, unanswered: undefined });
    emit({ type: "webview.event", id: "wv1", event: "loaded" });
    // The page before is still there when the next address is stopped, so no card covers it.
    await P.navigate("a", "https://b.example/");
    expect(P.pages.value.a?.unanswered).toBe(true);
    await P.control("a", "stop");
    expect(P.pages.value.a).toMatchObject({ stopped: true, failed: undefined });
    // Asked for again, a page that is open stays one that answered.
    emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://a.example/" });
    await P.control("a", "reload");
    expect(P.pages.value.a).toMatchObject({ loading: true, unanswered: undefined, stopped: undefined });
  });

  it("reconciles a page that finished before create returned", async () => {
    wv.list.mockResolvedValue({ webviews: [{ id: "wv1", loading: false }] } as never);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.loading).toBe(false));
  });

  it("reconciles completion despite an unrelated progress event", async () => {
    let resolve!: (value: any) => void;
    wv.list.mockImplementation(() => new Promise((r) => { resolve = r; }) as never);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(resolve).toBeTypeOf("function"));
    emit({ type: "webview.event", id: "wv1", event: "progress", progress: 0.5 });
    resolve({ webviews: [{ id: "wv1", loading: false }] });
    await flush();
    expect(P.pages.value.a?.loading).toBe(false);
  });

  it("does not let an old stop completion cancel a newer load", async () => {
    let resolve!: () => void;
    wv.stop.mockImplementationOnce(() => new Promise((r) => { resolve = () => r({}); }));
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    const stopping = P.control("a", "stop");
    emit({ type: "webview.event", id: "wv1", event: "loading" });
    resolve();
    await stopping;
    expect(P.pages.value.a?.loading).toBe(true);
  });

  it("does not show loading when back has no history", async () => {
    wv.list.mockResolvedValue({ webviews: [{ id: "wv1", loading: false }] } as never);
    wv.back.mockResolvedValueOnce({ navigated: false });
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    emit({ type: "webview.event", id: "wv1", event: "loaded" });
    await P.control("a", "back");
    expect(P.pages.value.a?.loading).toBe(false);
  });
  it("ignores an old snapshot after a newer load starts in a hidden private tab", async () => {
    let resolve!: (value: any) => void;
    wv.list.mockImplementation(() => new Promise((r) => { resolve = r; }) as never);
    await open("a", "https://a.example/", { private: true });
    await vi.waitFor(() => expect(resolve).toBeTypeOf("function"));
    P.visible.value = false;
    emit({ type: "webview.event", id: "wv1", event: "loading" });
    resolve({ webviews: [{ id: "wv1", loading: false }] });
    await flush();
    expect(P.pages.value.a?.loading).toBe(true);
    emit({ type: "webview.event", id: "wv1", event: "loaded" });
    expect(P.pages.value.a?.loading).toBe(false);
  });
  it("navigated updates the tab and records history; title patches it", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://a.example/next" });
    await vi.waitFor(() => expect(S.tabs.value.tabs[0].url).toBe("https://a.example/next"));
    emit({ type: "webview.event", id: "wv1", event: "title", url: "https://a.example/next", title: "Next page" });
    await vi.waitFor(() => expect(S.tabs.value.tabs[0].title).toBe("Next page"));
    await S.flushHistory();
    expect(S.history.value.map((h) => [h.url, h.title])).toContainEqual(["https://a.example/next", "Next page"]);
  });

  it("records the page a new tab was opened at, once, though the engine never says it navigated", async () => {
    await open("a", "https://a.example/first");
    await vi.waitFor(() => { expect(handler).toBeTruthy(); expect(P.pages.value.a?.wvId).toBeTruthy(); });
    const id = P.pages.value.a?.wvId;
    const load = async (wvId: string | undefined) => {
      emit({ type: "webview.event", id: wvId, event: "loading", url: "https://a.example/first" });
      emit({ type: "webview.event", id: wvId, event: "title", title: "First page" });
      emit({ type: "webview.event", id: wvId, event: "loaded", url: "https://a.example/first" });
      await S.flushHistory();
    };
    await load(id);
    expect(S.history.value.map((h) => [h.url, h.title])).toEqual([["https://a.example/first", "First page"]]);
    const at = S.history.value[0]?.visitedAt;
    // A reload, and a page made again after sleep, are not new visits.
    await load(id);
    await P.closePage("a");
    const tab = S.tabs.value.tabs[0];
    if (!tab) throw new Error("the tab is gone");
    await P.ensurePage(tab);
    expect(P.pages.value.a?.wvId).not.toBe(id);
    await load(P.pages.value.a?.wvId);
    expect(S.history.value).toHaveLength(1);
    expect(S.history.value[0]?.visitedAt).toBe(at);
  });

  it("keeps a private tab's first page out of history", async () => {
    await open("p", "https://secret.example/first", { private: true });
    await vi.waitFor(() => { expect(handler).toBeTruthy(); expect(P.pages.value.p?.wvId).toBeTruthy(); });
    emit({ type: "webview.event", id: P.pages.value.p?.wvId, event: "loading", url: "https://secret.example/first" });
    await S.flushHistory();
    expect(S.history.value).toEqual([]);
  });

  it("private tabs never reach history", async () => {
    await open("p", "https://secret.example/", { private: true });
    await vi.waitFor(() => expect(handler).toBeTruthy());
    emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://secret.example/x" });
    emit({ type: "webview.event", id: "wv1", event: "title", title: "Secret" });
    await flush();
    await S.flushHistory();
    // The page address lives only in the session-scoped private key, never in history or the shared tab list.
    expect(JSON.stringify(store.get("browser.history") ?? [])).not.toContain("secret.example");
    expect(JSON.stringify(store.get("browser.tabs") ?? {})).not.toContain("secret.example");
    expect(S.history.value).toEqual([]);
  });

  it("agent tabs are recorded as agent visits", async () => {
    await open("g", "https://g.example/", { agent: true, activate: true });
    await vi.waitFor(() => expect(handler).toBeTruthy());
    emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://g.example/" });
    await S.flushHistory();
    expect(S.history.value[0]).toMatchObject({ by: "agent" });
  });

  it("loading/loaded drive the loading flag and release waiters", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    emit({ type: "webview.event", id: "wv1", event: "loading" });
    expect(P.pages.value.a.loading).toBe(true);
    const done = P.waitLoaded("a", 1000);
    emit({ type: "webview.event", id: "wv1", event: "loaded" });
    expect(await done).toBe(true);
    expect(P.pages.value.a.loading).toBe(false);
  });

  it("newWindow opens a tab next to the source, as an agent tab when the source is one", async () => {
    await open("g", "https://g.example/", { agent: true, activate: true });
    await vi.waitFor(() => expect(handler).toBeTruthy());
    emit({ type: "webview.event", id: "wv1", event: "newWindow", url: "https://popup.example/" });
    await vi.waitFor(() => expect(S.tabs.value.tabs.some((t) => t.url === "https://popup.example/")).toBe(true));
    expect(S.tabs.value.tabs.find((t) => t.url === "https://popup.example/")).toMatchObject({ agent: true });
  });

  it("ignores events of unknown webviews", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    emit({ type: "webview.event", id: "nope", event: "navigated", url: "https://evil.example/" });
    await flush();
    expect(S.tabs.value.tabs[0].url).toBe("https://a.example/");
  });
});

describe("controls, find, eval, reader", () => {
  it("retires navigation when its tab closes before the address save settles", async () => {
    await open("remaining", "https://remaining.fixture.invalid/", { activate: false });
    await open("closing", "https://closing.fixture.invalid/");
    await vi.waitFor(() => expect(P.pages.peek().closing?.wvId).toBe("wv1"));

    const navigation = P.navigate("closing", "https://closing.fixture.invalid/next");
    const close = S.dispatch({ type: "close", id: "closing" });
    await expect(navigation).resolves.toBeUndefined();
    await close;
    expect(wv.navigate).not.toHaveBeenCalled();
    expect(S.tabs.peek().tabs).toMatchObject([{ id: "remaining", url: "https://remaining.fixture.invalid/" }]);
    expect(S.tabs.peek().activeId).toBe("remaining");
  });

  it.each(["original address", "different address"] as const)("keeps reopened scroll only for the original address (%s)", async destination => {
    const original = "https://docs.fixture.invalid/article";
    const different = "https://docs.fixture.invalid/other";
    const restore = "window.scrollTo(0, 640)";
    await open("reopened", original);
    await vi.waitFor(() => expect(P.pages.peek().reopened?.wvId).toBe("wv1"));
    P.restoreScrollOnLoad("reopened", { x: 0, y: 640 });
    expect(wv.eval).not.toHaveBeenCalledWith("wv1", restore);

    const next = destination === "different address" ? different : original;
    await P.navigate("reopened", next);
    expect(wv.navigate).toHaveBeenCalledWith("wv1", next);
    emit({ type: "webview.event", id: "wv1", event: "loaded", url: next });
    await flush();
    if (destination === "different address") expect(wv.eval).not.toHaveBeenCalledWith("wv1", restore);
    else expect(wv.eval).toHaveBeenCalledWith("wv1", restore);
    expect(S.tabs.peek().tabs.find(tab => tab.id === "reopened")?.url).toBe(next);
  });

  it("navigate uses webview.navigate; controls map to ops; zoom is clamped and stored", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    await P.navigate("a", "https://a.example/other");
    expect(wv.navigate).toHaveBeenCalledWith("wv1", "https://a.example/other");
    await P.control("a", "back"); await P.control("a", "reload");
    expect(wv.back).toHaveBeenCalledWith("wv1"); expect(wv.reload).toHaveBeenCalledWith("wv1");
    await P.setZoom("a", 9);
    expect(wv.zoom).toHaveBeenCalledWith("wv1", 3);
    expect(S.tabs.value.tabs[0].zoom).toBe(3);
  });

  it("findIn calls webview.find and counts through eval", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    wv.eval.mockResolvedValueOnce({ count: 12 });
    expect(await P.findIn("a", "memory")).toEqual({ found: true, count: 12 });
    expect(wv.find).toHaveBeenCalledWith("wv1", "memory", false);
  });

  it("fetchArticle evals the snapshot script and extracts the article", async () => {
    await open("a", "https://a.example/post");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    const p = "Calm software asks for attention only when it matters, and gives it back quickly, which is rare. ";
    wv.eval.mockResolvedValueOnce({ url: "https://a.example/post", html: `<html><head><title>Calm</title></head><body><article><p>${p.repeat(2)}</p><p>Second paragraph, with its own words and commas, so it stays. ${p}</p></article></body></html>` });
    const a = await P.fetchArticle("a");
    expect(a.title).toBe("Calm");
    expect(a.blocks.length).toBe(2);
    expect(a.url).toBe("https://a.example/post");
  });

  it("fetchArticle with typeset reads notes and figures, and draws only the figures it kept", async () => {
    await open("a", "https://a.example/post");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    const p = "Calm software asks for attention only when it matters, and gives it back quickly, which is rare. ";
    wv.eval.mockResolvedValueOnce({ url: "https://a.example/post", html: `<html lang="en"><head><title>Calm</title></head><body><article><p>${p.repeat(2)}<sup><a href="#fn1">1</a></sup></p>
      <figure><img src="/f.jpg" alt="Figure" data-mini-img="0" data-mini-w="1200" data-mini-h="600"><figcaption>A caption.</figcaption></figure>
      <p>Second paragraph, with its own words and commas, so it stays. ${p}</p><ol class="footnotes"><li id="fn1">The note.</li></ol></article></body></html>` });
    wv.eval.mockResolvedValueOnce([{ i: 0, data: "data:image/jpeg;base64,QUJD" }]);
    const a = await P.fetchArticle("a", { typeset: true });
    expect(wv.eval.mock.calls.at(-2)?.[1]).toContain("data-mini-img");
    expect(wv.eval.mock.calls.at(-1)?.[1]).toContain('[{"i":0,"src":"/f.jpg"}]');
    expect(a.notes).toEqual([{ id: "n1", label: "1", text: "The note.", kind: "footnote" }]);
    expect(a.blocks.find((b) => b.t === "figure")).toMatchObject({ src: "data:image/jpeg;base64,QUJD", text: "A caption." });
  });

  it("fetchArticle with typeset keeps the figures described when drawing fails", async () => {
    await open("a", "https://a.example/post");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    const p = "Calm software asks for attention only when it matters, and gives it back quickly, which is rare. ";
    wv.eval.mockResolvedValueOnce({ url: "https://a.example/post", html: `<html><head><title>Calm</title></head><body><article><p>${p.repeat(2)}</p>
      <figure><img src="/f.jpg" alt="Figure" data-mini-img="0"></figure><p>Second paragraph, with its own words and commas. ${p}</p></article></body></html>` });
    wv.eval.mockRejectedValueOnce(new Error("eval failed"));
    const a = await P.fetchArticle("a", { typeset: true });
    expect(a.blocks.find((b) => b.t === "figure")).toMatchObject({ alt: "Figure" });
    expect(a.blocks.find((b) => b.t === "figure")).not.toHaveProperty("src");
  });
});

describe("iframe fallback", () => {
  it.each([{ private: true }, { agent: true }])("does not open isolated tabs in a server iframe: %o", async (flags) => {
    roleNow = "server";
    const id = flags.private ? "private-tab" : "agent-tab";
    await open(id, "https://secret.example/", flags);
    await P.ensurePage(S.tabs.value.tabs.find((t) => t.id === id)!);
    await vi.waitFor(() => expect(P.pages.value[id]?.failed).toContain("only in the Mini desktop app"));
    await P.navigate(id, "https://secret.example/next");
    expect(P.iframeSrc.value[id]).toBeUndefined();
    expect(wv.create).not.toHaveBeenCalled();
  });

  it.each([{ private: true }, { agent: true }])("says at once that such a tab will not load here, without waiting its time out: %o", async (flags) => {
    roleNow = "server";
    await open("isolated", "https://secret.example/", flags);
    await P.ensurePage(S.tabs.value.tabs[0]!);
    expect(P.pages.value.isolated?.failed).toContain("only in the Mini desktop app");
    const waited = await Promise.race([P.waitLoaded("isolated", 5_000), new Promise((r) => setTimeout(() => r("still waiting"), 200))]);
    expect(waited).toBe(false);
  });

  it("does not fall back to an iframe for an isolated tab when the host role is unknown", async () => {
    wv.create.mockRejectedValue(new MiniApiError("unsupported_role", "no desktop"));
    await open("isolated", "https://secret.example/", { private: true });
    await vi.waitFor(() => expect(P.pages.value.isolated?.failed).toContain("only in the Mini desktop app"));
    expect(P.iframeSrc.value.isolated).toBeUndefined();
  });

  it("switches to iframe mode when host.webview is unsupported and points frames at the tab URLs", async () => {
    wv.create.mockRejectedValue(new MiniApiError("unsupported_role", "no desktop"));
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.mode.value).toBe("iframe"));
    await vi.waitFor(() => expect(P.iframeSrc.value.a).toBe("https://a.example/"));
    await open("b", "https://b.example/");
    await vi.waitFor(() => expect(P.iframeSrc.value.b).toBe("https://b.example/"));
    expect(wv.show).not.toHaveBeenCalled();
  });

  it("restores lazily: background tabs get a frame only when first activated, not when the view falls back to iframes", async () => {
    wv.create.mockRejectedValue(new MiniApiError("unsupported_role", "no desktop"));
    const now = Date.now();
    // A restored session: one active tab and two background records, none with a page yet.
    await S.dispatch(
      { type: "open", id: "b", url: "https://b.example/", activate: false, now },
      { type: "open", id: "c", url: "https://c.example/", activate: false, now },
      { type: "open", id: "a", url: "https://a.example/", now },
    );
    await vi.waitFor(() => expect(P.iframeSrc.value.a).toBe("https://a.example/"));
    // Let every queued ensurePage (ownership, engine settle) run to the end before checking nothing else opened.
    for (let i = 0; i < 20; i++) await flush();
    await new Promise((r) => setTimeout(r, 50));
    expect(P.iframeSrc.value.b).toBeUndefined();
    expect(P.iframeSrc.value.c).toBeUndefined();
    await S.dispatch({ type: "activate", id: "b", now: Date.now() });
    await vi.waitFor(() => expect(P.iframeSrc.value.b).toBe("https://b.example/"));
    expect(P.iframeSrc.value.c).toBeUndefined();
  });

  it("a server host (role from /status) gets iframes without ever asking for a native view", async () => {
    roleNow = "server";
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.iframeSrc.value.a).toBe("https://a.example/"));
    expect(P.mode.value).toBe("iframe");
    expect(wv.create).not.toHaveBeenCalled();
  });

  it("other failures are shown on the page, not swallowed into a fallback", async () => {
    wv.create.mockRejectedValue(new MiniApiError("upstream_error", "The desktop refused."));
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.failed).toBe("The desktop refused."));
    expect(P.mode.value).toBe("unknown");
  });

  it("waits for ownership before navigating a new iframe", async () => {
    roleNow = "server";
    await open("a", "https://a.example/");
    await P.navigate("a", "https://a.example/two");
    expect(P.iframeSrc.value.a).toBe("https://a.example/two");
    P.onFrameLoad("a");
    expect(P.pages.value.a?.loading).toBe(false);
  });

  it("does not count the temporary preview reload placeholder as the destination's completion", () => {
    const id = "synthetic-preview-reload";
    const destination = "https://preview-fixture.invalid/reading";
    const previousCompletion = 7;
    const current = () => {
      const page = P.pages.peek()[id];
      if (!page) throw new Error("Missing synthetic preview metadata");
      return page;
    };
    const original = { mode: P.mode.peek(), pages: P.pages.peek(), sources: P.iframeSrc.peek() };
    try {
      // Supply metadata only: no registered tab, iframe element, reload or host operation.
      expect(S.tabs.peek().tabs.some(tab => tab.id === id)).toBe(false);
      P.mode.value = "iframe";
      P.pages.value = { ...original.pages, [id]: { loading: true, loadStart: Date.now(), loadCompletion: previousCompletion } };
      P.iframeSrc.value = { ...original.sources, [id]: "about:blank" };
      P.onFrameLoad(id);
      const placeholder = current();

      // The existing preview fallback restores the same requested destination independently of the load signal.
      P.iframeSrc.value = { ...original.sources, [id]: destination };
      const waiting = current();
      const eligibleBeforeDestination = !waiting.loading && !!waiting.loadCompletion;
      P.onFrameLoad(id);
      const completed = current();

      expect(completed.loading).toBe(false);
      expect(completed.loadCompletion).toBeGreaterThan(waiting.loadCompletion ?? 0);
      expect(wv.create).not.toHaveBeenCalled();
      expect(wv.reload).not.toHaveBeenCalled();
      expect(wv.navigate).not.toHaveBeenCalled();
      expect(wv.eval).not.toHaveBeenCalled();
      expect(wv.capture).not.toHaveBeenCalled();
      expect(eligibleBeforeDestination).toBe(false);
      expect(placeholder.loading).toBe(true);
      expect(placeholder.loadCompletion).toBe(previousCompletion);
      expect(waiting.loading).toBe(true);
      expect(completed.loadCompletion).toBe(previousCompletion + 1);
    } finally {
      P.mode.value = original.mode;
      P.iframeSrc.value = original.sources;
      P.pages.value = original.pages;
    }
  });

  it("does not create a frame when another view owns the page", async () => {
    P.mode.value = "iframe";
    store.set("browser.owners", { a: { instance: "other", at: Date.now(), wvId: "live" } });
    await open("a", "https://a.example/", { activate: false });
    await P.navigate("a", "https://a.example/two");
    expect(P.iframeSrc.value.a).toBeUndefined();
    expect(P.pages.value.a?.elsewhere).toBe(true);
  });
});

describe("role detection: the desktop window never falls back to an iframe", () => {
  it("role desktop means native pages from the first tab on", async () => {
    roleNow = "desktop";
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    expect(P.mode.value).toBe("native");
    expect(P.iframeSrc.value.a).toBeUndefined();
  });

  it("a refused create in the desktop is shown as an error with a way to retry, not as an iframe", async () => {
    roleNow = "desktop";
    wv.create.mockRejectedValue(new MiniApiError("capability_not_granted", "not granted"));
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.failed).toMatch(/allowed the Browser to show web pages/));
    expect(P.mode.value).toBe("native");
    expect(P.iframeSrc.value.a).toBeUndefined();
    wv.create.mockImplementation(async () => ({ id: `wv${++n}` }));
    await P.retryPage("a");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBeTruthy());
    expect(P.pages.value.a?.failed).toBeUndefined();
  });

  it("without a role, only unsupported_role switches to iframes (not capability_not_granted)", async () => {
    roleNow = null;
    wv.create.mockRejectedValue(new MiniApiError("capability_not_granted", "not granted"));
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.failed).toBeTruthy());
    expect(P.mode.value).toBe("unknown");
  });
});

describe("several Browser views never place the same page twice", () => {
  it("a tab held by another live view is not created here; taking it moves it", async () => {
    store.set("browser.owners", { a: { instance: "other", at: Date.now() } });
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.elsewhere).toBe(true));
    expect(wv.create).not.toHaveBeenCalled();
    await P.takePage("a");
    await vi.waitFor(() => expect(wv.create).toHaveBeenCalledTimes(1));
    expect(P.pages.value.a?.elsewhere).toBe(false);
    expect((store.get("browser.owners") as Owners).a?.instance).toBe("i1");
  });

  it("a stale holder (no heartbeat) does not block", async () => {
    store.set("browser.owners", { a: { instance: "other", at: Date.now() - 60_000 } });
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.create).toHaveBeenCalledTimes(1));
  });

  it("the heartbeat gives up a page another view took over, and keeps what it still holds", async () => {
    await open("a", "https://a.example/");
    await open("b", "https://b.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBeTruthy());
    await S.dispatch({ type: "activate", id: "b", now: Date.now() });
    await vi.waitFor(() => expect(P.pages.value.b?.wvId).toBeTruthy());
    const o = store.get("browser.owners") as Record<string, { instance: string; at: number }>;
    store.set("browser.owners", { ...o, a: { instance: "other", at: Date.now() } });
    await P.ownershipBeat();
    expect(wv.close).toHaveBeenCalledWith("wv1");
    expect(P.pages.value.a).toMatchObject({ elsewhere: true });
    expect((store.get("browser.owners") as Owners).b?.instance).toBe("i1");
  });
});

describe("pop-ups, downloads, prompts", () => {
  const L = async () => await import("./live");
  it("a pop-up that a page's script opened comes with its page, so the two can talk; and says what it did meanwhile", async () => {
    hush(await L());
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    wv.create.mockImplementationOnce(async () => ({ id: "pop1", loading: false, url: "https://signin.example/ask", title: "Sign in" }));
    emit({ type: "webview.event", id: "wv1", event: "newWindow", url: "https://signin.example/", popup: "pop1" });
    await vi.waitFor(() => expect(S.tabs.value.tabs.find((t) => t.parentId === "a")).toMatchObject({ url: "https://signin.example/ask", title: "Sign in" }));
    expect(wv.create).toHaveBeenLastCalledWith(expect.objectContaining({ popup: "pop1" }));
    // The page is taken once: opened again, the tab has one of its own.
    const id = S.tabs.value.activeId ?? "";
    await P.reopenTab(id);
    expect(wv.create.mock.calls.at(-1)?.[0]).not.toHaveProperty("popup");
  });
  it("a pop-up behind the page takes its page too, and one that was done at once leaves no tab", async () => {
    hush(await L());
    const { startSelfClose } = await import("./selfClose");
    const close = vi.fn(async (_id: string) => true), end = startSelfClose({ close });
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    await open("b", "https://b.example/");
    await vi.waitFor(() => expect(P.pages.value.b?.wvId).toBe("wv2"));
    wv.create.mockImplementationOnce(async () => { throw new MiniApiError("not_found", "That window has closed."); });
    emit({ type: "webview.event", id: "wv1", event: "newWindow", url: "https://signin.example/", popup: "pop1" });
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(wv.create).toHaveBeenLastCalledWith(expect.objectContaining({ popup: "pop1" }));
    expect(P.pages.value[close.mock.calls[0]?.[0] ?? ""]?.failed).toBeUndefined();
    end();
  });
  it("a link pressed with Ctrl or the middle button opens its tab behind the page", async () => {
    hush(await L());
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    emit({ type: "webview.event", id: "wv1", event: "newWindow", url: "https://linked.example/", behind: true });
    await vi.waitFor(() => expect(S.tabs.value.tabs.find((t) => t.parentId === "a")).toMatchObject({ url: "https://linked.example/" }));
    expect(S.tabs.value.activeId).toBe("a");
  });
  it("a Chromium page that closes itself takes its tab with it, with nothing about a failure", async () => {
    hush(await L());
    const { startSelfClose } = await import("./selfClose");
    const close = vi.fn(async (_id: string) => true), end = startSelfClose({ close, closeWithUndo: close });
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    emit({ type: "webview.event", id: "wv1", event: "closed", reason: "target_closed" });
    expect(close).toHaveBeenCalledWith("a");
    expect(P.pages.value.a?.failed).toBeUndefined();
    end();
  });
  it("a pop-up opens a tab next to its opener (parentId), with a quiet toast, and takes the front when the opener is on screen", async () => {
    const live = await L();
    hush(live);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    emit({ type: "webview.event", id: "wv1", event: "newWindow", url: "https://pop.example/x" });
    await vi.waitFor(() => expect(S.tabs.value.tabs.some((t) => t.url === "https://pop.example/x")).toBe(true));
    const pop = S.tabs.value.tabs.find((t) => t.url === "https://pop.example/x")!;
    expect(pop.parentId).toBe("a");
    expect(S.tabs.value.activeId).toBe(pop.id);
    expect(saidText(live)).toContain("pop.example opened in a new tab");
  });

  it("a pop-up from a page nobody is looking at opens in the background", async () => {
    const live = await L();
    hush(live);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    await open("b", "https://b.example/");
    await vi.waitFor(() => expect(P.pages.value.b?.wvId).toBe("wv2"));
    emit({ type: "webview.event", id: "wv1", event: "newWindow", url: "https://bg.example/" });
    await vi.waitFor(() => expect(S.tabs.value.tabs.some((t) => t.url === "https://bg.example/")).toBe(true));
    expect(S.tabs.value.activeId).toBe("b");
    expect(said(live).at(-1)!.text).toMatch(/in the background/);
  });

  it("Ask from where it asked on: the pop-up opens as before, and its note names what was just used on the opener", async () => {
    const live = await L();
    const W = await import("./askWhere");
    hush(live);
    S.settings.value = { ...S.settings.value, labsAskWhere: true };
    const anchor = vi.fn(async (..._a: unknown[]) => ({ kind: "element", box: { x: 4, y: 4, w: 90, h: 24 }, name: "Directions", vw: 800, vh: 600 }));
    const withAnchor = wv as typeof wv & { anchor?: typeof anchor };
    withAnchor.anchor = anchor;
    try {
      await open("a", "https://a.example/");
      await vi.waitFor(() => expect(handler).toBeTruthy());
      emit({ type: "webview.event", id: "wv1", event: "newWindow", url: "https://maps.example/route" });
      await vi.waitFor(() => expect(S.tabs.value.tabs.some((t) => t.url === "https://maps.example/route")).toBe(true));
      const pop = S.tabs.value.tabs.find((t) => t.url === "https://maps.example/route");
      if (!pop) throw new Error("missing pop-up tab");
      expect(S.tabs.value.activeId).toBe(pop.id);
      await vi.waitFor(() => expect(saidText(live)).toContain("Opened maps.example in a new tab, from “Directions” on a.example."));
      expect(anchor).toHaveBeenCalledWith("wv1", expect.objectContaining({ origin: "https://a.example", draw: false }));
      expect(said(live).at(-1)?.action?.label).toBe("Back");
      expect(W.popupFromOf(pop.id)).toMatchObject({ opener: "a.example", from: { kind: "control", name: "Directions" } });
    } finally {
      delete withAnchor.anchor;
      S.settings.value = { ...S.settings.value, labsAskWhere: false };
    }
  });

  it.each(["leave on", "turn off"] as const)("does not announce an already closed pop-up after its context arrives (%s)", async setting => {
    const live = await L();
    hush(live);
    S.settings.value = { ...S.settings.value, labsAskWhere: true };
    const found = { kind: "element", box: { x: 4, y: 4, w: 90, h: 24 }, name: "Fixture control", vw: 800, vh: 600 };
    let finish = (): void => {};
    const pending = new Promise<typeof found>(resolve => { finish = () => resolve(found); });
    const anchor = vi.fn(() => pending);
    const withAnchor = wv as typeof wv & { anchor?: typeof anchor };
    withAnchor.anchor = anchor;
    try {
      await open("a", "https://a.example/");
      await vi.waitFor(() => expect(handler).toBeTruthy());
      const url = "https://fixture-popup.example/closed";
      emit({ type: "webview.event", id: "wv1", event: "newWindow", url });
      const pop = S.tabs.value.tabs.find(t => t.url === url);
      if (!pop) throw new Error("Expected the new tab");
      expect(anchor).toHaveBeenCalledTimes(1);
      await S.dispatch({ type: "close", id: pop.id });
      if (setting === "turn off") S.settings.value = { ...S.settings.value, labsAskWhere: false };
      finish();
      await pending;
      await flush();
      expect(saidText(live).join(" ")).not.toContain("fixture-popup.example");
    } finally {
      finish();
      delete withAnchor.anchor;
      S.settings.value = { ...S.settings.value, labsAskWhere: false };
    }
  });

  it("Ask from where it asked on: a pop-up sent on to another site as it opens keeps where it came from", async () => {
    const live = await L();
    const W = await import("./askWhere");
    hush(live); W.popupFroms.value = [];
    S.settings.value = { ...S.settings.value, labsAskWhere: true };
    const anchor = vi.fn(async (..._a: unknown[]) => ({ kind: "element", box: { x: 4, y: 4, w: 90, h: 24 }, name: "Sign in", vw: 800, vh: 600 }));
    const withAnchor = wv as typeof wv & { anchor?: typeof anchor };
    withAnchor.anchor = anchor;
    try {
      await open("a", "https://a.example/");
      await vi.waitFor(() => expect(handler).toBeTruthy());
      emit({ type: "webview.event", id: "wv1", event: "newWindow", url: "https://a.example/auth/start" });
      await vi.waitFor(() => expect(S.tabs.value.tabs.some((t) => t.url === "https://a.example/auth/start")).toBe(true));
      const pop = S.tabs.value.tabs.find((t) => t.url === "https://a.example/auth/start");
      if (!pop) throw new Error("missing pop-up tab");
      await vi.waitFor(() => expect(W.popupFromOf(pop.id)).toBeTruthy());
      const popWv = await vi.waitFor(() => { const id = P.pages.value[pop.id]?.wvId; if (!id) throw new Error("no page yet"); return id; });
      emit({ type: "webview.event", id: popWv, event: "navigated", url: "https://accounts.example/signin" });
      expect(W.popupFromOf(pop.id)).toMatchObject({ opener: "a.example", origin: "https://accounts.example", via: "https://a.example" });
    } finally {
      delete withAnchor.anchor;
      S.settings.value = { ...S.settings.value, labsAskWhere: false };
    }
  });

  it("Ask from where it asked on: a download goes on as before, and its note names what was just used on the page", async () => {
    const live = await L();
    const W = await import("./askWhere");
    hush(live); live.downloads.value = []; W.downloadFroms.value = [];
    S.settings.value = { ...S.settings.value, labsAskWhere: true };
    const anchor = vi.fn(async (..._a: unknown[]) => ({ kind: "element", box: { x: 4, y: 4, w: 90, h: 24 }, name: "Download report", vw: 800, vh: 600 }));
    const withAnchor = wv as typeof wv & { anchor?: typeof anchor };
    withAnchor.anchor = anchor;
    try {
      await open("a", "https://a.example/");
      await vi.waitFor(() => expect(handler).toBeTruthy());
      emit({ type: "webview.event", id: "wv1", event: "loading", url: "https://a.example/" });
      emit({ type: "webview.event", id: "wv1", event: "download", state: "started", url: "https://a.example/r.pdf", filename: "r.pdf", path: "/dl/r.pdf" });
      // The row is there at once, exactly as before; only the note waits for the look.
      expect(live.downloads.value[0]).toMatchObject({ name: "r.pdf", state: "started" });
      await vi.waitFor(() => expect(saidText(live)).toContain("Downloading r.pdf, from “Download report” on a.example."));
      expect(anchor).toHaveBeenCalledWith("wv1", expect.objectContaining({ origin: "https://a.example", draw: false }));
      expect(saidText(live)).not.toContain("Downloading r.pdf");
      expect(W.downloadFroms.value).toEqual([expect.objectContaining({ name: "r.pdf", pageUrl: "https://a.example/", from: { kind: "control", name: "Download report" } })]);
    } finally {
      delete withAnchor.anchor;
      S.settings.value = { ...S.settings.value, labsAskWhere: false };
    }
  });

  it("downloads of a page fail when the host reports it closed, and when the tab closes it", async () => {
    const live = await L();
    const row = (wvId: string) => [{ id: "d1", wvId, state: "started" as const, name: "f.bin", url: "https://a.example/f.bin", startedAt: 1 }];
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    const firstDownload = () => { const d = live.downloads.value[0]; if (!d) throw new Error("no download row"); return d; };
    live.downloads.value = row("wv1");
    emit({ type: "webview.event", id: "wv1", event: "closed" });
    expect(firstDownload().state).toBe("failed");

    await open("b", "https://b.example/");
    await vi.waitFor(() => expect(P.pages.value.b?.wvId).toBeTruthy());
    const bWvId = P.pages.value.b?.wvId;
    if (!bWvId) throw new Error("page b has no webview");
    live.downloads.value = row(bWvId);
    await P.closePage("b");
    expect(firstDownload().state).toBe("failed");
  });

  it.each(["before", "after", "refused"])("handles Chromium cancellation with failure event %s the reply", async order => {
    const live = await L();
    live.downloads.value = [];
    hush(live);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    const event = { type: "webview.event", id: "wv1", event: "download", downloadId: order, filename: "demo.zip" };
    emit({ ...event, state: "started" });
    wv.cancelDownload.mockImplementationOnce(async () => {
      if (order !== "after") emit({ ...event, state: "failed" });
      return { ok: order !== "refused" };
    });
    const current = live.downloads.peek()[0];
    if (!current) throw new Error("missing active download");
    await live.cancelDownload(current.id, order === "after");
    if (order === "after") emit({ ...event, state: "failed" });
    expect(live.downloads.peek().map(row => row.state)).toEqual(order === "after" ? [] : [order === "before" ? "cancelled" : "failed"]);
    expect(saidText(live).includes("demo.zip didn't download")).toBe(order === "refused");
  });

  it("download events fill the downloads list; private downloads are not stored", async () => {
    const live = await L();
    live.downloads.value = [];
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    emit({ type: "webview.event", id: "wv1", event: "download", state: "started", url: "https://a.example/f.zip", filename: "f.zip", path: "/dl/f.zip" });
    expect(live.downloads.value[0]).toMatchObject({ name: "f.zip", state: "started" });
    emit({ type: "webview.event", id: "wv1", event: "download", state: "completed", url: "https://a.example/f.zip", path: "/dl/f.zip" });
    expect(live.downloads.value[0]).toMatchObject({ name: "f.zip", state: "completed", path: "/dl/f.zip" });
    expect(live.downloads.value).toHaveLength(1);
  });

  it("a download goes on in the list when its tab is closed, and says when the file is there", async () => {
    const live = await L();
    hush(live); live.downloads.value = [];
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    const event = { type: "webview.event", id: "wv1", event: "download", downloadId: "g1", url: "https://a.example/film.mp4", suggestedFilename: "film.mp4" };
    emit({ ...event, state: "started" });
    await S.dispatch({ type: "close", id: "a" });
    await vi.waitFor(() => expect(P.pages.value.a).toBeUndefined());
    expect(live.downloads.value).toMatchObject([{ state: "started" }]);
    emit({ ...event, state: "progress", receivedBytes: 5, totalBytes: 9 });
    expect(live.downloads.value).toMatchObject([{ state: "started", receivedBytes: 5 }]);
    emit({ ...event, state: "completed", path: "/dl/film.mp4" });
    expect(live.downloads.value).toMatchObject([{ state: "completed", path: "/dl/film.mp4", tabId: "a" }]);
    expect(live.downloads.value).toHaveLength(1);
    expect(saidText(live)).toContain("film.mp4 downloaded");
  });

  it("a small file that is there just as its tab goes is not said to have failed", async () => {
    const live = await L();
    hush(live); live.downloads.value = [];
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    const event = { type: "webview.event", id: "wv1", event: "download", downloadId: "g1", url: "https://a.example/note.txt", suggestedFilename: "note.txt" };
    emit({ ...event, state: "started" });
    // The tab is off the list, its page not let go yet.
    let said = false;
    const stop = S.tabs.subscribe((s) => { if (!said && !s.tabs.some((t) => t.id === "a")) { said = true; emit({ ...event, state: "completed", path: "/dl/note.txt" }); } });
    await S.dispatch({ type: "close", id: "a" });
    await vi.waitFor(() => expect(P.pages.value.a).toBeUndefined());
    stop();
    expect(live.downloads.value).toMatchObject([{ state: "completed", path: "/dl/note.txt" }]);
  });

  describe("an address that turns out to be a file", () => {
    const file = "https://a.example/film.zip";
    const started = { type: "webview.event", event: "download", state: "started", url: file };
    beforeEach(async () => { const live = await L(); hush(live); live.downloads.value = []; });

    it("gives the tab back the page it was on, and stops loading, though the built-in engine says nothing", async () => {
      await open("a", "https://a.example/");
      await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
      emit({ type: "webview.event", id: "wv1", event: "loaded" });
      await P.navigate("a", file);
      expect(P.pages.value.a).toMatchObject({ loading: true, unanswered: true });
      emit({ ...started, id: "wv1", path: "/dl/film.zip", filename: "film.zip" });
      expect(P.pages.value.a).toMatchObject({ wvId: "wv1", loading: false });
      expect(S.tabs.value.tabs).toMatchObject([{ id: "a", url: "https://a.example/" }]);
      // The next address counts from there again.
      await P.navigate("a", "https://a.example/next");
      expect(S.tabs.value.tabs).toMatchObject([{ id: "a", url: "https://a.example/next" }]);
      expect(P.pages.value.a?.loading).toBe(true);
    });

    it("gives the tab back the page it was on when WebKitGTK says that page finished", async () => {
      await open("a", "https://a.example/");
      await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
      emit({ type: "webview.event", id: "wv1", event: "loaded", url: "https://a.example/" });
      const loads = P.pages.value.a?.loadCompletion;
      await P.navigate("a", file);
      emit({ type: "webview.event", id: "wv1", event: "loaded", url: "https://a.example/", title: "A" });
      expect(P.pages.value.a).toMatchObject({ loading: false, loadCompletion: loads });
      expect(S.tabs.value.tabs).toMatchObject([{ id: "a", url: "https://a.example/" }]);
      emit({ ...started, id: "wv1", path: "/dl/film.zip", filename: "film.zip" });
      expect(S.tabs.value.tabs).toMatchObject([{ id: "a", url: "https://a.example/" }]);
    });

    it("shows the note of a page that had not opened again, not the engine's own words for it", async () => {
      await open("a", "https://gone.example/");
      await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
      emit({ type: "webview.event", id: "wv1", event: "loadError", url: "https://gone.example/", error: "Name or service not known" });
      const { failed } = P.pages.value.a ?? {};
      expect(failed).toBeTruthy();
      await P.navigate("a", file);
      expect(P.pages.value.a?.failed).toBeUndefined();
      emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://gone.example/", loading: false });
      emit({ ...started, id: "wv1", path: "/dl/film.zip", filename: "film.zip" });
      expect(P.pages.value.a).toMatchObject({ loading: false, failed });
      expect(S.tabs.value.tabs).toMatchObject([{ id: "a", url: "https://gone.example/" }]);
    });

    it("says so when the engine refuses to open an address, and keeps that address", async () => {
      await open("a", "http://a.example:9/");
      await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
      emit({ type: "webview.event", id: "wv1", event: "title", title: "" });
      emit({ type: "webview.event", id: "wv1", event: "navigated", url: "about:blank" });
      emit({ type: "webview.event", id: "wv1", event: "loading", url: "about:blank" });
      emit({ type: "webview.event", id: "wv1", event: "loaded", url: "about:blank", title: "" });
      expect(S.tabs.value.tabs).toMatchObject([{ id: "a", url: "http://a.example:9/" }]);
      expect(P.pages.value.a?.failed).toBeTruthy();
    });

    it("leaves a new tab where the tab was opened at the file, never one called about:blank", async () => {
      await open("a", file);
      await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
      emit({ type: "webview.event", id: "wv1", event: "navigated", url: "about:blank", title: "", loading: false });
      expect(S.tabs.value.tabs).toMatchObject([{ id: "a", url: "mini://newtab" }]);
      expect(P.pages.value.a).toMatchObject({ loading: false });
      emit({ ...started, id: "wv1", downloadId: "g1", suggestedFilename: "film.zip" });
      await flush();
      expect(S.tabs.value.tabs).toMatchObject([{ id: "a", url: "mini://newtab" }]);
    });

    it.each(["Chromium", "Built-in on a Mac", "Built-in on Linux"])("closes the empty tab a page opened for it and shows that page again (%s)", async (engine) => {
      const live = await L();
      await open("page", "https://a.example/");
      await vi.waitFor(() => expect(P.pages.value.page?.wvId).toBe("wv1"));
      emit({ type: "webview.event", id: "wv1", event: "loaded" });
      emit({ type: "webview.event", id: "wv1", event: "newWindow", url: file });
      const made = S.tabs.value.tabs.find((t) => t.id !== "page");
      if (!made) throw new Error("no tab for the file");
      await vi.waitFor(() => expect(P.pages.value[made.id]?.wvId).toBe("wv2"));
      expect(S.tabs.value.activeId).toBe(made.id);
      if (engine === "Chromium") {
        emit({ type: "webview.event", id: "wv2", event: "navigated", url: "about:blank", title: "", loading: false });
        emit({ ...started, id: "wv2", downloadId: "g2", suggestedFilename: "film.zip" });
      } else {
        if (engine === "Built-in on Linux") {
          emit({ type: "webview.event", id: "wv2", event: "navigated", url: "" });
          emit({ type: "webview.event", id: "wv2", event: "loaded", url: "", title: "" });
        }
        emit({ ...started, id: "wv2", path: "/dl/film.zip", filename: "film.zip" });
        expect(S.tabs.value.activeId).toBe("page");
        await flush();
        expect(wv.close).not.toHaveBeenCalledWith("wv2");
        emit({ ...started, id: "wv2", state: "completed", path: "/dl/film.zip" });
      }
      await vi.waitFor(() => expect(S.tabs.value.tabs.map((t) => t.id)).toEqual(["page"]));
      expect(S.tabs.value.activeId).toBe("page");
      expect(live.downloads.value).toMatchObject([{ name: "film.zip", state: engine === "Chromium" ? "started" : "completed" }]);
    });

    it("keeps a tab the person has gone on with", async () => {
      await open("page", "https://a.example/");
      await open("file", file, { parentId: "page" });
      await vi.waitFor(() => expect(P.pages.value.file?.wvId).toBeTruthy());
      const id = P.pages.value.file?.wvId;
      emit({ ...started, id, path: "/dl/film.zip", filename: "film.zip" });
      await S.dispatch({ type: "activate", id: "file", now: Date.now() });
      await P.navigate("file", "https://b.example/");
      emit({ ...started, id, state: "completed", path: "/dl/film.zip" });
      await flush();
      expect(S.tabs.value.tabs.map((t) => t.id)).toContain("file");
    });
  });

  it("a tab behind the others keeps its page while a file is coming from it", async () => {
    const live = await L();
    live.downloads.value = [];
    wv.eval.mockResolvedValue(false); wv.close.mockClear();
    try {
      await open("a", "https://a.example/");
      await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
      emit({ type: "webview.event", id: "wv1", event: "loaded" });
      const event = { type: "webview.event", id: "wv1", event: "download", url: "https://a.example/film.mp4", path: "/dl/film.mp4" };
      emit({ ...event, state: "started" });
      await open("b", "https://b.example/");
      await vi.waitFor(() => expect(P.pages.value.b?.wvId).toBeTruthy());
      onPressure?.({ level: "critical" });
      await new Promise((r) => setTimeout(r, 50));
      expect(wv.close).not.toHaveBeenCalledWith("wv1");
      expect(live.downloads.value).toMatchObject([{ state: "started" }]);
      emit({ ...event, state: "completed" });
      onPressure?.({ level: "critical" });
      await vi.waitFor(() => expect(wv.close).toHaveBeenCalledWith("wv1"));
      expect(live.downloads.value).toMatchObject([{ state: "completed" }]);
    } finally { wv.eval.mockResolvedValue({}); }
  });

  it("a permission request is queued for the tab; a remembered answer is given at once", async () => {
    const live = await L();
    live.prompts.value = []; live.sitePerms.value = {};
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    emit({ type: "webview.event", id: "wv1", event: "permission", requestId: "r1", permission: "geolocation", origin: "https://a.example" });
    expect(live.prompts.value).toEqual([expect.objectContaining({ kind: "permission", tabId: "a", requestId: "r1" })]);
    live.prompts.value = [];
    live.rememberAnswer("https://a.example", "geolocation", "deny");
    (wv as any).answerPermission = vi.fn(async () => ({}));
    emit({ type: "webview.event", id: "wv1", event: "permission", requestId: "r2", permission: "geolocation", origin: "https://a.example" });
    expect(live.prompts.value).toEqual([]);
    expect((wv as any).answerPermission).toHaveBeenCalledWith("wv1", "r2", false);
  });

  it("an answer kept for a site also answers the same question asked twice or in another tab, and nothing else", async () => {
    const live = await L();
    live.prompts.value = []; live.sitePerms.value = {};
    const answerPermission = vi.fn(async () => ({}));
    (wv as Record<string, unknown>).answerPermission = answerPermission;
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    await open("p", "https://a.example/", { private: true });
    await vi.waitFor(() => expect(P.pages.value.p?.wvId).toBe("wv2"));
    const ask = (id: string, requestId: string, more = {}) => emit({ type: "webview.event", id, event: "permission", requestId, permission: "geolocation", origin: "https://a.example", ...more });
    ask("wv1", "first"); ask("wv1", "again"); ask("wv1", "camera", { permission: "camera" }); ask("wv1", "other", { origin: "https://b.example" }); ask("wv2", "private");
    live.settlePrompt("first");
    live.rememberAnswer("https://a.example", "geolocation", "allow");
    expect(answerPermission.mock.calls).toEqual([["wv1", "again", true]]);
    expect(live.prompts.value.map((p) => p.requestId)).toEqual(["camera", "other", "private"]);
    live.prompts.value = [];
  });

  it("Labs, Ask from where it asked: a request a lasting answer settled is noted for the mark in the address, after the answer", async () => {
    const live = await L();
    const AW = await import("./askWhere");
    live.prompts.value = []; live.sitePerms.value = {}; AW.answeredAsBefore.value = {};
    S.settings.value = { ...S.settings.value, labsAskWhere: true };
    try {
      await open("a", "https://a.example/");
      await vi.waitFor(() => expect(handler).toBeTruthy());
      live.rememberAnswer("https://a.example", "camera", "allow");
      live.rememberAnswer("https://a.example", "microphone", "allow");
      const answerPermission = vi.fn(async () => ({}));
      (wv as Record<string, unknown>).answerPermission = answerPermission;
      emit({ type: "webview.event", id: "wv1", event: "permission", requestId: "r3", permission: "camera", includes: ["camera", "microphone"], origin: "https://a.example" });
      expect(answerPermission).toHaveBeenCalledWith("wv1", "r3", true);
      expect(AW.answeredAsBefore.value.a).toMatchObject({ origin: "https://a.example", permissions: ["camera", "microphone"], decision: "allow" });
      // A request that is asked (nothing remembered for it) is not noted.
      AW.answeredAsBefore.value = {};
      emit({ type: "webview.event", id: "wv1", event: "permission", requestId: "r4", permission: "geolocation", origin: "https://a.example" });
      expect(live.prompts.value).toEqual([expect.objectContaining({ requestId: "r4" })]);
      expect(AW.answeredAsBefore.value).toEqual({});
    } finally {
      S.settings.value = { ...S.settings.value, labsAskWhere: false };
      live.prompts.value = [];
    }
  });

  it("an authentication request is queued; navigating away drops the questions of that page", async () => {
    const live = await L();
    live.prompts.value = [];
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    emit({ type: "webview.event", id: "wv1", event: "authRequest", requestId: "u1", host: "a.example", realm: "Staging" });
    expect(live.prompts.value[0]).toMatchObject({ kind: "auth", realm: "Staging" });
    emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://a.example/elsewhere" });
    await vi.waitFor(() => expect(live.prompts.value).toEqual([]));
  });

  it("navigated carries back/forward availability and progress events are kept", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://a.example/", canGoBack: false, canGoForward: true });
    expect(P.pages.value.a).toMatchObject({ canBack: false, canForward: true });
    emit({ type: "webview.event", id: "wv1", event: "loading", loading: true });
    emit({ type: "webview.event", id: "wv1", event: "progress", progress: 0.4 });
    expect(P.pages.value.a.progress).toBe(0.4);
    emit({ type: "webview.event", id: "wv1", event: "loaded" });
    expect(P.pages.value.a.progress).toBeUndefined();
  });

  it("navigated without back/forward (an engine that does not know) leaves them unknown, so the buttons stay usable", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://a.example/next" });
    expect(P.pages.value.a?.canBack).toBeUndefined();
    expect(P.pages.value.a?.canForward).toBeUndefined();
    emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://a.example/last", canGoBack: true, canGoForward: false });
    expect(P.pages.value.a).toMatchObject({ canBack: true, canForward: false });
  });

  it("find uses the host's count and index when it sends them", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    wv.find.mockResolvedValueOnce({ found: true, count: 7, index: 3 } as any);
    expect(await P.findIn("a", "x")).toEqual({ found: true, count: 7, index: 3 });
    expect(wv.eval).not.toHaveBeenCalled();
  });
});

describe("live tab adoption", () => {
  it("adopts a live webview with no close or create", async () => {
    const { KV } = await import("./core/types");
    await open("a", "https://a.example/", { activate: false });
    store.set(KV.owners, { a: { instance: "other", at: Date.now(), wvId: "live-page", engine: "system", adapter: "native", loading: false } });
    wv.adopt.mockResolvedValueOnce({ adopted: true });
    wv.close.mockClear(); wv.create.mockClear();
    await P.takePage("a");
    expect(wv.adopt).toHaveBeenCalledWith("live-page");
    expect(wv.create).not.toHaveBeenCalled(); expect(wv.close).not.toHaveBeenCalled();
    expect(P.pages.value.a).toMatchObject({ wvId: "live-page", elsewhere: false, engine: "system" });
    expect(store.get(KV.owners)).toMatchObject({ a: { instance: "i1", wvId: "live-page" } });
  });
  it("tries adoption before falling back to creation on an older host", async () => {
    const { KV } = await import("./core/types");
    await open("a", "https://a.example/", { activate: false });
    store.set(KV.owners, { a: { instance: "other", at: Date.now(), wvId: "old-page", engine: "system" } });
    wv.adopt.mockRejectedValueOnce(new Error("unsupported"));
    wv.create.mockClear();
    await P.takePage("a");
    expect(wv.adopt.mock.invocationCallOrder.at(-1)).toBeLessThan(wv.create.mock.invocationCallOrder[0]);
    expect(P.pages.value.a.wvId).not.toBe("old-page");
  });
  it("detaches an adopted page at the old owner without closing it", async () => {
    const { KV } = await import("./core/types");
    await open("a", "https://a.example/"); await P.ensurePage(S.tabs.value.tabs[0]);
    const id = P.pages.value.a.wvId;
    store.set(KV.owners, { a: { instance: "other", at: Date.now(), wvId: id, engine: "system" } });
    wv.close.mockClear();
    await P.ownershipBeat();
    expect(wv.close).not.toHaveBeenCalled();
    expect(P.pages.value.a).toMatchObject({ elsewhere: true, wvId: undefined });
  });
});

describe("authoritative navigation", () => {
  it("replays completion delivered before create returns", async () => {
    wv.create.mockImplementationOnce(async () => {
      emit({ id: "early", event: "loaded" }); return { id: "early" };
    });
    await open("a", "https://a.example/"); await P.ensurePage(S.tabs.value.tabs[0]);
    expect(P.pages.value.a).toMatchObject({ wvId: "early", loading: false });
  });
  it("clears loading when Back cannot navigate and on Stop", async () => {
    await open("a", "https://a.example/"); await P.ensurePage(S.tabs.value.tabs[0]);
    wv.back.mockResolvedValueOnce({ navigated: false, canGoBack: false });
    await P.control("a", "back");
    expect(P.pages.value.a).toMatchObject({ loading: false, canBack: false });
    emit({ id: P.pages.value.a?.wvId, event: "loading", loading: true });
    const stopping = P.control("a", "stop");
    expect(P.pages.value.a?.loading).toBe(false); await stopping;
  });
  it("clears loading on BFCache and ignores stale load completions", async () => {
    await open("a", "https://a.example/"); await P.ensurePage(S.tabs.value.tabs[0]);
    const id = P.pages.value.a.wvId;
    emit({ id, event: "loading", loading: true, loadVersion: 5 });
    emit({ id, event: "loaded", loadVersion: 4 });
    expect(P.pages.value.a?.loading).toBe(true);
    emit({ id, event: "navigated", loading: false, loadVersion: 5, canGoForward: true });
    expect(P.pages.value.a).toMatchObject({ loading: false, canForward: true });
  });
  it("says that an address did not open when the engine told of the load first, and only for the last address asked for", async () => {
    await open("a", "https://a.example/"); await P.ensurePage(S.tabs.value.tabs[0]);
    const id = P.pages.value.a.wvId, words = "Could not open https://gone.example/: net::ERR_CONNECTION_REFUSED";
    wv.navigate.mockImplementationOnce(async () => { emit({ id, event: "loading", url: "https://gone.example/" }); throw new Error(words); });
    await expect(P.navigate("a", "https://gone.example/")).rejects.toThrow(words);
    expect(P.pages.value.a).toMatchObject({ wvId: id, loading: false, failed: words });
    // The next address clears it, and a failure of the one before it that comes late says nothing.
    let fail: (e: Error) => void = () => {};
    wv.navigate.mockImplementationOnce(() => { emit({ id, event: "loading", url: "https://gone.example/" }); return new Promise((_, no) => { fail = no; }); });
    const first = P.navigate("a", "https://gone.example/").catch((e: Error) => e.message);
    await vi.waitFor(() => expect(wv.navigate).toHaveBeenCalledTimes(2));
    await P.navigate("a", "https://b.example/");
    emit({ id, event: "loading", url: "https://b.example/" });
    fail(new Error(words));
    expect(await first).toBe(words);
    expect(P.pages.value.a).toMatchObject({ loading: true, failed: undefined });
  });
  it("reloads a page that crashed by making it again, and has nowhere to go back to until then", async () => {
    await open("a", "https://a.example/"); await P.ensurePage(S.tabs.value.tabs[0]);
    emit({ id: P.pages.value.a?.wvId, event: "navigated", url: "https://a.example/", canGoBack: true, canGoForward: true });
    emit({ id: P.pages.value.a?.wvId, event: "closed", reason: "crashed" });
    expect(P.pages.value.a).toMatchObject({ failed: "crashed", canBack: false, canForward: false });
    await expect(P.control("a", "back")).rejects.toThrow("This page isn’t open, so there is nothing to go back to.");
    const made = wv.create.mock.calls.length;
    await P.control("a", "reload");
    expect(wv.create).toHaveBeenCalledTimes(made + 1);
    expect(P.pages.value.a).toMatchObject({ failed: undefined, wvId: expect.any(String) });
  });
  it.each(["reload", "retry"] as const)("asks for an address that did not open again on %s, and says so when it is stopped", async (how) => {
    await open("a", "https://a.example/"); await P.ensurePage(S.tabs.value.tabs[0]);
    const id = P.pages.value.a.wvId;
    emit({ id, event: "loadError", error: "net::ERR_CONNECTION_REFUSED" });
    if (how === "reload") await P.control("a", "reload"); else await P.retryPage("a");
    expect(wv.navigate).toHaveBeenLastCalledWith(id, "https://a.example/");
    expect(P.pages.value.a).toMatchObject({ loading: true, failed: undefined, unanswered: true });
    await P.control("a", "stop");
    expect(P.pages.value.a).toMatchObject({ loading: false, stopped: true, failed: "You stopped it before the site answered." });
  });
  it("surfaces a crashed page with its engine for recovery", async () => {
    await open("a", "https://a.example/"); await P.ensurePage(S.tabs.value.tabs[0]);
    emit({ id: P.pages.value.a?.wvId, event: "closed", reason: "Renderer crashed" });
    expect(P.pages.value.a).toMatchObject({ failed: "Renderer crashed", loading: false });
    expect(P.pages.value.a?.wvId).toBeUndefined();
    await P.retryPage("a"); expect(P.pages.value.a?.wvId).toBeTruthy();
  });
});

describe("more tabs than the engine keeps pages for", () => {
  const full = () => new MiniApiError("conflict", "This app already has 3 pages open. Close some and try again.");
  const settings = S.settings.value;
  const typedIn = new Set<string>();
  beforeEach(async () => {
    typedIn.clear();
    S.settings.value = { ...settings, maxLiveTabs: 0 };
    const live = new Set<string>();
    wv.create.mockImplementation(async () => { if (live.size >= 3) throw full(); const id = `wv${++n}`; live.add(id); return { id }; });
    wv.close.mockImplementation(async (...a: unknown[]) => { live.delete(String(a[0])); return {}; });
    wv.eval.mockImplementation(async (id) => typedIn.has(id));
    for (const id of ["a", "b", "c"]) {
      await open(id, `https://${id}.example/`, { now: 1 });
      await vi.waitFor(() => expect(P.pages.value[id]?.wvId).toBeTruthy());
      emit({ type: "webview.event", id: P.pages.value[id]?.wvId, event: "loaded" });
      await S.dispatch({ type: "activate", id, now: { a: 10, b: 20, c: 30 }[id] ?? 0 });
    }
  });
  afterEach(() => { S.settings.value = settings; wv.close.mockImplementation(async () => ({})); wv.eval.mockImplementation(async () => ({})); });
  const opened = async () => { await open("d", "https://d.example/"); await vi.waitFor(() => expect(P.pages.value.d?.wvId || P.pages.value.d?.failed).toBeTruthy()); };
  const asleep = () => S.tabs.value.tabs.filter((t) => t.sleeping).map((t) => t.id);

  it("puts the page used longest ago to sleep and opens the new one, though no limit is set", async () => {
    await opened();
    expect(P.pages.value.d).toMatchObject({ failed: undefined, wvId: "wv4" });
    expect(asleep()).toEqual(["a"]);
  });

  it("leaves a page with something typed in it, and says so when none may go", async () => {
    typedIn.add("wv1");
    await opened();
    expect(asleep()).toEqual(["b"]);
    for (const id of ["wv3", "wv4"]) typedIn.add(id);
    await open("e", "https://e.example/");
    await vi.waitFor(() => expect(P.pages.value.e?.failed).toMatch(/pages open/));
    expect(asleep()).toEqual(["b"]);
  });
});

describe("a tab used while its page is still being made", () => {
  /** Opens `a` at a.example and holds the engine's answer; the returned call lets it answer. */
  const making = async (event?: Record<string, unknown>) => {
    let answer: (v: { id: string }) => void = () => {};
    wv.create.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    wv.close.mockClear();
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.create).toHaveBeenCalledOnce());
    return () => { if (event) emit({ type: "webview.event", id: "late", ...event }); answer({ id: "late" }); };
  };

  it("opens the address that was typed meanwhile, not the one it began with", async () => {
    const made = await making({ event: "navigated", url: "https://a.example/start", loading: false });
    const sent = P.navigate("a", "https://b.example/");
    await flush();
    made();
    await sent;
    await vi.waitFor(() => expect(wv.navigate).toHaveBeenCalledWith("late", "https://b.example/"));
    expect(S.tabs.value.tabs[0]).toMatchObject({ url: "https://b.example/" });
    expect(P.pages.value.a).toMatchObject({ wvId: "late", loading: true });
  });

  it("stays on the start page when the person went there meanwhile", async () => {
    const made = await making();
    await P.navigate("a", "mini://newtab");
    made();
    await vi.waitFor(() => expect(wv.close).toHaveBeenCalledWith("late"));
    expect(S.tabs.value.tabs[0]).toMatchObject({ url: "mini://newtab" });
    expect(P.pages.value.a?.wvId).toBeUndefined();
  });

  it("shows its page when it was put to sleep and opened again meanwhile", async () => {
    const made = await making();
    await open("b", "https://b.example/");
    await P.sleepTab("a");
    await S.dispatch({ type: "activate", id: "a", now: Date.now() });
    await flush();
    made();
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBeTruthy());
    expect(P.pages.value.a?.wvId).not.toBe("late");
    expect(wv.close).toHaveBeenCalledWith("late");
  });

  it("asks the engine for the newest address when none was asked for yet", async () => {
    await open("a", "https://a.example/");
    expect(wv.create).not.toHaveBeenCalled();
    await P.navigate("a", "https://b.example/");
    expect(wv.create).toHaveBeenCalledOnce();
    expect(wv.create).toHaveBeenCalledWith(expect.objectContaining({ url: "https://b.example/" }));
  });
});

describe("closing a tab takes its page off the screen at once", () => {
  it("hides the shown page before the close finishes, even while the owners map is still being read", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    await flush();
    wv.hide.mockClear();
    const closing = P.closePage("a");
    expect(wv.hide).toHaveBeenCalledWith("wv1"); // synchronously, before anything is awaited
    await closing;
    expect(wv.close).toHaveBeenCalledWith("wv1");
    expect(P.pages.value.a).toBeUndefined();
  });

  it("closes a page whose recorded holder in another view has gone stale instead of leaving it on screen", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    store.set("browser.owners", { a: { instance: "gone", wvId: "wv1", at: Date.now() - 60_000 } });
    await P.closePage("a");
    expect(wv.close).toHaveBeenCalledWith("wv1");
  });
});

describe("a lost load event does not leave the spinner spinning", () => {
  it.each(["navigate", "back", "forward"] as const)("ends when %s only moves within the page, which the built-in engine tells by the address alone", async (op) => {
    await open("a", "https://a.example/#one");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    emit({ type: "webview.event", id: "wv1", event: "loaded", url: "https://a.example/#one" });
    wv.list.mockResolvedValue({ webviews: [{ id: "wv1", loading: op === "navigate" }] } as never);
    if (op === "navigate") await P.navigate("a", "https://a.example/#two");
    else { wv[op].mockResolvedValueOnce({ navigated: true }); await P.control("a", op); }
    emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://a.example/#two" });
    await vi.waitFor(() => expect(P.pages.value.a?.loading).toBe(false));
    expect(S.tabs.value.tabs[0]?.url).toBe("https://a.example/#two");
  });

  it("goes on when a new page is on its way, whose address the built-in engine tells just before it says loading", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    emit({ type: "webview.event", id: "wv1", event: "loaded" });
    await P.navigate("a", "https://b.example/");
    emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://b.example/" });
    emit({ type: "webview.event", id: "wv1", event: "loading", url: "https://b.example/" });
    // The new page moves its own address on while the rest of it still comes.
    emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://b.example/start" });
    await new Promise((r) => setTimeout(r, P.MOVED_WITHIN_MS + 50));
    expect(P.pages.value.a?.loading).toBe(true);
  });

  it("goes on for as long as the site takes, also when the web view names the new address at once", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    emit({ type: "webview.event", id: "wv1", event: "loaded" });
    await P.navigate("a", "https://slow.example/");
    emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://slow.example/", loading: true });
    await new Promise((r) => setTimeout(r, P.MOVED_WITHIN_MS + 50));
    expect(P.pages.value.a?.loading).toBe(true);
    // Another part of the page that is open: nothing loads, and the web view says that.
    emit({ type: "webview.event", id: "wv1", event: "loaded" });
    await P.navigate("a", "https://slow.example/#two");
    emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://slow.example/#two", loading: false });
    expect(P.pages.value.a?.loading).toBe(false);
  });

  it("shows the address a site leads to, also when that page was open already", async () => {
    await open("a", "https://mail.example/inbox");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    emit({ type: "webview.event", id: "wv1", event: "loaded" });
    await P.navigate("a", "https://mail.example/");
    // The engine is at the same address as before, so it tells of no new one.
    emit({ type: "webview.event", id: "wv1", event: "loading", url: "https://mail.example/inbox" });
    emit({ type: "webview.event", id: "wv1", event: "loaded", url: "https://mail.example/inbox" });
    expect(S.tabs.value.tabs[0]?.url).toBe("https://mail.example/inbox");
  });

  it("starts when a link is followed to a site that has not answered yet, and ends where the page stays when nothing came of it", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    emit({ type: "webview.event", id: "wv1", event: "loaded" });
    emit({ type: "webview.event", id: "wv1", event: "starting", url: "https://slow.example/" });
    expect(P.pages.value.a?.loading).toBe(true);
    expect(S.tabs.value.tabs[0]?.url).toBe("https://a.example/");
    const visits = S.history.value.length;
    emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://a.example/", loading: false });
    expect(P.pages.value.a?.loading).toBe(false);
    expect(S.history.value.length).toBe(visits);
  });

  it("finishes a page that has said loading for a while once the host reports it idle", async () => {
    wv.list.mockResolvedValue({ webviews: [{ id: "wv1", loading: true }] } as never);
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    await flush(); await flush();
    expect(P.pages.value.a?.loading).toBe(true);
    const start = P.pages.value.a.loadStart ?? Date.now();
    await P.reconcileLoading(start + 1000); // too early: not asked
    expect(P.pages.value.a?.loading).toBe(true);
    await P.reconcileLoading(start + P.LOADING_STALE_MS + 10); // the host still says loading
    expect(P.pages.value.a?.loading).toBe(true);
    wv.list.mockResolvedValue({ webviews: [{ id: "wv1", loading: false }] } as never);
    await P.reconcileLoading(start + P.LOADING_STALE_MS + 10);
    expect(P.pages.value.a?.loading).toBe(false);
  });
});

describe("a page that closes itself", () => {
  it("takes its tab with it, with Undo; and quietly where another page opened it", async () => {
    const { startSelfClose } = await import("./selfClose");
    const close = vi.fn(async (_id: string) => true), closeWithUndo = vi.fn(async (_id: string) => true);
    const end = startSelfClose({ close, closeWithUndo });
    await open("a", "https://a.example/");
    await open("b", "https://signin.example/", { parentId: "a" });
    await vi.waitFor(() => expect(P.pages.value.b?.wvId).toBeTruthy());
    emit({ type: "webview.event", id: P.pages.value.b?.wvId, event: "closesItself" });
    expect(close).toHaveBeenCalledExactlyOnceWith("b");
    emit({ type: "webview.event", id: P.pages.value.a?.wvId, event: "closesItself" });
    expect(closeWithUndo).toHaveBeenCalledExactlyOnceWith("a");
    expect(P.pages.value.a?.failed).toBeUndefined();
    end();
  });
});

describe("a page caught in its own script", () => {
  const opened = async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    emit({ type: "webview.event", id: "wv1", event: "loaded" });
    vi.useFakeTimers({ shouldAdvanceTime: true });
  };
  const waited = () => vi.advanceTimersByTimeAsync(P.HUNG_AFTER_MS + P.HUNG_ANSWER_MS + 50);
  afterEach(() => { vi.useRealTimers(); wv.eval.mockImplementation(async () => ({})); });

  it.each(["navigate", "reload"] as const)("gives the tab a new page when %s brings nothing and the page does not answer", async (op) => {
    await opened();
    wv.eval.mockImplementation(() => new Promise(() => {}));
    if (op === "navigate") await P.navigate("a", "https://b.example/"); else await P.control("a", "reload");
    await waited();
    expect(wv.close).toHaveBeenCalledWith("wv1");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv2"));
    expect(wv.create).toHaveBeenLastCalledWith(expect.objectContaining({ url: op === "navigate" ? "https://b.example/" : "https://a.example/" }));
  });

  it("leaves a page alone that answers while the next site is slow, also when it answers with a refusal", async () => {
    await opened();
    await P.navigate("a", "https://slow.example/");
    await waited();
    wv.eval.mockImplementation(async () => { throw new Error("A message of the page is open."); });
    await P.navigate("a", "https://slow.example/2");
    await waited();
    expect(P.pages.value.a).toMatchObject({ wvId: "wv1", loading: true });
  });

  it("leaves a page alone whose next page has begun, and one that was stopped", async () => {
    await opened();
    wv.eval.mockImplementation(() => new Promise(() => {}));
    await P.navigate("a", "https://b.example/");
    emit({ type: "webview.event", id: "wv1", event: "navigated", url: "https://b.example/" });
    emit({ type: "webview.event", id: "wv1", event: "loading", url: "https://b.example/" });
    await waited();
    await P.navigate("a", "https://c.example/");
    await P.control("a", "stop");
    await waited();
    expect(P.pages.value.a?.wvId).toBe("wv1");
  });
});

describe("the Browser's own pop-ups over its native page", () => {
  it("puts a still of the page in place and hides the view before telling the shell, then shows it again", async () => {
    const Sh = await import("./shell");
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    await flush();
    wv.capture.mockResolvedValue({ png: "AAAA" } as never);
    wv.hide.mockClear(); wv.show.mockClear();
    const release = Sh.occlude("menu");
    await Sh.occlusionReady();
    expect(P.pageStill.value).toEqual({ tabId: "a", src: "data:image/png;base64,AAAA" });
    expect(wv.hide).toHaveBeenCalledWith("wv1");
    release();
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    await vi.waitFor(() => expect(P.pageStill.value).toBeNull());
  });
});

describe("project profiles (Prompt 33)", () => {
  const acme = { key: "prj-acme", projectId: "prj_acme", name: "Acme", createdAt: 1 };
  beforeEach(() => { PS.profiles.value = [acme]; PS.heldTabs.value = {}; PS.projectsSupported.value = true; });

  it("a project tab's page opens in that project's store; a personal tab's does not name one", async () => {
    await open("a", "https://site.example/", { profile: "project-prj-acme" });
    await vi.waitFor(() => expect(wv.create).toHaveBeenCalled());
    expect(wv.create).toHaveBeenLastCalledWith(expect.objectContaining({ url: "https://site.example/", project: "prj-acme", private: false, agent: false }));
    await open("b", "https://site.example/");
    await vi.waitFor(() => expect(wv.create).toHaveBeenCalledTimes(2));
    expect(wv.create.mock.calls[1][0]).not.toHaveProperty("project");
  });

  it("a pop-up from a project page opens in the same project", async () => {
    await open("a", "https://site.example/", { profile: "project-prj-acme" });
    await vi.waitFor(() => expect(handler).toBeTruthy());
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    emit({ type: "webview.event", id: "wv1", event: "newWindow", url: "https://site.example/popup" });
    await vi.waitFor(() => expect(S.tabs.value.tabs.length).toBe(2));
    expect(S.tabs.value.tabs[1]).toMatchObject({ url: "https://site.example/popup", profile: "project-prj-acme", parentId: "a" });
  });

  it("reopened with its profile gone, a tab waits and never opens in another store", async () => {
    PS.profiles.value = [];
    await open("a", "https://site.example/", { profile: "project-prj-acme" });
    await vi.waitFor(() => expect(PS.heldTabs.value.a).toMatch(/not on this computer/));
    await flush(); await flush();
    expect(wv.create).not.toHaveBeenCalled();
    // the profile comes back: the tab opens in it
    PS.profiles.value = [acme];
    await P.ensurePage(S.tabs.value.tabs[0]);
    await vi.waitFor(() => expect(wv.create).toHaveBeenCalledWith(expect.objectContaining({ project: "prj-acme" })));
    expect(PS.heldTabs.value.a).toBeUndefined();
  });

  it("an engine that cannot keep a project apart is believed: the tab waits, nothing falls back to personal", async () => {
    wv.create.mockImplementation(async () => { throw new MiniApiError("unsupported_role", "Project profiles need macOS 14 or later: this Mac keeps every page in one store.", 400, { reason: "store_unavailable" }); });
    await open("a", "https://site.example/", { profile: "project-prj-acme" });
    await vi.waitFor(() => expect(PS.heldTabs.value.a).toMatch(/macOS 14/));
    expect(PS.projectsSupported.value).toBe(false);
    expect(P.mode.value).not.toBe("iframe");
    expect(wv.create).toHaveBeenCalledTimes(1);
  });

  it("in the preview frame a project tab does not open (a frame would share sign-ins)", async () => {
    roleNow = null;
    wv.create.mockImplementation(async () => { throw new MiniApiError("unsupported_role", "no desktop"); });
    await open("p", "https://plain.example/");
    await vi.waitFor(() => expect(P.mode.value).toBe("iframe"));
    await open("a", "https://site.example/", { profile: "project-prj-acme" });
    await vi.waitFor(() => expect(P.pages.value.a?.failed).toMatch(/project profile open pages only/));
    expect(P.iframeSrc.value.a).toBeUndefined();
  });
});

describe("host events do not replace pages when nothing shows (perf plan #3)", () => {
  it("samePageInfo compares fields shallowly, a missing field counting as undefined", () => {
    expect(P.samePageInfo({ wvId: "w", loading: false }, { wvId: "w", loading: false, failed: undefined })).toBe(true);
    expect(P.samePageInfo({ wvId: "w", loading: false }, { wvId: "w", loading: true })).toBe(false);
    expect(P.samePageInfo({ wvId: "w", loading: false }, { wvId: "w", loading: false, failed: "offline" })).toBe(false);
  });

  it("a repeated event leaves the pages record as it was", async () => {
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    const nav = { type: "webview.event", id: "wv1", event: "navigated", loading: false, url: "https://a.example/", canGoBack: true, canGoForward: false };
    emit(nav);
    await flush();
    const before = P.pages.value;
    expect(before.a?.canBack).toBe(true); // the first one did write
    emit(nav);
    await flush();
    expect(P.pages.value).toBe(before);
  });

  it("progress below one step is not written, and the shell's selectors ignore progress", async () => {
    const Sel = await import("./pageSelectors");
    await open("a", "https://a.example/");
    await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1"));
    emit({ type: "webview.event", id: "wv1", event: "loading" });
    emit({ type: "webview.event", id: "wv1", event: "progress", progress: 0.3 });
    await vi.waitFor(() => expect(P.pages.value.a?.progress).toBe(0.3));
    await new Promise((r) => setTimeout(r, 40)); // let the gate's frame pass
    const before = P.pages.value;
    emit({ type: "webview.event", id: "wv1", event: "progress", progress: 0.31 });
    expect(P.pages.value).toBe(before);
    const page = Sel.activeShellPage.value, load = Sel.activeLoad.value;
    expect(page?.wvId).toBe("wv1"); // the selector looks at this tab, so its identity below means something
    emit({ type: "webview.event", id: "wv1", event: "progress", progress: 0.6 });
    expect(P.pages.value.a?.progress).toBe(0.6);
    expect(Sel.activeShellPage.value).toBe(page);
    expect(Sel.activeLoad.value).not.toBe(load);
    expect(Sel.activeLoad.value.progress).toBe(0.6);
  });
});

describe("capturePageRect", () => {
  // happy-dom draws nothing: stand in for the decoded capture and the canvas, and record what was drawn.
  const drawn: number[][] = [];
  let canvas: { width: number; height: number } | undefined;
  const fakes = (imgW: number, imgH: number) => {
    drawn.length = 0; canvas = undefined;
    vi.stubGlobal("Image", class { src = ""; naturalWidth = imgW; naturalHeight = imgH; async decode() {} });
    const real = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      if (tag !== "canvas") return real(tag);
      canvas = { width: 0, height: 0 };
      return Object.assign(canvas, {
        getContext: () => ({ drawImage: (_i: unknown, ...a: number[]) => drawn.push(a) }),
        toDataURL: () => "data:image/png;base64,Q1JPUA==",
      });
    }) as typeof document.createElement);
  };
  const shown = async () => { await open("a", "https://a.example/"); await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1")); };
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("crops the area out of the capture at the capture's own scale", async () => {
    await shown();
    fakes(1600, 1200); // a 2x capture of the 800 x 600 page area at (10, 40)
    wv.capture.mockResolvedValue({ png: "RlVMTA==" });
    expect(await P.capturePageRect("a", { x: 110, y: 140, w: 200, h: 50 })).toEqual({ mediaType: "image/png", data: "Q1JPUA==" });
    expect(wv.capture).toHaveBeenCalledWith("wv1");
    expect(drawn).toEqual([[200, 200, 400, 100, 0, 0, 400, 100]]);
    expect(canvas).toMatchObject({ width: 400, height: 100 });
  });

  it("with maxSide, draws the crop scaled down so its longest side fits", async () => {
    await shown();
    fakes(1600, 1200);
    wv.capture.mockResolvedValue({ dataUrl: "data:image/png;base64,RlVMTA==" });
    expect(await P.capturePageRect("a", { x: 10, y: 40, w: 800, h: 600 }, 1024)).toEqual({ mediaType: "image/png", data: "Q1JPUA==" });
    expect(drawn).toEqual([[0, 0, 1600, 1200, 0, 0, 1024, 768]]);
    expect(canvas).toMatchObject({ width: 1024, height: 768 });
    // a crop already within the limit is not scaled up
    expect(await P.capturePageRect("a", { x: 10, y: 40, w: 100, h: 50 }, 1024)).not.toBeNull();
    expect(canvas).toMatchObject({ width: 200, height: 100 });
  });

  it("answers null for a tab with no page, a failed capture and an area off the page", async () => {
    fakes(1600, 1200);
    expect(await P.capturePageRect("nope", { x: 10, y: 40, w: 10, h: 10 })).toBeNull();
    expect(wv.capture).not.toHaveBeenCalled();
    await shown();
    wv.capture.mockRejectedValue(new Error("no"));
    expect(await P.capturePageRect("a", { x: 10, y: 40, w: 10, h: 10 })).toBeNull();
    wv.capture.mockResolvedValue({ png: "RlVMTA==" });
    expect(await P.capturePageRect("a", { x: 5000, y: 5000, w: 10, h: 10 })).toBeNull();
    expect(drawn).toEqual([]);
  });
});

describe("page corner radius", () => {
  const frame = { x: 100, y: 50, w: 900, h: 700, radius: 16 };
  it("is the frame's radius where the page reaches both bottom corners", () => {
    expect(P.pageRadius({ x: 100, y: 90, w: 900, h: 660 }, frame)).toBe(16);
  });
  it("is 0 when the page stops short of a side or of the bottom", () => {
    expect(P.pageRadius({ x: 130, y: 90, w: 870, h: 660 }, frame)).toBe(0);
    expect(P.pageRadius({ x: 100, y: 90, w: 800, h: 660 }, frame)).toBe(0);
    expect(P.pageRadius({ x: 100, y: 90, w: 900, h: 600 }, frame)).toBe(0);
  });
  it("never exceeds half the page, and stays absent when an older shell sent none", () => {
    expect(P.pageRadius({ x: 100, y: 740, w: 900, h: 10 }, frame)).toBe(5);
    expect(P.pageRadius({ x: 100, y: 90, w: 900, h: 660 }, { x: 100, y: 50, w: 900, h: 700 })).toBeUndefined();
  });
});

describe("multi-tab ownership lifecycle regressions", () => {
  it("opens and navigates a second tab, switches back, restores on close, and returns to New tab on final close", async () => {
    await open("t1", "https://one.example/");
    await vi.waitFor(() => expect(P.pages.value.t1?.wvId).toBe("wv1"));
    expect(P.pages.value.t1?.elsewhere).toBeFalsy();

    // Open a blank second tab and navigate it: must claim ownership cleanly without false `elsewhere`.
    await open("t2", "mini://newtab");
    await P.navigate("t2", "https://two.example/");
    await vi.waitFor(() => expect(P.pages.value.t2?.wvId).toBe("wv2"));
    expect(P.pages.value.t2?.elsewhere).toBeFalsy();

    // Switch back to t1 and then to t2: both retain their pages.
    await S.dispatch({ type: "activate", id: "t1", now: Date.now() });
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));
    await S.dispatch({ type: "activate", id: "t2", now: Date.now() });
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv2"));

    // Close t2: previous page t1 is restored and shown.
    await S.dispatch({ type: "close", id: "t2" });
    await vi.waitFor(() => expect(wv.close).toHaveBeenCalledWith("wv2"));
    expect(S.tabs.value.activeId).toBe("t1");
    await vi.waitFor(() => expect(wv.show).toHaveBeenCalledWith("wv1"));

    // Close final tab t1: tab list becomes empty (Main renders New tab) with no leaked webview.
    await S.dispatch({ type: "close", id: "t1" });
    await vi.waitFor(() => expect(wv.close).toHaveBeenCalledWith("wv1"));
    expect(S.tabs.value.tabs).toHaveLength(0);
    expect(S.tabs.value.activeId).toBeNull();
    expect(P.pages.value.t1).toBeUndefined();
  });

  it("shows a tab again at once when the window that had it closes", async () => {
    await open("t1", "https://mine.example/");
    await vi.waitFor(() => expect(handler).toBeTruthy());
    store.set("browser.owners", { ...(store.get("browser.owners") as Owners), t2: { instance: "pop_win_1.v1", at: Date.now(), wvId: "wv_there" } });
    await open("t2", "https://held.example/");
    await vi.waitFor(() => expect(P.pages.value.t2?.elsewhere).toBe(true));
    emit({ type: "webview.event", id: "wv_there", event: "closed" });
    await flush();
    expect(P.pages.value.t2?.elsewhere, "a page put to sleep there is still that window's").toBe(true);
    emit({ type: "webview.event", id: "wv_there", event: "closed", reason: "view_closed" });
    await vi.waitFor(() => expect(P.pages.value.t2?.wvId).toBeTruthy());
    expect(P.pages.value.t2?.elsewhere).toBeFalsy();
  });

  it("hears that the other window closed, also when it has opened no page of its own yet", async () => {
    store.set("browser.owners", { t2: { instance: "pop_win_1.v1", at: Date.now(), wvId: "wv_there" } });
    await open("t2", "https://held.example/");
    await vi.waitFor(() => expect(P.pages.value.t2?.elsewhere).toBe(true));
    emit({ type: "webview.event", id: "wv_there", event: "closed", reason: "view_closed" });
    await vi.waitFor(() => expect(P.pages.value.t2?.wvId).toBeTruthy());
  });

  it("recovers via takePage ('Show it here') after another view held the tab", async () => {
    store.set("browser.owners", { t2: { instance: "other-view", at: Date.now(), wvId: "wv_other" } });
    await open("t2", "https://held.example/");
    await vi.waitFor(() => expect(P.pages.value.t2?.elsewhere).toBe(true));
    expect(P.pages.value.t2?.wvId).toBeUndefined();

    // Explicit "Show it here" takes ownership and places the page in this view.
    wv.adopt.mockResolvedValueOnce({ adopted: false });
    await P.takePage("t2");
    await vi.waitFor(() => expect(P.pages.value.t2?.wvId).toBeTruthy());
    expect(P.pages.value.t2?.elsewhere).toBeFalsy();
  });
});

