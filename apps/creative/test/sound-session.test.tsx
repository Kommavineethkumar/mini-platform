// @vitest-environment happy-dom
// Sound for live moments (Labs): the session's hook hears the room, not this person, and nothing that was already true
// when the board opened.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabPeerLike, LiveSessionLike, LiveSnapshotLike } from "@mini/kit";
import type { Board } from "../src/model";

const fx = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return { ...sdk, mini: { get settings() { return fx.settings; }, on: () => () => {} } };
});
const cues = vi.hoisted(() => [] as { moment: string; opts: Record<string, unknown> }[]);
vi.mock("../src/sound", async (original) => {
  const real = await original<typeof import("../src/sound")>();
  return { ...real, cue: (moment: string, opts: Record<string, unknown> = {}) => { if (!opts.mine) cues.push({ moment, opts }); return true; } };
});

import { laneSpot, SETTLE_MS, useSessionSound, voiceOf, type SessionSoundProps } from "../src/useSound";

const peer = (id: string, hue: number): CollabPeerLike => ({ id, name: id, role: "editor", hue });
const board = (ids: Record<string, string[]>): Board => ({
  cards: Object.values(ids).flat().length, votes: 0,
  lanes: Object.entries(ids).map(([lane, cards]) => ({
    lane: { id: lane, title: lane } as Board["lanes"][number]["lane"],
    cards: cards.map((id) => ({ id, votes: 0, mine: false, voters: [], card: { t: "card", text: id, lane, by: { id: id.startsWith("b") ? "ben" : "me", name: "x" }, at: 1 } })),
  })),
});

function fakeLive(first: Partial<LiveSnapshotLike>) {
  let snap: LiveSnapshotLike = {
    state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Me", hand: false, host: true },
    hostHere: true, canStart: true, canControl: true, canTakeOver: false, ...first,
  };
  const subs = new Set<() => void>();
  const live = { snapshot: () => snap, subscribe: (cb: () => void) => { subs.add(cb); return () => subs.delete(cb); } } as unknown as LiveSessionLike;
  return { live, set(next: Partial<LiveSnapshotLike>) { snap = { ...snap, ...next }; for (const cb of subs) cb(); } };
}

function Probe(p: SessionSoundProps) { useSessionSound(p); return null; }

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); cues.length = 0; vi.useFakeTimers(); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); fx.settings = {}; vi.useRealTimers(); });

const base = (over: Partial<SessionSoundProps> = {}): SessionSoundProps => ({
  kind: "brainstorm", meId: "me", peers: [peer("me", 0)], board: board({ ideas: ["m1"], keep: [] }), arrived: new Set(), hidden: true,
  roundLive: false, live: null, ready: true, ...over,
});

describe("session sound", () => {
  it("plays nothing while the switch is off", async () => {
    const { live, set } = fakeLive({});
    await act(() => render(<Probe {...base({ live })} />, root));
    vi.advanceTimersByTime(SETTLE_MS + 10);
    await act(() => render(<Probe {...base({ live, peers: [peer("me", 0), peer("ben", 3)], hidden: false })} />, root));
    await act(() => set({ phase: "live" }));
    expect(cues).toEqual([]);
  });

  it("hears people who join after the board settles, with their own voice, but not who was already here", async () => {
    fx.settings = { labsSound: true };
    await act(() => render(<Probe {...base({ peers: [peer("me", 0), peer("asha", 5)] })} />, root));
    await act(() => render(<Probe {...base({ peers: [peer("me", 0), peer("asha", 5), peer("early", 1)] })} />, root));
    expect(cues).toEqual([]);
    vi.advanceTimersByTime(SETTLE_MS + 10);
    await act(() => render(<Probe {...base({ peers: [peer("me", 0), peer("asha", 5), peer("early", 1), peer("ben", 3)] })} />, root));
    expect(cues).toEqual([{ moment: "join", opts: { voice: 3 } }]);
  });

  it("does not cue a landing before the current board is ready or on its first ready snapshot", async () => {
    fx.settings = { labsSound: true };
    const peers = [peer("me", 0), peer("ben", 3)];
    const visible = board({ ideas: ["m1"], keep: ["b1", "b2"] });
    const old = new Set(["b1"]);
    await act(() => render(<Probe {...base({ ready: false, board: visible, peers })} />, root));
    await act(() => render(<Probe {...base({ ready: false, board: visible, peers, arrived: old })} />, root));
    expect(cues).toEqual([]);
    await act(() => render(<Probe {...base({ ready: true, board: visible, peers, arrived: old })} />, root));
    expect(cues).toEqual([]);

    await act(() => render(<Probe {...base({ board: visible, peers, arrived: new Set(["b1", "b2"]) })} />, root));
    expect(cues).toEqual([{ moment: "land", opts: { lane: 1, voice: 3, mine: false } }]);
  });

  it("uses already present arrival marks as a baseline when a ready board first opens", async () => {
    fx.settings = { labsSound: true };
    const peers = [peer("me", 0), peer("ben", 3)];
    const visible = board({ ideas: ["m1"], keep: ["b1"] });
    await act(() => render(<Probe {...base({ board: visible, peers, arrived: new Set(["b1"]) })} />, root));
    expect(cues).toEqual([]);
  });

  it("does not cue an arrival outside the visible board, but hears a later visible card", async () => {
    fx.settings = { labsSound: true };
    const peers = [peer("me", 0), peer("ben", 3)];
    await act(() => render(<Probe {...base({ peers })} />, root));
    await act(() => render(<Probe {...base({ peers, arrived: new Set(["retired"]) })} />, root));
    expect(cues).toEqual([]);

    const visible = board({ ideas: ["m1"], keep: ["b1"] });
    await act(() => render(<Probe {...base({ board: visible, peers, arrived: new Set(["retired", "b1"]) })} />, root));
    expect(cues).toEqual([{ moment: "land", opts: { lane: 1, voice: 3, mine: false } }]);
  });

  it("hears another person's card from its lane, the reveal, the start, reactions and the end", async () => {
    fx.settings = { labsSound: true };
    const { live, set } = fakeLive({});
    const b = board({ ideas: ["m1"], keep: ["b1"] });
    await act(() => render(<Probe {...base({ live, board: b })} />, root));
    await act(() => render(<Probe {...base({ live, board: b, arrived: new Set(["b1"]) })} />, root));
    await act(() => render(<Probe {...base({ live, board: b, arrived: new Set(["b1"]), hidden: false })} />, root));
    await act(() => set({ phase: "live" }));
    await act(() => set({ bursts: [{ key: "k1", kind: "love", id: "ben", name: "Ben", hue: 3, me: false }, { key: "k2", kind: "agree", id: "me", name: "Me", hue: 0, me: true }] }));
    await act(() => set({ hands: [{ id: "ben", name: "Ben" } as LiveSnapshotLike["hands"][number]] }));
    await act(() => set({ phase: "ended" }));
    expect(cues.map((c) => c.moment)).toEqual(["land", "reveal", "start", "react", "hand", "celebrate"]);
    expect(cues[0]?.opts.lane).toBe(1);
    expect(cues[3]?.opts).toMatchObject({ reaction: "love", voice: 3 });
  });

  it("leaves reactions to Playful sessions' own notes when that is on, so none is heard twice", async () => {
    fx.settings = { labsSound: true };
    const { live, set } = fakeLive({});
    await act(() => render(<Probe {...base({ live, playOn: true })} />, root));
    await act(() => set({ phase: "live" }));
    await act(() => set({ bursts: [{ key: "k1", kind: "love", id: "ben", name: "Ben", hue: 3, me: false }] }));
    expect(cues.map((c) => c.moment)).toEqual(["start"]);
  });

  it("hears a writing round's cards turn over", async () => {
    fx.settings = { labsSound: true };
    await act(() => render(<Probe {...base({ roundLive: true })} />, root));
    await act(() => render(<Probe {...base({ roundLive: false })} />, root));
    expect(cues.map((c) => c.moment)).toEqual(["reveal"]);
  });
});

describe("helpers", () => {
  it("places a card across the board and finds a person's voice", () => {
    const b = board({ a: ["x"], b: [], c: ["y"] });
    expect(laneSpot(b, "x")).toBe(0);
    expect(laneSpot(b, "y")).toBe(1);
    expect(laneSpot(b, "z")).toBeUndefined();
    expect(voiceOf("ben", [peer("ben", 6)])).toBe(6);
    expect(voiceOf("gone", [])).toBe(voiceOf("gone", []));
  });
});
