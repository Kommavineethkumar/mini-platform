// @vitest-environment happy-dom
// Live across apps (Trail, Labs; src/talkAgain.ts `talkLiveCount`, src/feedbackLink.ts `readTalkLive`). Canvas and Builder ask, by
// the key of a "Talk it over", how many people are in that talk's session right now. Creative counts only from a room a session
// screen here already has open, and never opens one to look; with nothing to look at it says it cannot see, never "nobody".
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({ link: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k === "link" ? mocks.link : Reflect.get(t, k)) }) };
});
import type { MiniCollab } from "@mini/sdk";
import { readTalkLive, useServeSessionFeedback } from "../src/feedbackLink";
import type { SessionInfo } from "../src/model";
import { keepTalkIn, TALK_LIVE_MAX, talkLiveCount, type LiveRoom } from "../src/talkAgain";
import { keepOpenRoom } from "../src/trail";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
  };
}
const ASHA = { id: "u_asha", name: "Asha Rao" };
const BEN = { id: "u_ben", name: "Ben Ito" };
const KEY = "abcdefgh12345678";
const LISTED: Record<string, SessionInfo> = { s1: { title: "Review: Tally", kind: "review", by: ASHA, at: 1 } };
const room = (peers: { id?: string; name?: string; session?: string; hue?: number }[], o: { status?: string; self?: { id: string; name: string } | null } = {}): LiveRoom =>
  ({ status: o.status ?? "live", presence: () => peers, scope: { self: o.self === undefined ? ASHA : o.self } });

describe("talkLiveCount: how many are in a session open here, a count only", () => {
  it("counts each person once, this device's person while the session is on screen here, and people with no id by connection", () => {
    // Asha here, Ben on two devices, someone with no id.
    const r = room([{ id: BEN.id, name: BEN.name, session: "b1", hue: 2 }, { id: BEN.id, session: "b2" }, { session: "anon1" }]);
    expect(talkLiveCount(r, false)).toBe(3);
    // Asha's frame is hidden: she sends no heartbeat, so the others no longer see her there.
    expect(talkLiveCount(r, true)).toBe(2);
    // Asha also has the session open on another device: she is there, once.
    expect(talkLiveCount(room([{ id: ASHA.id, session: "a2" }, { id: BEN.id, session: "b1" }]), true)).toBe(2);
    expect(talkLiveCount(room([{ id: ASHA.id, session: "a2" }]), false)).toBe(1);
    // A personal room names nobody: only the peers count, so it says 0 rather than inventing this person.
    expect(talkLiveCount(room([], { self: null }), false)).toBe(0);
    // Fresh presence wins over the raw list when the room has it.
    const fresh = { ...room([{ id: BEN.id }, { id: "u_gone" }]), freshPresence: () => [{ id: BEN.id }] };
    expect(talkLiveCount(fresh, true)).toBe(1);
  });

  it("cannot say for a room that is not open here or not live, and never says more than 999", () => {
    expect(talkLiveCount(undefined, false)).toBeNull();
    expect(talkLiveCount(null, false)).toBeNull();
    for (const status of ["loading", "offline", "closed", "access-removed"]) expect(talkLiveCount(room([{ id: BEN.id }], { status }), false)).toBeNull();
    const crowd = room(Array.from({ length: 1500 }, (_, i) => ({ id: `u_${i}` })));
    expect(talkLiveCount(crowd, false)).toBe(TALK_LIVE_MAX);
    const broken: LiveRoom = { status: "live", presence: () => { throw new Error("gone"); }, scope: { self: ASHA } };
    expect(talkLiveCount(broken, false)).toBeNull();
  });
});

describe("readTalkLive: the talk's session, found as `talk` finds it", () => {
  it("answers the count of the talk's session when it is open here and live, and that it cannot see otherwise", async () => {
    const kv = fakeKv();
    await keepTalkIn(kv as never, KEY, "s1", 5);
    const opened = vi.fn();
    const collab = { room: opened } as unknown as MiniCollab;
    const pane = { collab, kv: kv as never, listed: (s: string) => LISTED[s] };
    const open = room([{ id: BEN.id, name: BEN.name, session: "b1", hue: 3 }]);
    expect(await readTalkLive(KEY, pane, { room: (s) => (s === "s1" ? open : undefined), hidden: () => false })).toEqual({ here: 2 });
    expect(await readTalkLive(KEY, pane, { room: (s) => (s === "s1" ? open : undefined), hidden: () => true })).toEqual({ here: 1 });
    // Not open here, or not live: Creative cannot see who is there.
    expect(await readTalkLive(KEY, pane, { room: () => undefined, hidden: () => false })).toEqual({});
    expect(await readTalkLive(KEY, pane, { room: () => room([{ id: BEN.id }], { status: "offline" }), hidden: () => false })).toEqual({});
    // A key no session here was started for, or a session no longer listed: nothing to see.
    expect(await readTalkLive("ZZZZZZZZZZZZZZZZ", pane, { room: () => open })).toEqual({});
    expect(await readTalkLive(KEY, { ...pane, listed: () => undefined }, { room: () => open })).toEqual({});
    // Nothing to read at all: it cannot tell.
    expect(await readTalkLive(KEY, { collab, kv: undefined, listed: (s) => LISTED[s] })).toBeNull();
    // It never opens a room to look, which would put the person in it.
    expect(opened).not.toHaveBeenCalled();
  });

  it("finds the session by the key on its listing first, as the talk travels with the board", async () => {
    const sessions = () => [{ id: "s1", value: { ...LISTED.s1, talk: KEY } }];
    const out = await readTalkLive(KEY, { collab: undefined, kv: undefined, listed: (s) => LISTED[s], sessions }, { room: (s) => (s === "s1" ? room([]) : undefined), hidden: () => false });
    expect(out).toEqual({ here: 1 });
  });
});

describe("work.feedback.creative answers `talk-live` (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => { render(null, root); mocks.link = undefined; });
  type Served = { features?: string[]; onCall?: (name: string, args: unknown, from: { appId: string }) => unknown };
  const Serve = ({ on, pane }: { on: boolean; pane: Parameters<typeof useServeSessionFeedback>[1] }) => { useServeSessionFeedback(on, pane); return null; };

  it("says `talk-live` and answers a count alone, from the session room open here, with nothing about the people", async () => {
    const served = new Map<string, Served>();
    mocks.link = { provide: (id: string, opts: Served) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; } };
    const kv = fakeKv();
    await keepTalkIn(kv as never, KEY, "s1", 5);
    const drop = keepOpenRoom("s1", { ...room([{ id: BEN.id, name: BEN.name, session: "b1", hue: 3 }]), entries: () => [] } as never);
    await act(async () => { render(h(Serve, { on: true, pane: () => ({ collab: undefined, kv: kv as never, listed: (s: string) => LISTED[s] }) }), root); });
    const link = served.get("work.feedback.creative");
    expect(link?.features).toContain("talk-live");
    const call = (args: unknown) => link?.onCall?.("talk-live", args, { appId: "dev.mini.canvas" });
    const out = await call({ key: KEY });
    // Asha (this device, on screen in the test) and Ben.
    expect(out).toEqual({ ok: true, here: 2 });
    expect(await call({ key: "ZZZZZZZZZZZZZZZZ" })).toEqual({ ok: true });
    expect(await call({ key: KEY, live: true })).toEqual({ ok: false });
    const json = JSON.stringify(out);
    for (const leak of ["Asha", "Ben", "u_", "b1", "hue", "s1"]) expect(json).not.toContain(leak);
    drop();
    // The session's screen closed here: Creative can no longer see who is there.
    expect(await call({ key: KEY })).toEqual({ ok: true });
  });

  it("with the lab off, nothing answers", async () => {
    const served = new Map<string, Served>();
    mocks.link = { provide: (id: string, opts: Served) => { served.set(id, opts); return { publish() {}, signal() {}, close() {} }; } };
    await act(async () => { render(h(Serve, { on: false, pane: () => ({ collab: undefined, kv: undefined, listed: () => undefined }) }), root); });
    expect(served.size).toBe(0);
  });
});
