// @vitest-environment happy-dom
// New cards from the session (Trail, Labs): Creative answers `work.cards.creative` with a session's cards as they are now: each
// lane's title and each card's words, in the order written, with an opaque id. Never who wrote a card, a vote, a count or the
// vote order, a reaction, or a card Builder wrote. Read without joining the session; the way back is read again by Creative's
// own rule, and only a session listed here answers. Off, nothing answers. The rooms are real (personal scope); the link is faked.
import { describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ link: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k === "link" ? mocks.link : Reflect.get(t, k)) }) };
});
import { createCollabRoom, parseWorkCards, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { cardIdOf, readSessionCards, sessionCards, useServeSessionCards } from "../src/cardsLink";
import { boardOf, roomOf, validItem, veil, type Item, type SessionInfo } from "../src/model";
import { toCanvas } from "../src/handoff";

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
const BACK = { session: "s1", title: "Spring launch", kind: "brainstorm" };
const LISTED: Record<string, SessionInfo> = { s1: { title: "Spring launch", kind: "brainstorm", by: ASHA, at: 1 } };

const card = (text: string, at: number, by = ASHA, lane = "ideas"): Item => ({ t: "card", text, lane, by, at, label: "idea" });
const ITEMS: { id: string; value: Item }[] = [
  { id: "c1", value: card("Launch on a Tuesday", 10) },
  { id: "c2", value: card("Free shipping week", 20, BEN) },
  { id: "c3", value: card("Go with the blue box", 30, BEN, "decided") },
  { id: "c4", value: { t: "card", text: "What changed in Shop\nNew: Coupon", lane: "ideas", at: 35, fromApp: { app: "builder", at: 35 } } },
  { id: "v:c2:u_asha", value: { t: "vote", card: "c2", by: ASHA, at: 40 } },
  { id: "v:c2:u_ben", value: { t: "vote", card: "c2", by: BEN, at: 41 } },
  { id: "r:c1:u_ben:love", value: { t: "react", card: "c1", kind: "love", by: BEN, at: 42 } },
  { id: "rules", value: { t: "rules", votes: 3, hidden: true, by: ASHA, at: 2 } },
  { id: "s:c1", value: { t: "stack", card: "c1", onto: "c2", by: ASHA, at: 43 } },
];

describe("sessionCards: what leaves Creative", () => {
  it("each lane's title and each card's words in the order written, with opaque ids; never people, votes, reactions or Builder's card", () => {
    const out = sessionCards("s1", "brainstorm", ITEMS, 99);
    expect(out).toEqual({
      lanes: [
        { title: "Ideas", cards: [{ id: cardIdOf("s1", "c1"), text: "Launch on a Tuesday" }, { id: cardIdOf("s1", "c2"), text: "Free shipping week" }] },
        { title: "Decided", cards: [{ id: cardIdOf("s1", "c3"), text: "Go with the blue box" }] },
      ],
      at: 99,
    });
    const json = JSON.stringify(out);
    for (const leak of ["Asha", "Ben", "u_", "vote", "love", "\"c1\"", "\"c2\"", "What changed", "idea\"", "Idea:", "2 votes"]) expect(json).not.toContain(leak);
    // The vote order never shapes it: c2 has the most votes and still comes after c1.
    expect(parseWorkCards(out)).toEqual(out);
  });

  it("is the same whether the votes are hidden or shown, and the ids are the ones Put on a board sends", () => {
    const shown = ITEMS.map((e) => (e.id === "rules" ? { ...e, value: { ...e.value, hidden: false } as Item } : e));
    expect(sessionCards("s1", "brainstorm", shown, 1)).toEqual(sessionCards("s1", "brainstorm", ITEMS, 1));
    const board = boardOf(ITEMS, "brainstorm", "u_asha");
    const sent = toCanvas(BACK as never, veil(board), true, "h1234567", 1, (e) => cardIdOf("s1", e)).handoff;
    expect(sent.cards).toEqual([[cardIdOf("s1", "c1"), cardIdOf("s1", "c2"), cardIdOf("s1", "c4")], [], [cardIdOf("s1", "c3")]]);
    expect(sent.cards?.map((g) => g.length)).toEqual(sent.groups.map((g) => g.items.length));
    // Without the lab, nothing new goes.
    expect("cards" in toCanvas(BACK as never, veil(board), true, "h1234567", 1).handoff).toBe(false);
  });

  it("a card with an unknown shape is left out, and an empty session is an empty answer", () => {
    expect(sessionCards("s1", "brainstorm", [{ id: "x", value: { t: "card", text: "", lane: "ideas", by: ASHA, at: 1 } }, { id: "y", value: { nope: 1 } }], 5)).toEqual({ lanes: [], at: 5 });
  });
});

describe("readSessionCards: reading without being seen", () => {
  const seeded = async () => {
    const f = fakeCollab(SCOPE);
    const r = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
    await r.batch(ITEMS.map((e) => ({ op: "set" as const, id: e.id, value: e.value, ifSeq: 0 })));
    r.close();
    f.opened.length = 0; f.closed.length = 0;
    return f;
  };

  it("opens the session's room with presence off, reads it, and closes it", async () => {
    const f = await seeded();
    const out = await readSessionCards(BACK, { collab: f.collab, listed: (s) => LISTED[s], now: () => 7 });
    expect(out?.lanes.map((l) => l.cards.map((c) => c.text))).toEqual([["Launch on a Tuesday", "Free shipping week"], ["Go with the blue box"]]);
    expect(f.opened).toEqual([{ name: roomOf("s1"), opts: expect.objectContaining({ presenceMs: 0 }) }]);
    expect(f.closed).toEqual([roomOf("s1")]);
  });

  it("uses the room a session screen already has open, and reads the lanes of the session's kind now", async () => {
    const f = await seeded();
    const out = await readSessionCards(BACK, { collab: f.collab, listed: () => ({ ...LISTED.s1, kind: "meeting" } as SessionInfo), openEntries: () => ITEMS.slice(0, 1) });
    // A lane the kind does not have shows in its first lane, as the session shows it.
    expect(out?.lanes).toEqual([{ title: "Agenda", cards: [{ id: cardIdOf("s1", "c1"), text: "Launch on a Tuesday" }] }]);
    expect(f.opened).toEqual([]);
  });

  it("checks the way back again: a bad one, or a session not listed in this workspace, answers nothing", async () => {
    const f = await seeded();
    const pane = { collab: f.collab, listed: (s: string) => LISTED[s] };
    for (const bad of [null, {}, { session: "../s1", title: "x", kind: "brainstorm" }, { session: "s1", title: "x", kind: "party" }, { session: "s1" }]) {
      expect(await readSessionCards(bad, pane)).toBeNull();
    }
    expect(await readSessionCards({ ...BACK, session: "s2" }, pane)).toBeNull();
    expect(await readSessionCards(BACK, { ...pane, collab: undefined })).toBeNull();
    expect(f.opened).toEqual([]);
  });
});

describe("serving the link", () => {
  it("only while the lab is on; the answer has no person, vote or Builder card in it", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const served = new Map<string, { onCall?: (name: string, args: unknown, from: { appId: string }) => unknown }>();
    mocks.link = { provide: (lid: string, opts: { onCall?: (name: string, args: unknown, from: { appId: string }) => unknown }) => { served.set(lid, opts); return { publish() {}, signal() {}, close: () => { served.delete(lid); } }; } };
    const f = fakeCollab(SCOPE);
    const r = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
    await r.batch(ITEMS.map((e) => ({ op: "set" as const, id: e.id, value: e.value, ifSeq: 0 })));
    r.close();
    const Serve = ({ on }: { on: boolean }) => { useServeSessionCards(on, () => ({ collab: f.collab, listed: (s) => LISTED[s] })); return null; };
    await act(async () => { render(h(Serve, { on: false }), root); });
    expect(served.has("work.cards.creative")).toBe(false);
    await act(async () => { render(h(Serve, { on: true }), root); });
    const p = served.get("work.cards.creative");
    const out = await p?.onCall?.("cards", { back: BACK }, { appId: "dev.mini.canvas" });
    expect((out as { lanes: unknown[] }).lanes).toHaveLength(2);
    expect(JSON.stringify(out)).not.toMatch(/Asha|Ben|u_|vote|love|What changed/);
    expect(await p?.onCall?.("cards", { back: { ...BACK, session: "s9" } }, { appId: "dev.mini.canvas" })).toBeNull();
    await act(async () => { render(h(Serve, { on: false }), root); });
    expect(served.has("work.cards.creative")).toBe(false);
    render(null, root);
    root.remove();
    mocks.link = undefined;
  });
});
