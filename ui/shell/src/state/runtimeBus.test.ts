import { describe, expect, it } from "vitest";
import { setPressTabHandler, KIN_MOVED_MAX, SAMPLE_MS, MOVE_MIN, createBrowserBus, createDesktopBus, parseAbsorb, parseKinMoved, parseShowTab, peersFromWindows, PEER_TTL_MS, SETTLE_MS, type ChannelLike, type KinMovedWord, type ShowTab, type Timers } from "./runtimeBus";

const fakeTimers = () => {
  const once: (() => void)[] = [];
  const t: Timers & { fire(): void } = {
    set: (f) => { once.push(f); return once.length - 1; },
    clear: (id) => { once[id as number] = () => {}; },
    every: () => 0, stop: () => {},
    fire: () => once.forEach((f) => f()),
  };
  return t;
};
const view = { appId: "dev.mini.agent", viewId: "main" };

describe("absorb messages", () => {
  it("need a sender, a nonce and one to four valid views", () => {
    expect(parseAbsorb({ from: "win_2", edge: "left", nonce: "n1", views: [view] })).toEqual({ from: "win_2", edge: "left", nonce: "n1", views: [view] });
    expect(parseAbsorb({ from: "win_2", edge: "sideways", nonce: "n1", views: [view] })?.edge).toBe("auto");
    expect(parseAbsorb({ from: "a b", nonce: "n1", views: [view] })).toBeNull();
    expect(parseAbsorb({ from: "win_2", nonce: "", views: [view] })).toBeNull();
    expect(parseAbsorb({ from: "win_2", nonce: "n1", views: [] })).toBeNull();
    expect(parseAbsorb(null)).toBeNull();
  });
});

describe("peers from the desktop's windows push", () => {
  const list = [{ id: "win_2", appId: "a", viewId: "main", runtimeId: "rt_abcdefghij", title: "Agent" }, { id: "win_2", appId: "b", viewId: "main" }, { id: "win_3", appId: "c", viewId: "main" }];
  it("groups rows by window and leaves this window out", () => {
    const p = peersFromWindows(list, {}, "main");
    expect(p.map((x) => x.windowId)).toEqual(["win_2", "win_3"]);
    expect(p[0]).toMatchObject({ title: "Agent", runtimeId: "rt_abcdefghij", views: [{ appId: "a", viewId: "main" }, { appId: "b", viewId: "main" }] });
    expect(p[1]!.title).toBe("c");
  });
  it("a runtime window sees the main window, hidden or not", () => {
    const p = peersFromWindows(list, { mainVisible: false, primary: "win_3" }, "win_2");
    expect(p.map((x) => x.windowId)).toEqual(["main", "win_3"]);
    expect(p[0]).toMatchObject({ main: true, hidden: true, focusedAt: 0 });
    expect(p[1]!.focusedAt).toBe(1);
  });
});

describe("desktop bus", () => {
  const make = (self = "main") => {
    const posted: Record<string, any>[] = [];
    const timers = fakeTimers();
    return { posted, timers, bus: createDesktopBus({ self, post: (m) => posted.push(m), timers }) };
  };
  it("sends views and resolves with what the target took", async () => {
    const { bus, posted } = make();
    const p = bus.send({ to: "win_2", edge: "right", views: [view, view] });
    expect(posted[0]).toMatchObject({ type: "runtime.send", to: "win_2", edge: "right", views: [view, view], closeSource: false });
    expect(bus.receiveSent({ nonce: "other", accepted: [0] })).toBe(false);
    expect(bus.receiveSent({ nonce: posted[0]!.nonce, accepted: [1, 1, 9, -1, "x"] })).toBe(true);
    expect(await p).toEqual({ accepted: [1] });
    expect(bus.receiveSent({ nonce: posted[0]!.nonce, accepted: [0] })).toBe(false);
  });
  it("says so in plain words when nobody answers", async () => {
    const { bus, timers } = make();
    const p = bus.send({ to: "win_2", edge: "auto", views: [view] });
    timers.fire();
    const r = await p;
    expect(r.accepted).toEqual([]);
    expect(r.reason).toMatch(/did not answer/);
  });
  it("hands arriving views to the one handler and reports what it took", () => {
    const { bus, posted } = make("win_2");
    const got: unknown[] = [];
    bus.onAbsorb((m) => { got.push(m); return [0, 3]; });
    expect(bus.receiveAbsorb({ from: "main", edge: "left", nonce: "n7", views: [view] })).toBe(true);
    expect(got).toEqual([{ from: "main", edge: "left", nonce: "n7", views: [view] }]);
    expect(posted).toEqual([{ type: "runtime.absorbed", nonce: "n7", accepted: [0] }]);
    expect(bus.receiveAbsorb({ from: "main", nonce: "n8", views: "x" })).toBe(false);
  });
  it("a handler that throws takes nothing", () => {
    const { bus, posted } = make("win_2");
    bus.onAbsorb(() => { throw new Error("boom"); });
    bus.receiveAbsorb({ from: "main", nonce: "n9", views: [view] });
    expect(posted[0]).toMatchObject({ accepted: [] });
  });
  it("only runtime windows report their views, and only when they change", () => {
    const main = make("main");
    main.bus.publish({ title: "Main", views: [view] });
    expect(main.posted).toEqual([]);
    const win = make("win_2");
    win.bus.publish({ title: "Agent", views: [view] });
    win.bus.publish({ title: "Agent again", views: [view] });
    expect(win.posted).toEqual([{ type: "runtime.views", views: [view] }]);
  });
  it("focus, pull and send-all go through", () => {
    const { bus, posted } = make();
    bus.focus("win_2");
    bus.pull("win_2", "left");
    bus.pull("win_3");
    expect(posted).toEqual([{ type: "runtime.focus", windowId: "win_2" }, { type: "runtime.pull", windowId: "win_2", edge: "left" }, { type: "runtime.pull", windowId: "win_3", edge: "auto" }]);
    const asked: unknown[] = [];
    bus.onSendAll((m) => asked.push(m));
    expect(bus.receiveSendAll({ to: "main", edge: "right" })).toBe(true);
    expect(bus.receiveSendAll({ to: "a b" })).toBe(false);
    expect(asked).toEqual([{ to: "main", edge: "right" }]);
  });
  it("asks the window that holds a tab for it by the row's id, and takes the same ask", () => {
    const { bus, posted } = make();
    bus.pressTab?.("main", "t1");
    bus.pressTab?.("main", "a\nb");
    expect(posted).toEqual([{ type: "runtime.showTab", windowId: "main", id: "t1" }]);
    const pressed: string[] = [];
    setPressTabHandler((id) => pressed.push(id));
    expect([{ id: "t2" }, { id: "" }, { id: "x".repeat(201) }, "t2", null].map((m) => bus.receiveShowTab(m))).toEqual([true, false, false, false, false]);
    expect(pressed).toEqual(["t2"]);
    setPressTabHandler(() => {});
  });
  it("builds its peers from the windows push", () => {
    const { bus } = make();
    bus.windows([{ id: "win_2", appId: "a", viewId: "main" }], {});
    expect(bus.peers.value.map((p) => p.windowId)).toEqual(["win_2"]);
  });
});

describe("browser bus", () => {
  const hub = () => {
    const all: ChannelLike[] = [];
    return () => {
      const ch: ChannelLike = {
        onmessage: null,
        postMessage(data) { const copy = JSON.stringify(data); for (const o of all) if (o !== ch) o.onmessage?.({ data: JSON.parse(copy) }); },
        close() { all.splice(all.indexOf(ch), 1); },
      };
      all.push(ch);
      return ch;
    };
  };
  const pair = () => {
    const channel = hub();
    const clock = { t: 1000 };
    const mk = (self: string, x: number) => {
      const w = { rect: { x, y: 0, w: 100, h: 100 }, magnets: [] as any[], raised: 0 };
      const bus = createBrowserBus({ self, channel: channel(), timers: fakeTimers(), now: () => clock.t, rect: () => w.rect, raise: () => { w.raised++; }, magnet: (m) => w.magnets.push(m) });
      return { w, bus };
    };
    const a = mk("browser:a", 0), b = mk("browser:b", 200);
    return { a, b, clock };
  };

  it("windows find each other and say what they show", () => {
    const { a, b } = pair();
    expect(a.bus.peers.value.map((p) => p.windowId)).toEqual(["browser:b"]);
    expect(b.bus.peers.value.map((p) => p.windowId)).toEqual(["browser:a"]);
    b.bus.publish({ title: "Agent", views: [view] });
    expect(a.bus.peers.value[0]).toMatchObject({ title: "Agent", views: [view] });
  });
  it("moves views and reports what was taken", async () => {
    const { a, b } = pair();
    b.bus.onAbsorb((m) => (m.from === "browser:a" && m.edge === "right" ? [0] : []));
    expect(await a.bus.send({ to: "browser:b", edge: "right", views: [view] })).toEqual({ accepted: [0] });
    expect(b.w.raised).toBe(1);
    const gone = await a.bus.send({ to: "browser:zz", edge: "right", views: [view] });
    expect(gone.accepted).toEqual([]);
    expect(gone.reason).toMatch(/not open/);
  });
  it("pull asks the other window to send everything here", () => {
    const { a, b } = pair();
    const asked: unknown[] = [];
    b.bus.onSendAll((m) => asked.push(m));
    a.bus.pull("browser:b", "left");
    expect(asked).toEqual([{ to: "browser:a", edge: "left" }]);
    a.bus.focus("browser:b");
    expect(b.w.raised).toBe(1);
  });
  it("offers a merge when a window is moved next to another, and arms it once the window rests", () => {
    const { a, b, clock } = pair();
    b.bus.sample(); a.bus.sample(); // where the windows start is not a move
    expect(a.w.magnets).toEqual([]);
    a.w.rect = { x: 90, y: 0, w: 100, h: 100 };
    clock.t += 120; a.bus.sample();
    expect(a.w.magnets.at(-1)).toMatchObject({ role: "source", peer: "browser:b", side: "right", gap: 10 });
    expect(a.w.magnets.at(-1).armed).toBeUndefined();
    expect(b.w.magnets.at(-1)).toMatchObject({ role: "target", peer: "browser:a", side: "left", gap: 10 });
    clock.t += SETTLE_MS; a.bus.sample();
    expect(a.w.magnets.at(-1)).toMatchObject({ role: "source", armed: true });
    a.w.rect = { x: 0, y: 0, w: 100, h: 100 };
    clock.t += 120; a.bus.sample();
    expect(a.w.magnets.at(-1)).toBeNull();
    expect(b.w.magnets.at(-1)).toBeNull();
  });
  // Two browser windows with a focus that the test moves between them (⌘` on macOS).
  const desk = (ax: number, bx: number) => {
    const channel = hub();
    const clock = { t: 1000 };
    const focus = { on: "browser:a" };
    const mk = (self: string, x: number) => {
      const w = { rect: { x, y: 0, w: 100, h: 100 }, magnets: [] as any[] };
      const bus = createBrowserBus({ self, channel: channel(), timers: fakeTimers(), now: () => clock.t, rect: () => w.rect, focused: () => focus.on === self, magnet: (m) => w.magnets.push(m) });
      return { w, bus };
    };
    const a = mk("browser:a", ax), b = mk("browser:b", bx);
    const tick = (n = 1) => { for (let i = 0; i < n; i++) { clock.t += SAMPLE_MS; a.bus.sample(); b.bus.sample(); } };
    const to = (id: "a" | "b") => { focus.on = `browser:${id}`; tick(3); };
    const offers = (w: { magnets: any[] }) => w.magnets.filter((m) => m !== null);
    return { a, b, clock, tick, to, offers };
  };

  it("two windows that start next to each other offer nothing, however often focus changes", () => {
    const { a, b, tick, to } = desk(0, 105);
    tick(5);
    for (const id of ["b", "a", "b", "a", "b"] as const) to(id);
    tick(SETTLE_MS / SAMPLE_MS + 5);
    expect(a.w.magnets).toEqual([]);
    expect(b.w.magnets).toEqual([]);
  });
  it("the offer made by moving a window survives focus changes without swapping roles", () => {
    const { a, b, tick, to, offers } = desk(0, 200);
    tick(2);
    a.w.rect = { x: 90, y: 0, w: 100, h: 100 };
    tick(1);
    expect(a.w.magnets).toEqual([expect.objectContaining({ role: "source", peer: "browser:b", side: "right", gap: 10 })]);
    expect(b.w.magnets).toEqual([expect.objectContaining({ role: "target", peer: "browser:a", side: "left", gap: 10 })]);
    for (const id of ["b", "a", "b", "a"] as const) {
      to(id);
      tick(SETTLE_MS / SAMPLE_MS + 2);
      expect(offers(a.w).every((m) => m.role === "source"), `a after focus on ${id}`).toBe(true);
      expect(offers(b.w).every((m) => m.role === "target"), `b after focus on ${id}`).toBe(true);
      expect(a.w.magnets).not.toContain(null);
      expect(b.w.magnets).not.toContain(null);
    }
    expect(b.w.magnets).toHaveLength(1);
    expect(a.w.magnets.at(-1)).toMatchObject({ role: "source", peer: "browser:b", side: "right" });
  });
  it("a resting offer is said once (armed) and then stays quiet", () => {
    const { a, b, tick } = desk(0, 200);
    tick(2);
    a.w.rect = { x: 90, y: 0, w: 100, h: 100 };
    tick(1);
    tick(SETTLE_MS / SAMPLE_MS + 20);
    expect(a.w.magnets).toHaveLength(2);
    expect(a.w.magnets[1]).toMatchObject({ role: "source", armed: true });
    expect(b.w.magnets).toHaveLength(1);
  });
  it("a window that only gained focus after moving unfocused starts nothing", () => {
    const { a, b, tick, to } = desk(0, 400);
    tick(2);
    b.w.rect = { x: 110, y: 0, w: 100, h: 100 }; // moved while a has focus (a script, the window manager)
    tick(3);
    to("b"); to("a"); to("b");
    expect(a.w.magnets).toEqual([]);
    expect(b.w.magnets).toEqual([]);
  });
  it("drift under MOVE_MIN px starts nothing; a real move does", () => {
    const { a, b, tick } = desk(0, 110);
    tick(2);
    a.w.rect = { x: 2, y: 1, w: 100, h: 100 };
    tick(3);
    expect(a.w.magnets).toEqual([]);
    expect(MOVE_MIN).toBe(4);
    a.w.rect = { x: 4, y: 0, w: 100, h: 100 };
    tick(1);
    expect(a.w.magnets.at(-1)).toMatchObject({ role: "source", peer: "browser:b", gap: 6 });
    expect(b.w.magnets.at(-1)).toMatchObject({ role: "target", peer: "browser:a" });
  });
  it("the focused target moving away ends the offer on both windows", () => {
    const { a, b, tick, to } = desk(0, 200);
    tick(2);
    a.w.rect = { x: 90, y: 0, w: 100, h: 100 };
    tick(1);
    to("b");
    b.w.rect = { x: 400, y: 0, w: 100, h: 100 };
    tick(1);
    expect(a.w.magnets.at(-1)).toBeNull();
    expect(b.w.magnets.at(-1)).toBeNull();
    to("a"); to("b");
    expect(a.w.magnets.filter((m) => m === null)).toHaveLength(1);
    expect(b.w.magnets.filter((m) => m === null)).toHaveLength(1);
  });
  it("only a real move by the other window takes the offer over, and then the roles swap on both at once", () => {
    const { a, b, tick, to } = desk(0, 200);
    tick(2);
    a.w.rect = { x: 90, y: 0, w: 100, h: 100 };
    tick(1);
    to("b");
    expect(b.w.magnets).toHaveLength(1);
    b.w.rect = { x: 196, y: 0, w: 100, h: 100 };
    tick(1);
    expect(b.w.magnets.at(-1)).toMatchObject({ role: "source", peer: "browser:a", side: "left", gap: 6 });
    expect(a.w.magnets.at(-1)).toMatchObject({ role: "target", peer: "browser:b", side: "right", gap: 6 });
    to("a"); to("b");
    expect(a.w.magnets.at(-1)).toMatchObject({ role: "target" });
    expect(b.w.magnets.at(-1).role).toBe("source");
  });
  it("forgets a window that says goodbye or goes quiet", () => {
    const { a, b, clock } = pair();
    b.bus.close();
    expect(a.bus.peers.value).toEqual([]);
    const two = pair();
    two.clock.t += PEER_TTL_MS + 1;
    two.a.bus.sample();
    expect(two.a.bus.peers.value).toEqual([]);
    void clock;
  });
});

// Kin round two hundred and thirty-four: a window asks the window that holds a Browser view to bring one of its tabs to the
// front, by ids only, between browser windows; the desktop's IPC carries a window id alone, so its bus has no such ask.
describe("asking another window to show a tab", () => {
  it("takes a view id and a row id, plain and of a sane length, and nothing else", () => {
    expect(parseShowTab({ view: "b9", id: "t9", title: "Durable queues", url: "https://example.com/" })).toEqual({ view: "b9", id: "t9" });
    expect(parseShowTab({ view: "b9", id: "x".repeat(200) })?.id).toHaveLength(200);
    expect(parseShowTab({ view: "b9", id: "x".repeat(201) })).toBeNull();
    expect(parseShowTab({ view: "x".repeat(129), id: "t9" })).toBeNull();
    expect(parseShowTab({ view: "b9", id: "" })).toBeNull();
    expect(parseShowTab({ view: "", id: "t9" })).toBeNull();
    expect(parseShowTab({ view: "b9", id: "t\n9" })).toBeNull();
    expect(parseShowTab({ view: "b\u00009", id: "t9" })).toBeNull();
    expect(parseShowTab({ view: "b9", id: 9 })).toBeNull();
    expect(parseShowTab(null)).toBeNull();
    expect(parseShowTab(["b9", "t9"])).toBeNull();
  });
  it("reaches only the window asked, checked, between browser windows", () => {
    const all: ChannelLike[] = [];
    const channel = (): ChannelLike => {
      const ch: ChannelLike = { onmessage: null, postMessage(data) { const copy = JSON.stringify(data); for (const o of all) if (o !== ch) o.onmessage?.({ data: JSON.parse(copy) }); }, close() { all.splice(all.indexOf(ch), 1); } };
      all.push(ch);
      return ch;
    };
    const got: Record<string, ShowTab[]> = { b: [], c: [] };
    const a = createBrowserBus({ self: "browser:a", channel: channel(), timers: fakeTimers() });
    const b = createBrowserBus({ self: "browser:b", channel: channel(), timers: fakeTimers(), showTab: (t) => got.b?.push(t) });
    const c = createBrowserBus({ self: "browser:c", channel: channel(), timers: fakeTimers(), showTab: (t) => got.c?.push(t) });
    a.showTab?.("browser:b", { view: "b9", id: "t9" });
    expect(got).toEqual({ b: [{ view: "b9", id: "t9" }], c: [] });
    // A bad ask is not sent, and a forged one on the channel is dropped by the window it names.
    a.showTab?.("browser:b", { view: "b9", id: "" });
    all[0]?.postMessage({ t: "showTab", from: "browser:a", to: "browser:b", tab: { view: "b9" } });
    expect(got.b).toHaveLength(1);
    // A handler that throws does not break the bus.
    const d = createBrowserBus({ self: "browser:d", channel: channel(), timers: fakeTimers(), showTab: () => { throw new Error("no"); } });
    expect(() => a.showTab?.("browser:d", { view: "b9", id: "t9" })).not.toThrow();
    for (const x of [a, b, c, d]) x.close();
  });
  it("is not offered by the desktop's bus", () => {
    const bus = createDesktopBus({ self: "main", post: () => {} });
    expect(bus.showTab).toBeUndefined();
  });
});

// Kin round two hundred and sixty-seven: a window tells the others the renames the person made in Files that it heard, and a
// window asks the others for theirs; between browser windows only, checked on arrival.
describe("renames heard in Files, between windows", () => {
  const move = (o: Partial<KinMovedWord> = {}): KinMovedWord => ({ workspace: "ws-a", from: "src/queue.ts", to: "src/ring.ts", at: 1700, ...o });
  it("takes a workspace, two different workspace paths and a positive whole time, and nothing else", () => {
    expect(parseKinMoved([{ ...move(), title: "Queue", url: "https://example.com/" }])).toEqual([move()]);
    for (const bad of [
      move({ from: "/etc/passwd" }), move({ to: "../x" }), move({ from: "a//b" }), move({ from: "./a" }), move({ to: "a\nb" }), move({ from: "" }),
      move({ to: "src/queue.ts" }), move({ at: 0 }), move({ at: -1 }), move({ at: 1.5 }), move({ workspace: "" }), move({ workspace: "w\u0000" }),
      move({ workspace: "w".repeat(4097) }), move({ from: "a".repeat(4097) }),
    ]) expect(parseKinMoved([bad])).toEqual([]);
    expect(parseKinMoved([move(), null, "x", move({ at: 0 }), move({ from: "b.md" })])).toEqual([move(), move({ from: "b.md" })]);
    expect(parseKinMoved(Array.from({ length: KIN_MOVED_MAX + 5 }, (_, i) => move({ at: i + 1 })))).toHaveLength(KIN_MOVED_MAX);
    expect(parseKinMoved(move())).toBeNull();
    expect(parseKinMoved(null)).toBeNull();
  });
  it("reaches every other window, or only the one that asked, and drops a bad or forged one", () => {
    const all: ChannelLike[] = [];
    const channel = (): ChannelLike => {
      const ch: ChannelLike = { onmessage: null, postMessage(data) { const copy = JSON.stringify(data); for (const o of all) if (o !== ch) o.onmessage?.({ data: JSON.parse(copy) }); }, close() { all.splice(all.indexOf(ch), 1); } };
      all.push(ch);
      return ch;
    };
    const got: Record<string, KinMovedWord[][]> = { a: [], b: [], c: [] };
    const asked: string[] = [];
    const bus = (n: "a" | "b" | "c") => createBrowserBus({ self: `browser:${n}`, channel: channel(), timers: fakeTimers(), kinMoved: (m) => got[n]?.push(m), kinMovedAsk: (from) => asked.push(`${n}<-${from}`) });
    const a = bus("a"), b = bus("b"), c = bus("c");
    a.kinMoved?.([move()]);
    expect(got).toEqual({ a: [], b: [[move()]], c: [[move()]] });
    b.askKinMoved?.();
    expect(asked.sort()).toEqual(["a<-browser:b", "c<-browser:b"]);
    a.kinMoved?.([move({ at: 2 })], "browser:b");
    expect(got.b).toHaveLength(2);
    expect(got.c).toHaveLength(1);
    // Nothing is said for no move or a bad one, or to a window id that is not one.
    a.kinMoved?.([]);
    a.kinMoved?.([move({ from: "../x" })]);
    a.kinMoved?.([move()], "not a window");
    all[0]?.postMessage({ t: "kinMoved", from: "browser:a", moves: [move({ to: "/abs" })] });
    all[0]?.postMessage({ t: "kinMoved", from: "browser:a", moves: "x" });
    all[0]?.postMessage({ t: "kinMoved", from: "not a window", moves: [move()] });
    all[0]?.postMessage({ t: "kinMovedAsk", from: "not a window" });
    expect(got.b).toHaveLength(2);
    expect(got.c).toHaveLength(1);
    expect(asked).toHaveLength(2);
    // A handler that throws does not break the bus.
    const d = createBrowserBus({ self: "browser:d", channel: channel(), timers: fakeTimers(), kinMoved: () => { throw new Error("no"); }, kinMovedAsk: () => { throw new Error("no"); } });
    expect(() => { a.kinMoved?.([move()]); a.askKinMoved?.(); }).not.toThrow();
    for (const x of [a, b, c, d]) x.close();
  });
  it("is not offered by the desktop's bus", () => {
    const bus = createDesktopBus({ self: "main", post: () => {} });
    expect(bus.kinMoved).toBeUndefined();
    expect(bus.askKinMoved).toBeUndefined();
  });
});
