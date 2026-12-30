// @vitest-environment happy-dom
// Live windows (Labs): Creative answers `work.glance.creative` with a session as a small window shows it: each lane's title and
// how many cards it holds, the newest few cards' words under an opaque id, and who is there only when a session screen here has
// the room open. Never a name, a vote, a reaction or a card an app wrote. Watching keeps a room open, read with presence off,
// and publishes each change; the watch runs out by itself. Off, nothing answers. The rooms are real (personal scope).
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ link: undefined as unknown, note: undefined as unknown, told: [] as ((e: unknown) => void)[] }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k === "link" ? mocks.link
    : k === "on" ? (_: string, cb: (e: unknown) => void) => { mocks.told.push(cb); return () => { mocks.told = mocks.told.filter((x) => x !== cb); }; }
    : k === "kv" ? { get: async () => mocks.note } : Reflect.get(t, k)) }) };
});
import { createCollabRoom, parseGlanceState, parseWorkGlance, WORK_GLANCE_WATCH_MS, type CollabHost, type CollabRoomOptions, type MiniCollab, type MiniLink, type ProvideOptions } from "@mini/sdk";
import { BOX_KEY } from "../src/box";
import { cardIdOf } from "../src/cardsLink";
import { GlanceServer, liveWindowLab, sessionGlance, useServeSessionGlance } from "../src/glanceLink";
import { roomOf, validItem, type Item, type SessionInfo } from "../src/model";
import { keepOpenRoom } from "../src/trail";

/** The value, or a thrown error when it is missing (tests only). */
function must<T>(v: T | null | undefined): T {
  if (v == null) throw new Error("missing");
  return v;
}

function fakeCollab(scope: CollabScope) {
  const store = new Map<string, unknown>();
  const kv = { async get(k: string) { return store.get(k); }, async set(k: string, v: unknown) { store.set(k, v); }, async delete(k: string) { store.delete(k); }, async list() { return [...store.keys()]; } };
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
const LISTED: Record<string, SessionInfo> = { s1: { title: "Spring launch", kind: "brainstorm", by: ASHA, at: 1 } };
const card = (text: string, at: number, by = ASHA, lane = "ideas"): Item => ({ t: "card", text, lane, by, at, label: "idea" });
const ITEMS: { id: string; value: Item }[] = [
  { id: "c1", value: card("Launch on a Tuesday", 10) },
  { id: "c2", value: card("Free shipping week", 20, BEN) },
  { id: "c3", value: card("Go with the blue box", 30, BEN, "decided") },
  { id: "c4", value: { t: "card", text: "What changed in Shop", lane: "ideas", at: 35, fromApp: { app: "builder", at: 35 } } },
  { id: "v:c2:u_asha", value: { t: "vote", card: "c2", by: ASHA, at: 40 } },
  { id: "r:c1:u_ben:love", value: { t: "react", card: "c1", kind: "love", by: BEN, at: 42 } },
];

const seeded = async (items = ITEMS) => {
  const f = fakeCollab(SCOPE);
  const r = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
  await r.batch(items.map((e) => ({ op: "set" as const, id: e.id, value: e.value, ifSeq: 0 })));
  r.close();
  f.opened.length = 0; f.closed.length = 0;
  return f;
};

function fakeLink() {
  const served = new Map<string, { opts: ProvideOptions; published: unknown[]; closed: boolean }>();
  const link: Pick<MiniLink, "provide"> = {
    provide: (id, opts) => {
      const s = { opts, published: [] as unknown[], closed: false };
      served.set(id, s);
      return { publish: (d) => { s.published.push(d); }, signal() {}, close: () => { s.closed = true; served.delete(id); } };
    },
  };
  const call = (name: string, args: unknown) => served.get("work.glance.creative")?.opts.onCall?.(name, args, { appId: "dev.mini.notes" });
  return { link, served, call };
}

afterEach(() => { vi.useRealTimers(); });

describe("sessionGlance: what leaves Creative", () => {
  it("every lane of the kind with its count, the newest words with opaque ids; never people, votes, reactions or an app's card", () => {
    const g = sessionGlance("s1", must(LISTED.s1), ITEMS, null, 99);
    expect(g).toEqual({
      session: "s1", title: "Spring launch", kind: "brainstorm", cards: 3,
      lanes: [{ title: "Ideas", count: 2 }, { title: "Shortlist", count: 0 }, { title: "Decided", count: 1 }],
      latest: [
        { id: cardIdOf("s1", "c1"), text: "Launch on a Tuesday", lane: 0 },
        { id: cardIdOf("s1", "c2"), text: "Free shipping week", lane: 0 },
        { id: cardIdOf("s1", "c3"), text: "Go with the blue box", lane: 2 },
      ],
      last: 30, at: 99,
    });
    const json = JSON.stringify(g);
    for (const leak of ["Asha", "Ben", "u_", "vote", "love", "What changed", "\"c1\""]) expect(json).not.toContain(leak);
    expect(parseWorkGlance(g)).toEqual(g);
  });

  it("who is there, from presence, without the person looking; nothing when nobody else is", () => {
    const peers = [{ id: "u_asha", hue: 2 }, { id: "u_ben", hue: 5 }, { id: "u_ben", hue: 5 }, { session: "x9", hue: 12 }];
    expect(sessionGlance("s1", must(LISTED.s1), ITEMS, { peers, self: "u_asha" }, 1)?.here).toEqual({ count: 2, hues: [5, 4] });
    expect(sessionGlance("s1", must(LISTED.s1), ITEMS, { peers: [{ id: "u_asha", hue: 2 }], self: "u_asha" }, 1)).not.toHaveProperty("here");
  });
});

describe("GlanceServer", () => {
  it("a glance opens the room with presence off, reads it and closes it; a session not listed here is nothing", async () => {
    const f = await seeded();
    const l = fakeLink();
    const server = new GlanceServer(() => ({ collab: f.collab, listed: (s) => LISTED[s], now: () => 7 }), l.link);
    expect(l.served.get("work.glance.creative")?.opts.features).toEqual(["watch"]);
    expect(await l.call("glance", { session: "s1" })).toMatchObject({ session: "s1", cards: 3, at: 7 });
    expect(f.opened).toEqual([{ name: roomOf("s1"), opts: expect.objectContaining({ presenceMs: 0 }) }]);
    expect(f.closed).toEqual([roomOf("s1")]);
    expect(await l.call("glance", { session: "s9" })).toBeNull();
    expect(await l.call("watch", { sessions: ["s9"] })).toEqual({ ok: true });
    expect(f.opened).toHaveLength(1);
    server.close();
    expect(l.served.size).toBe(0);
  });

  it("a watch keeps the room open with presence off, publishes each new card, and lets go when nobody renews it", async () => {
    const f = await seeded();
    const l = fakeLink();
    let now = 1000;
    const server = new GlanceServer(() => ({ collab: f.collab, listed: (s) => LISTED[s], now: () => now }), l.link);
    expect(await l.call("watch", { sessions: ["s1"] })).toEqual({ ok: true });
    await vi.waitFor(() => expect(l.served.get("work.glance.creative")?.published.length).toBeGreaterThan(0));
    const first = parseGlanceState(l.served.get("work.glance.creative")?.published.at(-1));
    expect(first?.[0]).toMatchObject({ session: "s1", cards: 3 });
    expect(f.opened.at(-1)?.opts).toMatchObject({ presenceMs: 0 });
    // A card arrives in the session (here written through the watched room itself, as the room's change would land): the
    // watcher hears it and publishes again.
    const watched = must((server as unknown as { watched: Map<string, { room: { batch: (ops: unknown[]) => Promise<unknown> } }> }).watched.get("s1")).room;
    await watched.batch([{ op: "set", id: "c5", value: card("Ship a sample", 50), ifSeq: 0 }]);
    await vi.waitFor(() => {
      const list = parseGlanceState(l.served.get("work.glance.creative")?.published.at(-1));
      expect(list?.[0]?.cards).toBe(4);
      expect(list?.[0]?.latest.at(-1)?.text).toBe("Ship a sample");
    });
    const opened = f.closed.length;
    // Nobody renews the watch: the next sweep closes the room.
    now += WORK_GLANCE_WATCH_MS + 1;
    (server as unknown as { tick(): void }).tick();
    expect(f.closed.length).toBe(opened + 1);
    expect(server.glances()).toEqual([]);
    server.close();
  });

  it("a card that the Agent or the widget adds lands in the window, though no screen here has the session", async () => {
    const f = await seeded(), l = fakeLink();
    const server = new GlanceServer(() => ({ collab: f.collab, listed: (s) => LISTED[s] }), l.link);
    const last = () => parseGlanceState(l.served.get("work.glance.creative")?.published.at(-1))?.[0]?.cards;
    await l.call("watch", { sessions: ["s1"] });
    await vi.waitFor(() => expect(last()).toBe(3));
    mocks.note = { at: Date.now(), writes: [{ room: roomOf("s1"), id: "w1", value: card("A green door", 60) }] };
    for (const cb of mocks.told) cb({ key: BOX_KEY });
    await vi.waitFor(() => expect(last()).toBe(4));
    server.close();
    expect(mocks.told).toEqual([]);
  });

  it("a session open on a screen here is read from that room, with who is there", async () => {
    const f = await seeded();
    const room = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem });
    const fake = { get status() { return room.status; }, entries: () => room.entries(), presence: () => [{ id: "u_ben", hue: 3 }], scope: { ...room.scope, self: { id: "u_asha" } } } as never;
    const done = keepOpenRoom("s1", fake);
    const l = fakeLink();
    f.opened.length = 0;
    const server = new GlanceServer(() => ({ collab: f.collab, listed: (s) => LISTED[s] }), l.link);
    expect(await l.call("glance", { session: "s1" })).toMatchObject({ here: { count: 1, hues: [3] } });
    expect(f.opened).toEqual([]);
    server.close();
    done();
    room.close();
  });
});

describe("the Labs switch", () => {
  it("is on only when the setting is exactly true", () => {
    expect(liveWindowLab({ labsLiveWindow: true })).toBe(true);
    for (const v of [undefined, false, "true", 1]) expect(liveWindowLab({ labsLiveWindow: v })).toBe(false);
    expect(liveWindowLab(null)).toBe(false);
  });

  it("serves the link only while it is on", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const l = fakeLink();
    mocks.link = l.link;
    const f = await seeded();
    const Serve = ({ on }: { on: boolean }) => { useServeSessionGlance(on, () => ({ collab: f.collab, listed: (s) => LISTED[s] })); return null; };
    await act(async () => { render(h(Serve, { on: false }), root); });
    expect(l.served.has("work.glance.creative")).toBe(false);
    await act(async () => { render(h(Serve, { on: true }), root); });
    expect(l.served.has("work.glance.creative")).toBe(true);
    await act(async () => { render(h(Serve, { on: false }), root); });
    expect(l.served.has("work.glance.creative")).toBe(false);
    render(null, root);
    root.remove();
    mocks.link = undefined;
  });
});
