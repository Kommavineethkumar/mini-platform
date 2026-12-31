// Frame lifecycle wired to the store: switching apps parks frames instead of destroying them, opening the same
// view again re-uses the running frame, closing discards it, and the keep-alive LRU tells apps before it drops them.
// The store touches `window`/`document`/`localStorage` when it loads, so give it a tiny fake DOM first.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { must } from "../testSupport";

const onWindow: [string, () => void][] = [];
beforeAll(async () => {
  const mem = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
  vi.stubGlobal("location", { search: "", origin: "http://127.0.0.1:7410" });
  vi.stubGlobal("window", { innerWidth: 1400, innerHeight: 900, matchMedia: undefined, addEventListener(type: string, fn: () => void) { onWindow.push([type, fn]); }, location: { search: "" } });
  vi.stubGlobal("document", { documentElement: { classList: { toggle() {} }, style: {}, dataset: {}, setAttribute() {}, removeAttribute() {}, getAttribute: () => null }, addEventListener() {}, visibilityState: "visible" });
  // The first load of the shell's modules is slow on a busy computer. It happens here, once, so that it does not count
  // against the first test's five seconds.
  await import("./store");
  await import("./frames");
  await import("../frame/bridge");
}, 60_000);
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", text: async () => "{}" })); });
afterEach(() => { vi.useRealTimers(); });

const app = (id: string, views: { id: string; keepAlive?: boolean; slots?: string[] }[] = [{ id: "main" }]) => ({
  id, version: "1.0.0", enabled: true, required: false, source: "local", sha256: "", installedAt: 0, dir: "", scope: { kind: "user" },
  manifest: { schema: "mini.app/v1", id, name: id, version: "1.0.0", publisher: { id: "mini", name: "Mini" }, entry: { ui: "ui/index.html" }, actions: [], capabilities: [],
    views: views.map((v) => ({ title: v.id, slots: v.slots ?? ["pane", "dock"], default: "pane", ...v })) },
}) as never;

async function setup(names: string[], extra: never[] = []) {
  const s = await import("./store");
  const f = await import("./frames");
  const bridge = await import("../frame/bridge");
  f.startFrameLifecycle();
  s.apps.value = [...names.map((n) => app(n)), ...extra];
  s.layout.value = { mode: 1, items: [] };
  f.parked.value = [];
  f.keepAliveLimit.value = 6;
  const posted = new Map<string, unknown[]>();
  /** A running frame for an item (as AppFrame registers it), ready, recording what the shell posts it. */
  const frame = (itemId: string, appId: string) => {
    const msgs: unknown[] = [];
    posted.set(itemId, msgs);
    const reg = bridge.registerFrame({ itemId, appId, win: { postMessage: (m: unknown) => void msgs.push(m) } as unknown as Window, hostOrigin: "http://127.0.0.1:7410", handler() {} });
    bridge.markReady(reg.ctx);
    return reg;
  };
  return { s, f, frame, posted };
}

describe("frame lifecycle", () => {
  it("keeps a layout changed just before Mini quits, without its usual moment's wait", async () => {
    const { s, f } = await setup(["a.one"]);
    s.flushSave(); // whatever the tests before left waiting
    const puts: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: { method?: string; body?: string }) => { if (init?.method === "PUT") puts.push(`${url} ${init.body}`); return { ok: true, status: 200, statusText: "OK", text: async () => "{}" }; });
    s.contexts.value = { active: { account: null, org: null, workspace: "local:ws_q", project: null }, local: [{ id: "local:ws_q", name: "Mine" }], accounts: [] } as never;
    s.openView({ appId: "a.one" });
    void f.quitPrep();
    await vi.advanceTimersByTimeAsync(300); // what the desktop waits before it closes the windows
    expect(puts.filter((p) => p.includes("/api/v1/layout") && p.includes("a.one"))).toHaveLength(1);
    s.contexts.value = null as never;
  });

  it("tells every app to save the moment the page is reloaded or its tab is closed", async () => {
    const { s, frame, posted } = await setup(["a.one", "a.two"]);
    const one = must(s.openView({ appId: "a.one" }));
    const two = must(s.openView({ appId: "a.two" }));
    const regs = [frame(one, "a.one"), frame(two, "a.two")]; // one hidden, one shown
    for (const m of posted.values()) m.length = 0;
    for (const [type, fn] of onWindow) if (type === "beforeunload") fn();
    for (const id of [one, two]) expect(posted.get(id)).toContainEqual(expect.objectContaining({ type: "lifecycle", state: "discarding" }));
    for (const r of regs) r.unregister();
  });

  it("replacing a view parks its frame and opening it again re-uses the same item (no new iframe)", async () => {
    const { s, f } = await setup(["a.one", "a.two"]);
    const one = must(s.openView({ appId: "a.one" }));
    const two = must(s.openView({ appId: "a.two" })); // replaces the only column
    expect(s.layout.value.items.map((i) => i.id)).toEqual([two]);
    expect(f.parked.value.map((p) => p.item.id)).toEqual([one]);
    expect([...f.mountedFrames.value.keys()].sort()).toEqual([one, two].sort());
    const again = s.openView({ appId: "a.one" });
    expect(again).toBe(one);
    expect(f.parked.value.map((p) => p.item.id)).toEqual([two]);
  });

  it("layout changes (fewer columns, full page) park instead of destroying", async () => {
    const { s, f } = await setup(["a.one", "a.two"]);
    const one = must(s.openView({ appId: "a.one" }));
    const two = must(s.openView({ appId: "a.two", placement: "beside" }));
    s.focusView(one);
    s.setMode(1);
    expect(f.parked.value.map((p) => p.item.id)).toEqual([two]);
    expect(s.openView({ appId: "a.two", placement: "beside" })).toBe(two);
    s.moveItem(two, { slot: "dock" });
    expect(f.parked.value).toEqual([]);
    expect(f.mountedFrames.value.get(two)?.item.slot).toBe("dock");
    void one;
  });

  it("one pane and back to more brings the same views back, as wide as they were", async () => {
    const { s, f } = await setup(["a.one", "a.two", "a.three"]);
    s.openView({ appId: "a.one" });
    const two = must(s.openView({ appId: "a.two", placement: "beside" }));
    s.openView({ appId: "a.three", placement: "beside" });
    s.setLayout({ ...s.layout.value, items: s.layout.value.items.map((i, n) => ({ ...i, size: [500, 300, 400][n] })) });
    const before = s.layout.value;
    s.focusView(two);
    s.setMode(1);
    expect(s.layout.value.items.map((i) => i.id)).toEqual([two]);
    s.setMode(3);
    expect(s.layout.value).toEqual(before);
    expect(f.parked.value).toEqual([]);
    // Step by step, down and up.
    s.setMode(2); s.setMode(1); s.setMode(2);
    expect(s.layout.value.items).toHaveLength(2);
    s.setMode(3);
    expect(s.layout.value.items.map((i) => [i.id, i.size])).toEqual(before.items.map((i) => [i.id, i.size]));
  });

  it("a pane made the full page gives the others back with more panes again", async () => {
    const { s } = await setup(["a.two"], [app("a.one", [{ id: "main", slots: ["pane", "full-page"] }])]);
    const one = must(s.openView({ appId: "a.one" }));
    const two = must(s.openView({ appId: "a.two", placement: "beside" }));
    s.openView({ appId: "a.one", slot: "full-page" });
    expect(s.layout.value.items.map((i) => i.id)).toEqual([one]);
    s.setMode(2);
    expect(s.layout.value.items.map((i) => i.id)).toEqual([one, two]);
  });

  it("a view closed meanwhile stays away, and after another was opened the new pane is empty", async () => {
    const { s, f } = await setup(["a.one", "a.two", "a.three"]);
    const one = must(s.openView({ appId: "a.one" }));
    s.openView({ appId: "a.two", placement: "beside" });
    s.focusView(one);
    s.setMode(1);
    f.closeParked("a.two");
    s.setMode(2);
    expect(s.layout.value.items.map((i) => i.id)).toEqual([one]);
    s.openView({ appId: "a.two" });
    s.setMode(1);
    s.openView({ appId: "a.three" });
    s.setMode(2);
    expect(s.layout.value.items.map((i) => i.appId)).toEqual(["a.three"]);
  });

  it("closing a view discards its frame at once", async () => {
    const { s, f } = await setup(["a.one", "a.two"]);
    const one = must(s.openView({ appId: "a.one" }));
    s.openView({ appId: "a.two", placement: "beside" });
    s.closeView(one);
    expect(f.parked.value).toEqual([]);
    expect(f.mountedFrames.value.has(one)).toBe(false);
  });

  it("closing a view that has a shared room open hides it, tells it to save and then drops it", async () => {
    const { s, f, frame, posted } = await setup(["a.one", "a.two"]);
    const { recordCollabStatus, resetCollab } = await import("./collabScope");
    const one = must(s.openView({ appId: "a.one" }));
    frame(one, "a.one");
    s.openView({ appId: "a.two", placement: "beside" });
    recordCollabStatus(one, { room: "main", status: "live", readOnly: false, peers: [] });
    s.closeView(one);
    expect(s.layout.value.items.map((i) => i.id)).not.toContain(one);
    expect(f.discarding.value.has(one)).toBe(true);
    expect(posted.get(one)).toContainEqual({ mini: 1, type: "lifecycle", state: "discarding" });
    // Opened again meanwhile, it is a new page: the closed one is not handed out.
    expect(s.openView({ appId: "a.one", placement: "beside" })).not.toBe(one);
    vi.advanceTimersByTime(300);
    expect(f.mountedFrames.value.has(one)).toBe(false);
    expect(f.discarding.value.has(one)).toBe(false);
    resetCollab();
  });

  it("re-using a parked frame with new params hands them over as view.params", async () => {
    const { s, frame, posted } = await setup(["a.one", "a.two"]);
    const one = must(s.openView({ appId: "a.one" }));
    frame(one, "a.one");
    s.openView({ appId: "a.two" });
    s.openView({ appId: "a.one", params: { note: "n1" } });
    expect(posted.get(one)).toContainEqual(expect.objectContaining({ type: "command", name: "view.params", args: expect.objectContaining({ note: "n1" }) }));
  });

  it("keeps at most keepAlive hidden frames: the least recently used is told and then dropped", async () => {
    const names = ["b.1", "b.2", "b.3", "b.4"];
    const { s, f, frame, posted } = await setup(names);
    f.keepAliveLimit.value = 2;
    const ids: string[] = [];
    for (const n of names) {
      vi.advanceTimersByTime(10);
      const id = must(s.openView({ appId: n }));
      ids.push(id);
      frame(id, n);
    }
    // b.4 is shown; b.1..b.3 are parked, limit 2 → b.1 (oldest) is discarding.
    expect(f.discarding.value.has(must(ids[0]))).toBe(true);
    expect(posted.get(must(ids[0]))).toContainEqual({ mini: 1, type: "lifecycle", state: "discarding" });
    expect(f.parked.value.map((p) => p.item.id)).toContain(ids[0]);
    // A discarding frame is not handed out again.
    expect(s.openView({ appId: "b.1" })).not.toBe(ids[0]);
    vi.advanceTimersByTime(300);
    expect(f.mountedFrames.value.has(must(ids[0]))).toBe(false);
  });

  describe("a view whose latest changes are not saved", () => {
    const open = async () => {
      const t = await setup(["u.1", "u.2", "u.3"]);
      t.s.toasts.value = [];
      const id = must(t.s.openView({ appId: "u.1" }));
      t.frame(id, "u.1");
      return { ...t, id };
    };
    it("is not let go to save memory, and is again once they are saved", async () => {
      const { s, f, id } = await open();
      f.keepAliveLimit.value = 0;
      f.markUnsaved(id, true);
      s.openView({ appId: "u.2" });
      vi.advanceTimersByTime(1000);
      expect(f.parked.value.map((p) => p.item.id)).toEqual([id]);
      f.markUnsaved(id, false);
      vi.advanceTimersByTime(1000);
      expect(f.parked.value).toEqual([]);
    });
    it("stays when the last save, on the way out, is the one that fails", async () => {
      const { s, f, id } = await open();
      f.keepAliveLimit.value = 0;
      s.openView({ appId: "u.2" });
      expect(f.discarding.value.has(id)).toBe(true);
      f.markUnsaved(id, true);
      vi.advanceTimersByTime(1000);
      expect(f.parked.value.map((p) => p.item.id)).toEqual([id]);
      expect(s.openView({ appId: "u.1" })).toBe(id);
      f.markUnsaved(id, false);
    });
    it("closed once it hides and says why; it goes by itself once saved", async () => {
      const { s, f, id } = await open();
      f.markUnsaved(id, true);
      s.closeView(id);
      expect(f.parked.value.map((p) => p.item.id)).toEqual([id]);
      expect(s.toasts.value.at(-1)).toMatchObject({ text: "u.1 is still open, because your latest changes in it aren't saved.", action: "Open" });
      s.toasts.value.at(-1)?.onAction?.();
      expect(s.layout.value.items.map((i) => i.id)).toEqual([id]);
      f.markUnsaved(id, false);
      f.markUnsaved(id, true);
      s.closeView(id);
      f.markUnsaved(id, false);
      vi.advanceTimersByTime(1000);
      expect(f.parked.value).toEqual([]);
    });
    it("closed again out of sight, or with Close anyway, it closes", async () => {
      const { s, f, id } = await open();
      f.markUnsaved(id, true);
      s.closeView(id);
      s.openView({ appId: "u.1" });
      s.closeView(id); // back on screen in between: said again
      expect(f.parked.value.map((p) => p.item.id)).toEqual([id]);
      f.closeParked("u.1");
      expect(f.parked.value).toEqual([]);
      f.markUnsaved(id, false);
      const next = must(s.openView({ appId: "u.3" }));
      f.markUnsaved(next, true);
      s.closeView(next);
      s.toasts.value.at(-1)?.second?.run();
      expect(f.parked.value).toEqual([]);
      f.markUnsaved(next, false);
    });
  });

  it("never discards a keepAlive view", async () => {
    const { s, f } = await setup(["c.1", "c.2", "c.3"], [app("c.term", [{ id: "main", keepAlive: true }])]);
    f.keepAliveLimit.value = 0;
    const term = must(s.openView({ appId: "c.term" }));
    vi.advanceTimersByTime(5);
    s.openView({ appId: "c.1" });
    vi.advanceTimersByTime(5);
    s.openView({ appId: "c.2" });
    vi.advanceTimersByTime(400);
    expect(f.parked.value.map((p) => p.item.id)).toEqual([term]);
    expect(s.openView({ appId: "c.term" })).toBe(term);
  });

  it("stopping an app drops its parked frames too", async () => {
    const { s, f } = await setup(["d.1", "d.2"]);
    s.openView({ appId: "d.1" });
    s.openView({ appId: "d.2" });
    expect(f.parked.value).toHaveLength(1);
    s.closeApp("d.1");
    expect(f.parked.value).toHaveLength(0);
  });

  it("stopping an app gives its pages the time to save before the host refuses them", async () => {
    const { s, f, frame, posted } = await setup(["d.1", "d.2"]);
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => { calls.push(url); return { ok: true, status: 200, statusText: "OK", text: async () => "{}" }; });
    const one = must(s.openView({ appId: "d.1" })), reg = frame(one, "d.1");
    must(posted.get(one)).length = 0;
    const stops = () => calls.filter((u) => u.includes("/apps/d.1/stop")).length;
    s.closeApp("d.1"); s.closeApp("d.1");
    expect(posted.get(one)).toEqual([expect.objectContaining({ type: "lifecycle", state: "discarding" })]);
    expect([stops(), f.mountedFrames.value.has(one)]).toEqual([0, true]);
    await vi.advanceTimersByTimeAsync(300);
    expect([stops(), f.mountedFrames.value.has(one)]).toEqual([1, false]);
    reg.unregister();
  });
});

describe("native pages when a view or an app is closed", () => {
  const withDesktop = () => {
    const sent: Record<string, unknown>[] = [];
    const w = window as unknown as { __MINI__?: unknown; ipc?: unknown };
    w.__MINI__ = { desktop: true };
    w.ipc = { postMessage: (m: string) => void sent.push(JSON.parse(m)) };
    return { sent, done: () => { delete w.__MINI__; delete w.ipc; } };
  };

  it("tells the desktop which view closed by its own id (v_…), so the pages that view owns close with it", async () => {
    const { s } = await setup(["d.1"]);
    const d = withDesktop();
    const id = must(s.openView({ appId: "d.1" }));
    s.closeView(id);
    expect(d.sent.filter((m) => m.type === "view.closed")).toEqual([{ type: "view.closed", viewInstance: id }]);
    expect(id).toMatch(/^v_/); // the desktop must accept this shape: it once only took `main` and `win_N`
    d.done();
  });

  it("a hidden frame dropped to stay within the keep-alive limit has its native pages closed too", async () => {
    const names = ["k.1", "k.2", "k.3", "k.4"];
    const { s, f, frame } = await setup(names);
    const d = withDesktop();
    f.keepAliveLimit.value = 2;
    const ids: string[] = [];
    for (const n of names) {
      vi.advanceTimersByTime(10);
      const id = must(s.openView({ appId: n }));
      ids.push(id);
      frame(id, n);
    }
    expect(d.sent.filter((m) => m.type === "view.closed" && m.viewInstance === ids[0])).toEqual([]);
    vi.advanceTimersByTime(300);
    expect(f.mountedFrames.value.has(must(ids[0]))).toBe(false);
    expect(d.sent.filter((m) => m.type === "view.closed" && m.viewInstance === ids[0])).toEqual([{ type: "view.closed", viewInstance: ids[0] }]);
    d.done();
  });

  it("'Close and stop the app' also has the desktop close every native page the app still has, once it can make no more", async () => {
    const { s } = await setup(["d.1"]);
    const d = withDesktop();
    s.openView({ appId: "d.1" });
    s.closeApp("d.1");
    expect(d.sent.some((m) => m.type === "app.stopped")).toBe(false); // not before the host has stopped the app (its tokens revoked)
    await vi.advanceTimersByTimeAsync(0);
    expect(d.sent.filter((m) => m.type === "app.stopped")).toEqual([{ type: "app.stopped", appId: "d.1" }]);
    d.done();
  });
});
