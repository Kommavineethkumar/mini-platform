import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabPeer } from "@mini/types";
import type { CollabRoom } from "../src/collab";
import {
  LIVE_KEY, LIVE_LIMITS, liveElapsed, livePeople, livePhase, liveSession, liveTimerLeft, parseLiveSignal, parseLiveState,
  type LiveRoom, type LiveSignal, type LiveState,
} from "../src/live";

// A room every app type fits: this line fails to compile if a real room stops being usable for a live session.
export const fits = (room: CollabRoom<{ shape: string }, { x: number }>): LiveRoom => room;

const rico = { id: "u1", name: "Rico" };
const nova = { id: "u2", name: "Nova" };
const T0 = Date.UTC(2026, 10, 21, 10, 0, 0);

const peer = (who: { id: string; name: string }, signal?: LiveSignal | null, session = `s-${who.id}`, extra: Record<string, unknown> = {}): CollabPeer => ({
  id: who.id, name: who.name, role: "member", session, hue: 3, at: Date.now(),
  ...(signal || Object.keys(extra).length ? { live: { ...extra, ...(signal ? { [LIVE_KEY]: signal } : {}) } } : {}),
});

/** A room in memory: an arrangement, the peers the test puts in it, and what this window last published. */
function fakeRoom(who: { id: string; name: string } | null = rico, canArrange = true) {
  // null: a personal room, where the scope names nobody.
  const self = who ?? undefined;
  const subs: Record<string, Set<() => void>> = { arrange: new Set(), presence: new Set(), access: new Set() };
  const fire = (type: string) => { for (const cb of [...subs[type]!]) cb(); };
  const room = {
    scope: { self },
    capabilities: { canArrange },
    arr: {} as Record<string, unknown>,
    peers: [] as CollabPeer[],
    published: undefined as Record<string, unknown> | null | undefined,
    fails: false,
    arrangement() { return room.arr; },
    async arrange(patch: Record<string, unknown>) {
      if (room.fails) throw new Error("offline");
      room.arr = { ...room.arr, ...patch };
      fire("arrange");
    },
    presence() { return room.peers; },
    setPresence(p: { live?: Record<string, unknown> | null }) { if (p.live !== undefined) room.published = p.live; },
    subscribe(type: "arrange" | "presence" | "access", cb: () => void) { subs[type]!.add(cb); return () => { subs[type]!.delete(cb); }; },
    /** Someone else wrote the session. */
    remote(state: unknown) { room.arr = { ...room.arr, [LIVE_KEY]: state }; fire("arrange"); },
    join(...peers: CollabPeer[]) { room.peers = peers; fire("presence"); },
    access(next: boolean) { room.capabilities = { canArrange: next }; fire("access"); },
    listeners: () => subs.arrange!.size + subs.presence!.size + subs.access!.size,
  };
  return room;
}

const live = (over: Partial<LiveState> = {}): LiveState => ({ v: 1, title: "Offsite ideas", kind: "brainstorm", host: rico, startedAt: T0, endedAt: null, timer: null, spotlight: null, ...over });

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0); });
afterEach(() => { vi.useRealTimers(); });

describe("parseLiveState", () => {
  it("accepts a session and returns only its own fields", () => {
    expect(parseLiveState({ ...live(), extra: 1 })).toEqual(live());
    expect(parseLiveState(live({ endedAt: T0 + 5, spotlight: "idea-1", timer: { label: "Round 1", startedAt: T0, endsAt: T0 + 60_000 } })))
      .toEqual(live({ endedAt: T0 + 5, spotlight: "idea-1", timer: { label: "Round 1", startedAt: T0, endsAt: T0 + 60_000 } }));
  });

  it("refuses what is not a session", () => {
    for (const bad of [null, "x", [], {}, { ...live(), v: 2 }, live({ title: "  " }), live({ title: "x".repeat(LIVE_LIMITS.title + 1) }),
      live({ kind: "Brain Storm" }), live({ kind: "" }), { ...live(), host: { id: "", name: "x" } }, { ...live(), host: "Rico" },
      { ...live(), startedAt: "now" }, live({ startedAt: -1 }), { ...live(), endedAt: undefined }, live({ endedAt: T0 - 1 })]) {
      expect(parseLiveState(bad)).toBeNull();
    }
  });

  it("drops a countdown or spotlight that makes no sense and keeps the session", () => {
    const s = parseLiveState({ ...live(), timer: { label: "x", startedAt: T0, endsAt: T0 }, spotlight: 7 });
    expect(s).toEqual(live());
  });
});

describe("parseLiveSignal", () => {
  it("keeps what it can read", () => {
    expect(parseLiveSignal({ hand: T0, focus: "idea-1", reaction: { kind: "applause", at: T0 } })).toEqual({ hand: T0, focus: "idea-1", reaction: { kind: "applause", at: T0 } });
    expect(parseLiveSignal({ hand: "yes", focus: "", reaction: { kind: "explode", at: T0 } })).toEqual({});
    expect(parseLiveSignal(undefined)).toEqual({});
  });
});

describe("times", () => {
  it("tells idle, live and ended apart", () => {
    expect(livePhase(null)).toBe("idle");
    expect(livePhase(live())).toBe("live");
    expect(livePhase(live({ endedAt: T0 + 1 }))).toBe("ended");
  });

  it("counts a countdown down to zero, and not at all once the session ended", () => {
    const s = live({ timer: { label: "", startedAt: T0, endsAt: T0 + 60_000 } });
    expect(liveTimerLeft(s, T0 + 15_000)).toBe(45_000);
    expect(liveTimerLeft(s, T0 + 90_000)).toBe(0);
    expect(liveTimerLeft(live(), T0)).toBeNull();
    expect(liveTimerLeft({ ...s, endedAt: T0 + 1 }, T0 + 2)).toBeNull();
    expect(liveTimerLeft(null, T0)).toBeNull();
  });

  it("measures how long a session has run, or ran", () => {
    expect(liveElapsed(live(), T0 + 30_000)).toBe(30_000);
    expect(liveElapsed(live({ endedAt: T0 + 10_000 }), T0 + 30_000)).toBe(10_000);
    expect(liveElapsed(null, T0)).toBe(0);
  });
});

describe("livePeople", () => {
  it("lists the host, then raised hands in the order they went up, then the rest by name", () => {
    const zed = { id: "u9", name: "Zed" };
    const amy = { id: "u8", name: "Amy" };
    const out = livePeople({
      self: rico, mine: { hand: T0 + 20 }, state: live({ host: zed }),
      peers: [peer(nova), peer(zed), peer(amy, { hand: T0 + 10 })],
    });
    expect(out.map((p) => p.name)).toEqual(["Zed", "Amy", "Rico", "Nova"]);
    expect(out.map((p) => p.host)).toEqual([true, false, false, false]);
    expect(out.find((p) => p.me)?.name).toBe("Rico");
  });

  it("counts a person with several windows once, hand up if it is up in any", () => {
    const out = livePeople({
      self: rico, mine: {}, state: live(),
      peers: [peer(nova, null, "a"), peer(nova, { hand: T0 + 9 }, "b"), peer(nova, { hand: T0 + 4, focus: "idea-2" }, "c"), peer(rico, { hand: T0 + 1 }, "mine-2")],
    });
    expect(out).toHaveLength(2);
    expect(out.find((p) => p.id === "u2")).toMatchObject({ hand: T0 + 4, focus: "idea-2", me: false });
    expect(out.find((p) => p.id === "u1")).toMatchObject({ hand: T0 + 1, me: true, hue: null });
  });

  it("has no host once the session has ended", () => {
    expect(livePeople({ self: rico, mine: {}, state: live({ endedAt: T0 + 1 }), peers: [] })[0]!.host).toBe(false);
  });
});

describe("liveSession", () => {
  it("starts with me as host and tells listeners", async () => {
    const room = fakeRoom();
    const s = liveSession(room);
    const heard = vi.fn();
    s.subscribe(heard);
    expect(s.snapshot()).toMatchObject({ phase: "idle", canStart: true, canControl: false });
    expect(await s.start({ title: "  Offsite ideas ", kind: "brainstorm" })).toEqual({ ok: true });
    expect(room.arr[LIVE_KEY]).toEqual(live());
    expect(heard).toHaveBeenCalled();
    expect(s.snapshot()).toMatchObject({ phase: "live", canStart: false, canControl: true, hostHere: true, me: { id: "u1", host: true, hand: false } });
  });

  it("hands out the same snapshot until something changes", async () => {
    const room = fakeRoom();
    const s = liveSession(room);
    const a = s.snapshot();
    expect(s.snapshot()).toBe(a);
    await s.start({ title: "x", kind: "review" });
    expect(s.snapshot()).not.toBe(a);
  });

  it("refuses a start it cannot honour", async () => {
    const readOnly = liveSession(fakeRoom(rico, false));
    expect(await readOnly.start({ title: "x", kind: "review" })).toEqual({ ok: false, reason: "read_only" });
    const s = liveSession(fakeRoom());
    expect(await s.start({ title: " ", kind: "review" })).toEqual({ ok: false, reason: "invalid" });
    expect(await s.start({ title: "x", kind: "Not A Kind" })).toEqual({ ok: false, reason: "invalid" });
    const room = fakeRoom();
    room.fails = true;
    expect(await liveSession(room).start({ title: "x", kind: "review" })).toMatchObject({ ok: false, reason: "failed" });
  });

  it("does not start over someone else's running session, and retitles my own", async () => {
    const room = fakeRoom(nova);
    const s = liveSession(room);
    room.remote(live());
    expect(await s.start({ title: "Mine now", kind: "review" })).toEqual({ ok: false, reason: "already_live" });
    const mine = fakeRoom();
    const m = liveSession(mine);
    await m.start({ title: "First", kind: "review" });
    vi.setSystemTime(T0 + 5_000);
    await m.start({ title: "Second", kind: "build" });
    expect(mine.arr[LIVE_KEY]).toMatchObject({ title: "Second", kind: "build", startedAt: T0 });
  });

  it("starts afresh after a session has ended", async () => {
    const room = fakeRoom(nova);
    const s = liveSession(room);
    room.remote(live({ endedAt: T0 + 1, spotlight: null }));
    expect(s.snapshot()).toMatchObject({ phase: "ended", canStart: true });
    vi.setSystemTime(T0 + 60_000);
    expect(await s.start({ title: "Round two", kind: "brainstorm" })).toEqual({ ok: true });
    expect(room.arr[LIVE_KEY]).toMatchObject({ title: "Round two", host: nova, startedAt: T0 + 60_000, endedAt: null });
  });

  it("lets only the host end it, and ending clears the countdown, the spotlight and my hand", async () => {
    const room = fakeRoom();
    const s = liveSession(room);
    expect(await s.end()).toEqual({ ok: false, reason: "not_live" });
    await s.start({ title: "x", kind: "review" });
    await s.setTimer(5, "Read");
    await s.spotlight("idea-1");
    s.raiseHand(true);
    vi.setSystemTime(T0 + 9_000);
    expect(await s.end()).toEqual({ ok: true });
    expect(room.arr[LIVE_KEY]).toMatchObject({ endedAt: T0 + 9_000, timer: null, spotlight: null });
    expect(room.published).toBeNull();
    expect(s.snapshot().me.hand).toBe(false);

    const guest = fakeRoom(nova);
    const g = liveSession(guest);
    guest.remote(live());
    expect(await g.end()).toEqual({ ok: false, reason: "not_host" });
    expect(await g.setTimer(5)).toEqual({ ok: false, reason: "not_host" });
    expect(await g.spotlight("idea-1")).toEqual({ ok: false, reason: "not_host" });
  });

  it("lets someone take over only once the host has left", async () => {
    const room = fakeRoom(nova);
    const s = liveSession(room);
    room.remote(live());
    room.join(peer(rico));
    expect(s.snapshot()).toMatchObject({ hostHere: true, canTakeOver: false });
    expect(await s.takeOver()).toEqual({ ok: false, reason: "host_here" });
    room.join();
    expect(s.snapshot()).toMatchObject({ hostHere: false, canTakeOver: true });
    expect(await s.takeOver()).toEqual({ ok: true });
    expect(s.snapshot()).toMatchObject({ canControl: true, state: { host: nova, startedAt: T0 } });
  });

  it("passes the host to someone who is here", async () => {
    const room = fakeRoom();
    const s = liveSession(room);
    await s.start({ title: "x", kind: "review" });
    expect(await s.passHost("u2")).toEqual({ ok: false, reason: "not_here" });
    room.join(peer(nova));
    expect(await s.passHost("u2")).toEqual({ ok: true });
    expect(s.snapshot()).toMatchObject({ canControl: false, hostHere: true, state: { host: nova } });
  });

  it("does not make somebody who can only look the host", async () => {
    const room = fakeRoom();
    const s = liveSession(room);
    await s.start({ title: "x", kind: "review" });
    room.join({ ...peer(nova), role: "viewer" });
    expect(s.snapshot().people.find((p) => p.id === nova.id)).toMatchObject({ onlyLooks: true });
    expect(await s.passHost(nova.id)).toEqual({ ok: false, reason: "only_looks" });
    expect(s.snapshot()).toMatchObject({ canControl: true, state: { host: rico } });
  });

  it("lets someone take over from a host who can only look by now", async () => {
    const room = fakeRoom(nova);
    const s = liveSession(room);
    room.remote(live());
    room.join({ ...peer(rico), role: "viewer" });
    expect(s.snapshot()).toMatchObject({ hostHere: true, canTakeOver: true });
    expect(await s.takeOver()).toEqual({ ok: true });
    expect(s.snapshot()).toMatchObject({ canControl: true, state: { host: nova } });
  });

  it("sets and clears a countdown", async () => {
    const room = fakeRoom();
    const s = liveSession(room);
    await s.start({ title: "x", kind: "brainstorm" });
    expect(await s.setTimer(0)).toEqual({ ok: false, reason: "invalid" });
    expect(await s.setTimer(LIVE_LIMITS.timerMinutes + 1)).toEqual({ ok: false, reason: "invalid" });
    vi.setSystemTime(T0 + 1_000);
    expect(await s.setTimer(2, " Round 1 ")).toEqual({ ok: true });
    expect(s.snapshot().state?.timer).toEqual({ label: "Round 1", startedAt: T0 + 1_000, endsAt: T0 + 121_000 });
    await s.clearTimer();
    expect(s.snapshot().state?.timer).toBeNull();
  });

  it("stops a member who lost the right to arrange", async () => {
    const room = fakeRoom();
    const s = liveSession(room);
    await s.start({ title: "x", kind: "review" });
    room.access(false);
    expect(s.snapshot()).toMatchObject({ canControl: false, me: { host: true } });
    expect(await s.end()).toEqual({ ok: false, reason: "read_only" });
  });

  it("raises and lowers my hand through presence, only while a session runs", async () => {
    const room = fakeRoom();
    const s = liveSession(room);
    expect(s.raiseHand(true)).toBe(false);
    expect(room.published).toBeUndefined();
    await s.start({ title: "x", kind: "review" });
    vi.setSystemTime(T0 + 50);
    expect(s.raiseHand(true)).toBe(true);
    expect(room.published).toEqual({ [LIVE_KEY]: { hand: T0 + 50 } });
    vi.setSystemTime(T0 + 99);
    s.raiseHand(true);
    expect(room.published).toEqual({ [LIVE_KEY]: { hand: T0 + 50 } });
    expect(s.snapshot().hands.map((p) => p.name)).toEqual(["Rico"]);
    s.raiseHand(false);
    expect(room.published).toBeNull();
    expect(s.snapshot().hands).toEqual([]);
  });

  it("orders everyone's hands by when they went up", async () => {
    const room = fakeRoom();
    const s = liveSession(room);
    await s.start({ title: "x", kind: "review" });
    vi.setSystemTime(T0 + 30);
    s.raiseHand(true);
    room.join(peer(nova, { hand: T0 + 10 }), peer({ id: "u3", name: "Amy" }, { hand: T0 + 40 }));
    expect(s.snapshot().hands.map((p) => p.name)).toEqual(["Nova", "Rico", "Amy"]);
  });

  it("shows my reaction for a while, then takes it out of presence too", async () => {
    const room = fakeRoom();
    const s = liveSession(room);
    expect(s.react("applause")).toBe(false);
    await s.start({ title: "x", kind: "review" });
    const heard = vi.fn();
    s.subscribe(heard);
    expect(s.react("applause")).toBe(true);
    expect(room.published).toEqual({ [LIVE_KEY]: { reaction: { kind: "applause", at: T0 } } });
    expect(s.snapshot().bursts).toMatchObject([{ kind: "applause", me: true, id: "u1" }]);
    expect(s.snapshot().people[0]).toMatchObject({ me: true, reaction: "applause" });
    heard.mockClear();
    vi.advanceTimersByTime(LIVE_LIMITS.reactionMs);
    expect(s.snapshot().bursts).toEqual([]);
    expect(room.published).toBeNull();
    expect(heard).toHaveBeenCalled();
  });

  it("times a peer's reaction from when it arrives and shows each one once", async () => {
    const room = fakeRoom();
    const s = liveSession(room);
    await s.start({ title: "x", kind: "review" });
    // Nova's clock is an hour ahead: it must not matter.
    const stamp = T0 + 3_600_000;
    room.join(peer(nova, { reaction: { kind: "love", at: stamp } }));
    const first = s.snapshot().bursts;
    expect(first).toMatchObject([{ kind: "love", name: "Nova", me: false, hue: 3 }]);
    vi.advanceTimersByTime(1_000);
    room.join(peer(nova, { reaction: { kind: "love", at: stamp } }));
    expect(s.snapshot().bursts[0]!.key).toBe(first[0]!.key);
    vi.advanceTimersByTime(LIVE_LIMITS.reactionMs - 1_000);
    expect(s.snapshot().bursts).toEqual([]);
    // Heard again after it came down: still the same reaction, still not shown twice.
    room.join(peer(nova, { reaction: { kind: "love", at: stamp } }));
    expect(s.snapshot().bursts).toEqual([]);
    room.join(peer(nova, { reaction: { kind: "laugh", at: stamp + 1 } }));
    expect(s.snapshot().bursts).toMatchObject([{ kind: "laugh" }]);
  });

  it("keeps an app's own live state beside the session's signal", async () => {
    const room = fakeRoom();
    const s = liveSession(room);
    await s.start({ title: "x", kind: "review" });
    s.setLive({ drag: { id: "a", dx: 4 }, [LIVE_KEY]: "not yours" });
    expect(room.published).toEqual({ drag: { id: "a", dx: 4 } });
    s.lookAt("idea-1");
    expect(room.published).toEqual({ drag: { id: "a", dx: 4 }, [LIVE_KEY]: { focus: "idea-1" } });
    s.setLive(null);
    expect(room.published).toEqual({ [LIVE_KEY]: { focus: "idea-1" } });
    s.lookAt(null);
    expect(room.published).toBeNull();
  });

  it("works alone in a personal room", async () => {
    const room = fakeRoom(null);
    const s = liveSession(room);
    expect(await s.start({ title: "Solo", kind: "brainstorm" })).toEqual({ ok: true });
    expect(s.snapshot()).toMatchObject({ canControl: true, hostHere: true, people: [{ id: "local", me: true, host: true }] });
  });

  it("ignores a stored session it cannot read", () => {
    const room = fakeRoom();
    const s = liveSession(room);
    room.remote({ v: 1, title: 42 });
    expect(s.snapshot()).toMatchObject({ phase: "idle", state: null, canStart: true });
  });

  it("withdraws my signal and stops listening when closed", async () => {
    const room = fakeRoom();
    const s = liveSession(room);
    await s.start({ title: "x", kind: "review" });
    s.setLive({ drag: 1 });
    s.raiseHand(true);
    s.react("agree");
    s.close();
    expect(room.published).toEqual({ drag: 1 });
    expect(room.listeners()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(s.raiseHand(true)).toBe(false);
  });
});
