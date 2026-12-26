// @vitest-environment happy-dom
// How the talk is going (Trail, Labs; src/talkAgain.ts `talkProgress`, src/feedbackLink.ts `readTalkStatus`). Canvas asks, by the
// key of a "Talk it over", whether that talk's session was started here and is still listed, and how its cards about a part are
// going: counts only, never words, names, ids or votes. Read without joining the session. The rooms are real (personal scope);
// the link is faked.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ link: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k === "link" ? mocks.link : Reflect.get(t, k)) }) };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { readTalkStatus, useServeSessionFeedback } from "../src/feedbackLink";
import { roomOf, validItem, type Item, type SessionInfo } from "../src/model";
import { DONE_LANE, keepTalkIn, talkProgress } from "../src/talkAgain";
import { keepOpenRoom } from "../src/trail";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
function fakeCollab(scope: CollabScope) {
  const kv = fakeKv();
  const opened: { name: string; opts: CollabRoomOptions<unknown> }[] = [];
  const closed: string[] = [];
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.creative" };
  const collab: MiniCollab = {
    scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(),
    room: (async (name: string, opts: CollabRoomOptions<unknown> = {}) => {
      opened.push({ name, opts });
      const r = await createCollabRoom(host, name, opts);
      const close = r.close.bind(r);
      r.close = () => { closed.push(name); close(); };
      return r;
    }) as MiniCollab["room"],
  };
  return { collab, opened, closed };
}
const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });
const ASHA = { id: "u_asha", name: "Asha Rao" };
const BEN = { id: "u_ben", name: "Ben Ito" };
const KEY = "abcdefgh12345678";
const about = (t: string) => ({ k: "field" as const, t });
const card = (text: string, lane: string, o: Partial<Extract<Item, { t: "card" }>> = {}): Item => ({ t: "card", text, lane, by: ASHA, at: 10, ...o });
/** A talk's session: three cards about a part (one moved to Works well, one marked Changed in Builder), a remark, an app's card, a vote. */
const ITEMS: { id: string; value: Item }[] = [
  { id: "c1", value: card("Not in this frame now: the field “Due date”", "change", { about: about("Due date") }) },
  { id: "c2", value: card("Sketch said “Log in”, this frame says “Sign in”", "good", { about: { k: "button", t: "Sign in" }, by: BEN }) },
  { id: "c3", value: card("Only in this frame: the button “Export”", "question", { about: { k: "button", t: "Export" }, changed: { at: 20 } }) },
  { id: "c4", value: card("Looks calm overall", "good") },
  { id: "c5", value: { t: "card", text: "What changed in Tally", lane: "change", at: 30, fromApp: { app: "builder", at: 30 } } as Item },
  { id: "v:c1:u_ben", value: { t: "vote", card: "c1", by: BEN, at: 31 } },
];
const LISTED: Record<string, SessionInfo> = { s1: { title: "Review: Tally", kind: "review", by: ASHA, at: 1 } };

describe("talkProgress: the cards about a part, and how many are done", () => {
  it("counts people's cards about a part; done is in the kind's settled lane or marked Changed in Builder", () => {
    expect(talkProgress("review", ITEMS)).toEqual({ cards: 3, done: 2 });
    expect(DONE_LANE).toEqual({ review: "good", build: "done", brainstorm: "decided", meeting: null });
  });

  it("follows the session's kind: a lane the kind lacks shows in its first lane, and a meeting has only the mark", () => {
    const build = [{ id: "c1", value: card("A", "done", { about: about("A") }) }, { id: "c2", value: card("B", "todo", { about: about("B") }) }];
    expect(talkProgress("build", build)).toEqual({ cards: 2, done: 1 });
    expect(talkProgress("meeting", ITEMS)).toEqual({ cards: 3, done: 1 });
    // Counted where the card shows: a build's first lane is To build, a review's is Works well.
    expect(talkProgress("build", [{ id: "c1", value: card("A", "elsewhere", { about: about("A") }) }])).toEqual({ cards: 1, done: 0 });
    expect(talkProgress("review", [{ id: "c1", value: card("A", "elsewhere", { about: about("A") }) }])).toEqual({ cards: 1, done: 1 });
  });

  it("leaves out what is not a valid card, and an empty session is none of none", () => {
    expect(talkProgress("review", [{ id: "c1", value: { t: "card", text: "", lane: "good", by: ASHA, at: 1, about: about("A") } }, { id: "x", value: 3 }])).toEqual({ cards: 0, done: 0 });
    expect(talkProgress("review", [])).toEqual({ cards: 0, done: 0 });
  });
});

describe("readTalkStatus: how the talk is going, read without being seen", () => {
  const seed = async (f: ReturnType<typeof fakeCollab>) => {
    const r = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
    await r.batch(ITEMS.map((e) => ({ op: "set" as const, id: e.id, value: e.value, ifSeq: 0 })));
    r.close();
    f.opened.length = 0; f.closed.length = 0;
  };

  it("started: opens the session's room with presence off, counts, closes it; counts only", async () => {
    const f = fakeCollab(SCOPE);
    await seed(f);
    const kv = fakeKv();
    await keepTalkIn(kv as never, KEY, "s1", 5);
    const out = await readTalkStatus(KEY, { collab: f.collab, kv: kv as never, listed: (s) => LISTED[s] });
    expect(out).toEqual({ started: true, cards: 3, done: 2 });
    expect(f.opened).toEqual([{ name: roomOf("s1"), opts: expect.objectContaining({ presenceMs: 0 }) }]);
    expect(f.closed).toEqual([roomOf("s1")]);
    const json = JSON.stringify(out);
    for (const leak of ["Asha", "Ben", "u_", "s1", "Due date", "Tally", "c1"]) expect(json).not.toContain(leak);
  });

  it("uses the room a session screen already has open, without opening another", async () => {
    const f = fakeCollab(SCOPE);
    const kv = fakeKv();
    await keepTalkIn(kv as never, KEY, "s1", 5);
    const out = await readTalkStatus(KEY, { collab: f.collab, kv: kv as never, listed: (s) => LISTED[s], openEntries: () => ITEMS.slice(0, 2) });
    expect(out).toEqual({ started: true, cards: 2, done: 1 });
    expect(f.opened).toEqual([]);
  });

  it("not started: no session for the key here, an unknown key, or a session no longer listed (deleted, another workspace)", async () => {
    const f = fakeCollab(SCOPE);
    const kv = fakeKv();
    const pane = { collab: f.collab, kv: kv as never, listed: (s: string) => LISTED[s] };
    expect(await readTalkStatus(KEY, pane)).toEqual({ started: false });
    await keepTalkIn(kv as never, KEY, "s1", 5);
    expect(await readTalkStatus("ZZZZZZZZZZZZZZZZ", pane)).toEqual({ started: false });
    expect(await readTalkStatus(KEY, { ...pane, listed: () => undefined })).toEqual({ started: false });
    expect(f.opened).toEqual([]);
  });

  it("started but unreadable: no counts rather than wrong ones; no device record to read: cannot tell", async () => {
    const kv = fakeKv();
    await keepTalkIn(kv as never, KEY, "s1", 5);
    const broken = { scope: () => SCOPE, onScope: () => () => {}, setMode: vi.fn(), room: async () => { throw new Error("offline"); } } as unknown as MiniCollab;
    expect(await readTalkStatus(KEY, { collab: broken, kv: kv as never, listed: (s) => LISTED[s] })).toEqual({ started: true });
    expect(await readTalkStatus(KEY, { collab: undefined, kv: kv as never, listed: (s) => LISTED[s] })).toEqual({ started: true });
    expect(await readTalkStatus(KEY, { collab: undefined, kv: undefined, listed: (s) => LISTED[s] })).toBeNull();
  });
});

describe("work.feedback.creative answers `talk` (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => { render(null, root); mocks.link = undefined; });
  type Served = { features?: string[]; onCall?: (name: string, args: unknown, from: { appId: string }) => unknown };
  function fakeLink() {
    const served = new Map<string, Served>();
    return { served, link: { provide: (id: string, opts: Served) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; } } };
  }
  const Serve = ({ on, pane }: { on: boolean; pane: Parameters<typeof useServeSessionFeedback>[1] }) => { useServeSessionFeedback(on, pane); return null; };

  it("says it has `talk` and answers counts for a session open here, not started for one it does not know", async () => {
    const l = fakeLink();
    mocks.link = l.link;
    const f = fakeCollab(SCOPE);
    const kv = fakeKv();
    await keepTalkIn(kv as never, KEY, "s1", 5);
    const open = { status: "live", presence: () => [], scope: { self: null }, entries: () => ITEMS };
    const drop = keepOpenRoom("s1", open as never);
    await act(async () => { render(h(Serve, { on: true, pane: () => ({ collab: f.collab, kv: kv as never, listed: (s: string) => LISTED[s] }) }), root); });
    const served = l.served.get("work.feedback.creative");
    expect(served?.features).toContain("talk");
    const call = (args: unknown) => served?.onCall?.("talk", args, { appId: "dev.mini.canvas" });
    expect(await call({ key: KEY })).toEqual({ ok: true, started: true, cards: 3, done: 2 });
    expect(await call({ key: "ZZZZZZZZZZZZZZZZ" })).toEqual({ ok: true, started: false });
    expect(await call({ key: KEY, board: "b" })).toEqual({ ok: false });
    expect(f.opened).toEqual([]);
    drop();
  });

  it("with the lab off, nothing answers", async () => {
    const l = fakeLink();
    mocks.link = l.link;
    await act(async () => { render(h(Serve, { on: false, pane: () => ({ collab: undefined, kv: undefined, listed: () => undefined }) }), root); });
    expect(l.served.size).toBe(0);
  });
});

describe("the talk in Where this app is (1.8, `talk-back`): the session's way back, only when asked", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => { render(null, root); mocks.link = undefined; });
  type Served = { features?: string[]; onCall?: (name: string, args: unknown, from: { appId: string }) => unknown };
  const Serve = ({ pane }: { pane: Parameters<typeof useServeSessionFeedback>[1] }) => { useServeSessionFeedback(true, pane); return null; };

  it("readTalkStatus says the way back of a started talk as Creative's own rule reads it, and nothing for one never started", async () => {
    const kv = fakeKv();
    await keepTalkIn(kv as never, KEY, "s1", 5);
    const pane = { collab: undefined, kv: kv as never, listed: (s: string) => LISTED[s], openEntries: () => ITEMS };
    expect(await readTalkStatus(KEY, pane, { back: true })).toEqual({ started: true, cards: 3, done: 2, back: { session: "s1", title: "Review: Tally", kind: "review" } });
    expect(await readTalkStatus(KEY, pane)).toEqual({ started: true, cards: 3, done: 2 });
    expect(await readTalkStatus("ZZZZZZZZZZZZZZZZ", pane, { back: true })).toEqual({ started: false });
    // Unreadable counts still say the way back: the talk is there, only its cards could not be read.
    expect(await readTalkStatus(KEY, { ...pane, openEntries: undefined }, { back: true })).toEqual({ started: true, back: { session: "s1", title: "Review: Tally", kind: "review" } });
  });

  it("says `talk-back`, answers the way back to Builder's ask and counts alone to Canvas's, nothing about people", async () => {
    const served = new Map<string, Served>();
    mocks.link = { provide: (id: string, opts: Served) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; } };
    const kv = fakeKv();
    await keepTalkIn(kv as never, KEY, "s1", 5);
    const drop = keepOpenRoom("s1", { status: "live", presence: () => [], scope: { self: null }, entries: () => ITEMS } as never);
    await act(async () => { render(h(Serve, { pane: () => ({ collab: undefined, kv: kv as never, listed: (s: string) => LISTED[s] }) }), root); });
    const link = served.get("work.feedback.creative");
    expect(link?.features).toEqual(["answered", "update", "ask", "screen", "made", "talk", "talk-back", "talk-live", "review-live"]);
    const call = (args: unknown) => link?.onCall?.("talk", args, { appId: "dev.mini.builder" });
    const withBack = await call({ key: KEY, back: true });
    expect(withBack).toEqual({ ok: true, started: true, cards: 3, done: 2, back: { session: "s1", title: "Review: Tally", kind: "review" } });
    expect(await call({ key: KEY })).toEqual({ ok: true, started: true, cards: 3, done: 2 });
    expect(await call({ key: KEY, back: "yes" })).toEqual({ ok: false });
    const json = JSON.stringify(withBack);
    for (const leak of ["Asha", "Ben", "u_", "Due date", "c1"]) expect(json).not.toContain(leak);
    drop();
  });
});
