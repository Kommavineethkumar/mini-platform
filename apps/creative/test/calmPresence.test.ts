// The board's calm view of presence: who is here without every pointer move (calmPresence.ts).
import { describe, expect, it, vi } from "vitest";
import { calmPresence, keepOffBoard, peerKey, rawRoom, sameMapOr } from "../src/calmPresence";

type Peer = { id: string; name: string; role: string; hue: number; session: string; at: number; cursor?: { x: number; y: number }; live?: Record<string, unknown> };

function room(start: Peer[]) {
  let peers = start;
  const subs = new Set<(e: unknown) => void>();
  const r = {
    status: "live",
    marker: { here: true },
    presence: () => peers,
    freshPresence: () => peers.slice(0, 1),
    arrangement: () => ({ a: 1 }),
    subscribe: vi.fn((type: string, cb: (e: unknown) => void) => {
      if (type === "presence") subs.add(cb);
      return () => { subs.delete(cb); };
    }),
  };
  return {
    r,
    listeners: () => subs.size,
    set(next: Peer[], e: unknown = { peers: next, joined: [], left: [] }) { peers = next; for (const cb of [...subs]) cb(e); },
  };
}

const ana: Peer = { id: "a", name: "Ana", role: "member", hue: 1, session: "s1", at: 1, cursor: { x: 0, y: 0 } };
const ben: Peer = { id: "b", name: "Ben", role: "member", hue: 2, session: "s2", at: 1 };

describe("calmPresence", () => {
  it("hands on nothing when only a pointer or a heartbeat moved, and keeps each person the same object", () => {
    const x = room([ana, ben]);
    const view = calmPresence(x.r);
    const heard = vi.fn();
    view.subscribe("presence", heard);
    const first = view.presence();
    x.set([{ ...ana, at: 2, cursor: { x: 40, y: 9 } }, { ...ben, at: 3 }]);
    expect(heard).not.toHaveBeenCalled();
    expect(view.presence()).toBe(first);
    expect(view.presence()[0]).toBe(ana);
  });

  it("hands on a join, a leave, a new name and, at the signals level, what someone shares under live", () => {
    const x = room([ana]);
    const view = calmPresence(x.r, "signals");
    const heard = vi.fn();
    view.subscribe("presence", heard);
    x.set([ana, ben], { peers: [ana, ben], joined: [ben], left: [] });
    expect(heard).toHaveBeenLastCalledWith({ peers: [ana, ben], joined: [ben], left: [] });
    const waved = { ...ben, live: { "mini.live": { reaction: { kind: "agree", at: 5 } } } };
    x.set([ana, waved]);
    expect(heard).toHaveBeenCalledTimes(2);
    expect(view.presence()[1]).toBe(waved);
    const renamed = { ...ana, name: "Ana R" };
    x.set([renamed, waved]);
    expect(heard).toHaveBeenCalledTimes(3);
    x.set([renamed], { peers: [renamed], joined: [], left: [waved] });
    expect(heard).toHaveBeenCalledTimes(4);
    expect(view.presence()).toEqual([renamed]);
  });

  it("at the people level leaves reactions and hands to the live session, so the board is not drawn again", () => {
    const x = room([ana, ben]);
    const people = calmPresence(x.r, "people");
    const signals = calmPresence(x.r, "signals");
    const board = vi.fn(), live = vi.fn();
    people.subscribe("presence", board);
    signals.subscribe("presence", live);
    x.set([ana, { ...ben, live: { "mini.live": { hand: 9 } } }]);
    expect(live).toHaveBeenCalledOnce();
    expect(board).not.toHaveBeenCalled();
    expect(people.presence()[1]).toBe(ben);
  });

  it("at the people level still hands on other live keys, unless they are kept off the board", () => {
    const x = room([ana, ben]);
    const people = calmPresence(x.r, "people");
    const board = vi.fn();
    people.subscribe("presence", board);
    const away = { ...ben, live: { "mini.live": { hand: 9 }, "creative.away": { since: 3 } } };
    x.set([ana, away]);
    expect(board).toHaveBeenCalledOnce();
    expect(people.presence()[1]).toBe(away);
    keepOffBoard("test.often");
    x.set([ana, { ...away, live: { ...away.live, "test.often": { n: 1 } } }]);
    x.set([ana, { ...away, live: { ...away.live, "test.often": { n: 2 } } }]);
    expect(board).toHaveBeenCalledOnce();
    expect(people.presence()[1]).toBe(away);
  });

  it("reads nested values in full, in any key order", () => {
    const one = { ...ben, live: { k: { a: 1, b: 2 } } };
    const two = { ...ben, live: { k: { b: 2, a: 1 } } };
    const three = { ...ben, live: { k: { a: 1, b: 3 } } };
    expect(peerKey(one)).toBe(peerKey(two));
    expect(peerKey(one)).not.toBe(peerKey(three));
    expect(peerKey({ ...ana, cursor: { x: 1, y: 1 }, at: 9 })).toBe(peerKey(ana));
  });

  it("is the room in every other way, one view per room and level, and leads back to the room", () => {
    const x = room([ana]);
    const view = calmPresence(x.r);
    expect(calmPresence(x.r)).toBe(view);
    expect(calmPresence(view)).toBe(view);
    expect(calmPresence(x.r, "people")).not.toBe(view);
    expect(rawRoom(view)).toBe(x.r);
    expect(rawRoom(x.r)).toBe(x.r);
    expect(view.status).toBe("live");
    expect((view as typeof x.r).marker).toBe(x.r.marker);
    expect((view as typeof x.r).arrangement()).toEqual({ a: 1 });
    expect((view as typeof x.r).arrangement).toBe((view as typeof x.r).arrangement);
    const other = vi.fn();
    view.subscribe("change", other);
    expect(x.r.subscribe).toHaveBeenCalledWith("change", other);
  });

  it("listens to the room once, and stops when nobody listens", () => {
    const x = room([ana]);
    const view = calmPresence(x.r, "people");
    const offA = view.subscribe("presence", () => {});
    const offB = view.subscribe("presence", () => {});
    expect(x.listeners()).toBe(1);
    offA();
    expect(x.listeners()).toBe(1);
    offB();
    expect(x.listeners()).toBe(0);
  });

  it("gives fresh presence the same objects", () => {
    const x = room([ana, ben]);
    const view = calmPresence(x.r);
    view.presence();
    expect(view.freshPresence?.()[0]).toBe(ana);
  });
});

describe("sameMapOr", () => {
  it("keeps the old map when nothing in it changed", () => {
    const a = new Map([["Ana", 1]]);
    expect(sameMapOr(a, new Map([["Ana", 1]]))).toBe(a);
    const b = new Map([["Ana", 2]]);
    expect(sameMapOr(a, b)).toBe(b);
    expect(sameMapOr(null, b)).toBe(b);
  });
});
