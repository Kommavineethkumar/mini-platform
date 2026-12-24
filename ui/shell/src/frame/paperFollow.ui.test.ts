// @vitest-environment happy-dom
// Passing paper, round thirty-three: a lend that follows its owner's scroll (frame/paperFollow.ts). Only the holder's press of
// "Follow along" starts it. The owner's window then reads its own pane `view.position` and writes the place on this device; the
// holder's window moves its lent pane there with `view.position.set`. The holder's own scrolling stops it at once, with "Follow
// again". Nothing is read while no window follows, nothing at all with the lab off, and following ends with the lend.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { markReady, registerFrame } from "./bridge";
import {
  FOLLOW_KEY, SCROLL_KEY, STALE_MS, __resetPaperFollowForTests, followHere, followedOut, following, holderScrolled, holderTick, ownerTick, stopFollowing, watchFollow,
} from "./paperFollow";
import { LentBand } from "./PassingPaper";
import { labPaper } from "../state/labs";
import { endLend, recordPass, resetPaperForTest } from "../state/passingPaper";
import { selfWindowId } from "../state/runtimeBus";
import { toasts } from "../state/store";

// The store's own reconciling writes its own signals; these stand for what it would show in this window.
const { borrowed, lentOut } = vi.hoisted(() => ({ borrowed: { value: new Map() as ReadonlyMap<string, string> }, lentOut: { value: new Map() as ReadonlyMap<string, string> } }));
vi.mock("../state/paperRoomsStore", async (orig) => {
  const real = await orig<typeof import("../state/paperRoomsStore")>();
  const { signal: sig } = await import("@preact/signals");
  const b = sig(borrowed.value), l = sig(lentOut.value);
  Object.defineProperty(borrowed, "value", { get: () => b.value, set: (v) => { b.value = v; } });
  Object.defineProperty(lentOut, "value", { get: () => l.value, set: (v) => { l.value = v; } });
  return { ...real, borrowed: b, lentOut: l };
});

const NOTES = "dev.mini.notes";
type Posted = { type: string; name?: string; id?: string; args?: unknown };
const regs: { unregister(): void }[] = [];

/** A ready Notes frame for view item `itemId` whose main scroller stands at `at.y` (null: it can't say), moved by a set. */
function frame(itemId: string, start: number | null = 0) {
  const at = { y: start };
  const win = { postMessage: vi.fn() } as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
  win.postMessage.mockImplementation((m: Posted) => {
    if (m.type !== "command") return;
    let reply: Record<string, unknown>;
    if (at.y === null) reply = { error: { code: "not_found", message: "No handler." } };
    else if (m.name === "view.position") reply = { output: at.y === 0 ? null : { x: 0, y: at.y } };
    else if (m.name === "view.position.set") { at.y = (m.args as { y: number }).y; reply = { output: { placed: true } }; }
    else return;
    queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "commandResult", re: m.id, ...reply }, source: win as unknown as MessageEventSource, origin: "null" })));
  });
  const r = registerFrame({ itemId, appId: NOTES, win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(r.ctx);
  regs.push(r);
  const sent = () => win.postMessage.mock.calls.map(([m]) => m as Posted).filter((m) => m.type === "command");
  return { at, sent, sets: () => sent().filter((m) => m.name === "view.position.set").map((m) => m.args) };
}
/** Let a move already on its way (Follow along starts one) finish. */
const settle = async () => { await new Promise((r) => setTimeout(r, 0)); for (let i = 0; i < 10; i++) await Promise.resolve(); };
const read = (key: string) => JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, Record<string, unknown>>;

function lend(canEdit = false) {
  const r = recordPass({
    pane: { key: "o1", appId: NOTES, viewId: "main", title: "Notes: Plan" }, mode: "lend", holder: { userId: "room:rm_b", name: "Client Birch" }, canEdit,
    place: { roomId: "rm_b", key: "c1", appId: NOTES, viewId: "main" }, from: { name: "Research", roomId: "rm_a", key: "c0" },
  });
  if (!r.ok) throw new Error(r.message);
  return r.pass.id;
}

beforeEach(() => { resetPaperForTest(); __resetPaperFollowForTests(); labPaper.value = true; toasts.value = []; });
afterEach(() => {
  for (const r of regs.splice(0)) r.unregister();
  labPaper.value = false; borrowed.value = new Map(); lentOut.value = new Map(); toasts.value = [];
  resetPaperForTest(); __resetPaperFollowForTests();
});

describe("the owner's window", () => {
  it("reads its lent pane only while some window follows it, and writes where it is when that changes", async () => {
    const id = lend();
    lentOut.value = new Map([["o1", id]]);
    const owner = frame("o1", 0.4);
    await ownerTick();
    expect(owner.sent()).toEqual([]);
    expect(localStorage.getItem(SCROLL_KEY)).toBeNull();
    expect(followedOut.value.size).toBe(0);

    localStorage.setItem(FOLLOW_KEY, JSON.stringify({ [id]: { win_holder: Date.now() } }));
    await ownerTick();
    expect(owner.sent().map((m) => m.name)).toEqual(["view.position"]);
    expect(read(SCROLL_KEY)[id]).toMatchObject({ x: 0, y: 0.4 });
    expect(followedOut.value.has(id)).toBe(true);
    const at = read(SCROLL_KEY)[id]?.at as number;

    // The same place is not written again; back at the top is a place too.
    await ownerTick();
    expect(read(SCROLL_KEY)[id]?.at).toBe(at);
    owner.at.y = 0;
    await ownerTick();
    expect(read(SCROLL_KEY)[id]).toMatchObject({ x: 0, y: 0 });
    expect(read(SCROLL_KEY)[id]?.at as number).toBeGreaterThan(at);
  });

  it("forgets a follower that stopped saying so, and the place with it; an app that can't say writes nothing", async () => {
    const id = lend();
    lentOut.value = new Map([["o1", id]]);
    frame("o1", null);
    localStorage.setItem(FOLLOW_KEY, JSON.stringify({ [id]: { win_holder: Date.now() } }));
    await ownerTick();
    expect(localStorage.getItem(SCROLL_KEY)).toBeNull();
    localStorage.setItem(SCROLL_KEY, JSON.stringify({ [id]: { x: 0, y: 0.5, at: 1 } }));
    localStorage.setItem(FOLLOW_KEY, JSON.stringify({ [id]: { win_holder: Date.now() - STALE_MS - 1 } }));
    await ownerTick();
    expect(localStorage.getItem(SCROLL_KEY)).toBeNull();
    expect(followedOut.value.size).toBe(0);
  });

  it("does nothing with the lab off", async () => {
    const id = lend();
    lentOut.value = new Map([["o1", id]]);
    const owner = frame("o1", 0.4);
    localStorage.setItem(FOLLOW_KEY, JSON.stringify({ [id]: { win_holder: Date.now() } }));
    labPaper.value = false;
    await ownerTick();
    expect(owner.sent()).toEqual([]);
  });
});

describe("the holder's window", () => {
  it("follows only after Follow along, says so on this device, and moves its pane to each new place", async () => {
    const id = lend();
    borrowed.value = new Map([["h1", id]]);
    const held = frame("h1", 0);
    localStorage.setItem(SCROLL_KEY, JSON.stringify({ [id]: { x: 0, y: 0.4, at: 10 } }));
    await holderTick();
    expect(held.sets()).toEqual([]);

    expect(followHere(id)).toBe(true);
    expect(Object.keys(read(FOLLOW_KEY)[id] ?? {})).toEqual([selfWindowId()]);
    await settle();
    await holderTick();
    expect(held.sets()).toEqual([{ x: 0, y: 0.4 }]);
    // The same place is not asked for again.
    await holderTick();
    expect(held.sets()).toHaveLength(1);
    // The owner scrolls back to the top.
    localStorage.setItem(SCROLL_KEY, JSON.stringify({ [id]: { x: 0, y: 0, at: 11 } }));
    await holderTick();
    expect(held.sets()).toEqual([{ x: 0, y: 0.4 }, { x: 0, y: 0 }]);
    expect(held.at.y).toBe(0);

    stopFollowing(id);
    expect(following.value.size).toBe(0);
    expect(read(FOLLOW_KEY)[id]).toBeUndefined();
    localStorage.setItem(SCROLL_KEY, JSON.stringify({ [id]: { x: 0, y: 0.9, at: 12 } }));
    await holderTick();
    expect(held.sets()).toHaveLength(2);
  });

  it("stops when the holder scrolls the pane themselves, and offers to follow again", async () => {
    const id = lend(true);
    borrowed.value = new Map([["h1", id]]);
    const held = frame("h1", 0);
    followHere(id);
    await settle();
    localStorage.setItem(SCROLL_KEY, JSON.stringify({ [id]: { x: 0, y: 0.4, at: 10 } }));
    await holderTick();
    // A lend that can be edited: the holder scrolled in the app, so their place is not where this window put it.
    held.at.y = 0.8;
    localStorage.setItem(SCROLL_KEY, JSON.stringify({ [id]: { x: 0, y: 0.5, at: 11 } }));
    await holderTick();
    expect(held.sets()).toEqual([{ x: 0, y: 0.4 }]);
    expect(following.value.has(id)).toBe(false);
    const t = toasts.value.at(-1);
    expect(t?.text).toBe("Stopped following Research's scroll, since you scrolled it yourself.");
    expect(t?.action).toBe("Follow again");
    act(() => { t?.onAction?.(); });
    expect(following.value.has(id)).toBe(true);

    // A view-only lend: the scroll shield says the holder scrolled.
    holderScrolled("h1");
    expect(following.value.has(id)).toBe(false);
    holderScrolled("h1");
    expect(toasts.value.filter((x) => x.text.startsWith("Stopped following"))).toHaveLength(2);
  });

  it("ends with the lend, and can't start with the lab off or for a pane not shown here", async () => {
    const id = lend();
    expect(followHere(id)).toBe(false);
    borrowed.value = new Map([["h1", id]]);
    frame("h1", 0);
    labPaper.value = false;
    expect(followHere(id)).toBe(false);
    expect(toasts.value.at(-1)?.text).toBe("“Lend or copy a pane” is off.");
    labPaper.value = true;
    followHere(id);
    endLend(id);
    await holderTick();
    expect(following.value.size).toBe(0);
    expect(read(FOLLOW_KEY)[id]).toBeUndefined();
  });
});

describe("the band and the strip", () => {
  it("shows Follow along as a toggle on the holder's band, and tells the owner their scroll is followed", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const id = lend();
    borrowed.value = new Map([["h1", id]]);
    frame("h1", 0);
    act(() => { render(h(LentBand, { item: { id: "h1", appId: NOTES, viewId: "main", slot: "pane" } as never }), host); });
    const btn = [...host.querySelectorAll("button")].find((b) => b.textContent === "Follow along");
    expect(btn?.getAttribute("aria-pressed")).toBe("false");
    act(() => { btn?.click(); });
    expect(following.value.has(id)).toBe(true);
    expect(btn?.getAttribute("aria-pressed")).toBe("true");
    expect(host.textContent).toContain("Lent from Research · view only · following its scroll");
    act(() => { btn?.click(); });
    expect(following.value.has(id)).toBe(false);

    act(() => { render(null, host); borrowed.value = new Map(); lentOut.value = new Map([["o1", id]]); followedOut.value = new Set([id]); });
    act(() => { render(h(LentBand, { item: { id: "o1", appId: NOTES, viewId: "main", slot: "pane" } as never }), host); });
    expect(host.textContent).toContain("Lent to Client Birch · view only · follows your scroll");
    act(() => { render(null, host); });
    host.remove();
  });
});

describe("the timer", () => {
  afterEach(() => { vi.useRealTimers(); delete (document as { visibilityState?: unknown }).visibilityState; });
  it("runs only while a lend is out, and not while the window is hidden", () => {
    vi.useFakeTimers();
    let shown = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => shown });
    const id = lend();
    const base = vi.getTimerCount();
    const stop = watchFollow();
    expect(vi.getTimerCount()).toBe(base);
    lentOut.value = new Map([["o1", id]]);
    expect(vi.getTimerCount()).toBe(base + 1);
    shown = "hidden"; document.dispatchEvent(new Event("visibilitychange"));
    expect(vi.getTimerCount()).toBe(base);
    shown = "visible"; document.dispatchEvent(new Event("visibilitychange"));
    expect(vi.getTimerCount()).toBe(base + 1);
    lentOut.value = new Map();
    expect(vi.getTimerCount()).toBe(base);
    stop();
  });
});
