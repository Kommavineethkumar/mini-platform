// @vitest-environment happy-dom
// Live in the review too (Trail, Labs; src/feedbackLink.ts `readReviewLive`, served as `review-live`, work.feedback 1.11). Canvas
// and Builder ask, by the key Canvas sent a sketch for review with, how many people are in that review right now. Creative finds the
// session as Where this frame went's Open does (this device's record), counts only from a room a session screen here already has
// open, and only when that room's kept sketch carries the same key; with Builder's `session`, only when it is that session.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({ link: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k === "link" ? mocks.link : Reflect.get(t, k)) }) };
});
import { readReviewLive, useServeSessionFeedback } from "../src/feedbackLink";
import { SKETCH_ID, type ScreenWords, type SessionInfo } from "../src/model";
import { keepSketchReviewIn } from "../src/reviewFollows";
import { keepTalkIn, type LiveRoom } from "../src/talkAgain";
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
const SKETCH_KEY = "sk3tchK3yABCDEFG";
const OTHER_KEY = "0therK3yABCDEFGH";
const SCREEN: ScreenWords = [{ k: "heading", t: "Tally" }, { k: "button", t: "Add" }];
const LISTED: Record<string, SessionInfo> = {
  s1: { title: "Review: Tally idea", kind: "review", by: ASHA, at: 1 },
  s2: { title: "Review: Tally", kind: "review", by: ASHA, at: 2 },
};
const sketchOf = (key?: string) => ({ id: SKETCH_ID, value: { t: "sketch", from: "canvas", title: "Tally idea", screen: SCREEN, at: 3, ...(key ? { sketchKey: key } : {}) } });
type Peer = { id?: string; name?: string; session?: string; hue?: number };
const room = (peers: Peer[], o: { status?: string; key?: string | null } = {}): LiveRoom & { entries: () => { id: string; value: unknown }[] } => ({
  status: o.status ?? "live", presence: () => peers, scope: { self: ASHA },
  entries: () => (o.key === null ? [] : [sketchOf(o.key ?? SKETCH_KEY)]),
});

describe("readReviewLive: the review a sketch was sent to, found by its key", () => {
  it("answers the count of the sketch's review when it is open here, live and keeps the same key; that it cannot see otherwise", async () => {
    const kv = fakeKv();
    await keepSketchReviewIn(kv as never, SKETCH_KEY, "s1", 5);
    const pane = { kv: kv as never, listed: (s: string) => LISTED[s] };
    const open = room([{ id: BEN.id, name: BEN.name, session: "b1", hue: 3 }]);
    const at = (r: unknown) => (s: string) => (s === "s1" ? r as never : undefined);
    expect(await readReviewLive({ sketch: SKETCH_KEY }, pane, { room: at(open), hidden: () => false })).toEqual({ here: 2 });
    expect(await readReviewLive({ sketch: SKETCH_KEY }, pane, { room: at(open), hidden: () => true })).toEqual({ here: 1 });
    // Builder names the session its review row shows: counted only when it is the sketch's review.
    expect(await readReviewLive({ sketch: SKETCH_KEY, session: "s1" }, pane, { room: at(open), hidden: () => false })).toEqual({ here: 2 });
    expect(await readReviewLive({ sketch: SKETCH_KEY, session: "s2" }, pane, { room: () => open, hidden: () => false })).toEqual({});
    // Not open here, or not live: Creative cannot see who is there.
    expect(await readReviewLive({ sketch: SKETCH_KEY }, pane, { room: () => undefined })).toEqual({});
    expect(await readReviewLive({ sketch: SKETCH_KEY }, pane, { room: at(room([{ id: BEN.id }], { status: "offline" })) })).toEqual({});
    // The open room's kept sketch has another key, or none: the key alone reaches nothing else.
    expect(await readReviewLive({ sketch: SKETCH_KEY }, pane, { room: at(room([{ id: BEN.id }], { key: OTHER_KEY })) })).toEqual({});
    expect(await readReviewLive({ sketch: SKETCH_KEY }, pane, { room: at(room([{ id: BEN.id }], { key: null })) })).toEqual({});
    expect(await readReviewLive({ sketch: SKETCH_KEY }, pane, { room: at({ status: "live", presence: () => [{ id: BEN.id }], scope: { self: ASHA } }) })).toEqual({});
    // A key this device sent nothing with, or a session no longer listed here.
    expect(await readReviewLive({ sketch: OTHER_KEY }, pane, { room: () => open })).toEqual({});
    expect(await readReviewLive({ sketch: SKETCH_KEY }, { ...pane, listed: () => undefined }, { room: at(open) })).toEqual({});
    // Nothing to read at all: it cannot tell.
    expect(await readReviewLive({ sketch: SKETCH_KEY }, { kv: undefined, listed: (s) => LISTED[s] })).toBeNull();
  });

  it("is the sketch's review, not a talk: a talk's key finds nothing here", async () => {
    const kv = fakeKv();
    await keepTalkIn(kv as never, SKETCH_KEY, "s1", 5);
    expect(await readReviewLive({ sketch: SKETCH_KEY }, { kv: kv as never, listed: (s) => LISTED[s] }, { room: () => room([{ id: BEN.id }]) })).toEqual({});
  });
});

describe("work.feedback.creative answers `review-live` (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => { render(null, root); mocks.link = undefined; });
  type Served = { features?: string[]; onCall?: (name: string, args: unknown, from: { appId: string }) => unknown };
  const Serve = ({ on, pane }: { on: boolean; pane: Parameters<typeof useServeSessionFeedback>[1] }) => { useServeSessionFeedback(on, pane); return null; };

  it("says `review-live` and answers a count alone, from the review room open here, with nothing about the people", async () => {
    const served = new Map<string, Served>();
    mocks.link = { provide: (id: string, opts: Served) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; } };
    const kv = fakeKv();
    await keepSketchReviewIn(kv as never, SKETCH_KEY, "s1", 5);
    const opened = vi.fn();
    const drop = keepOpenRoom("s1", room([{ id: BEN.id, name: BEN.name, session: "b1", hue: 3 }]) as never);
    await act(async () => { render(h(Serve, { on: true, pane: () => ({ collab: { room: opened } as never, kv: kv as never, listed: (s: string) => LISTED[s] }) }), root); });
    const link = served.get("work.feedback.creative");
    expect(link?.features).toContain("review-live");
    const call = (args: unknown) => link?.onCall?.("review-live", args, { appId: "dev.mini.canvas" });
    const out = await call({ sketch: SKETCH_KEY });
    expect(out).toEqual({ ok: true, here: 2 });
    expect(await call({ sketch: SKETCH_KEY, session: "s1" })).toEqual({ ok: true, here: 2 });
    expect(await call({ sketch: SKETCH_KEY, session: "s2" })).toEqual({ ok: true });
    expect(await call({ sketch: OTHER_KEY })).toEqual({ ok: true });
    expect(await call({ key: SKETCH_KEY })).toEqual({ ok: false });
    // The talk's call does not answer for a sketch's key.
    expect(await link?.onCall?.("talk-live", { key: SKETCH_KEY }, { appId: "dev.mini.canvas" })).toEqual({ ok: true });
    const json = JSON.stringify(out);
    for (const leak of ["Asha", "Ben", "u_", "b1", "hue", "s1", "Tally"]) expect(json).not.toContain(leak);
    drop();
    // The session's screen closed here: Creative can no longer see who is there, and never opened a room to look.
    expect(await call({ sketch: SKETCH_KEY })).toEqual({ ok: true });
    expect(opened).not.toHaveBeenCalled();
  });
});
