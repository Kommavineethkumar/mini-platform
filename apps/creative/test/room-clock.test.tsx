// One clock for a session (roomClock.ts, roomTime.ts): rounds, tables and cards go by the portal's time where a computer's clock is off.
// @vitest-environment happy-dom
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { breakoutOf, BREAKOUT_ID, cardTables, newBreakout } from "../src/breakout";
import { closeStep, gameOf, GAME_ID, newGame } from "../src/games";
import type { Entry, Item } from "../src/model";
import { RoomClock } from "../src/roomClock";
import { calmOf, calmPersonId, NO_CALM, personWith, withoutCalm } from "../src/calm";
import { floorOf, FLOOR_ID, giving } from "../src/floor";
import { echoesOf } from "../src/reveal";
import { downOf, finished, newRound, overText, ROUND_ID, roundCount, roundOf } from "../src/round";
import { answerId, answersOf, newWarmup } from "../src/warmup";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "workspace", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
    get settings() { return fx.settings; }, on: () => () => {}, ui: { setTitle: () => {} },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));

const me = { id: "me", name: "Rico" }, ben = { id: "ben", name: "Ben" };
const MIN = 60_000;
const card = (id: string, text: string, at: number, by = ben): Item => ({ t: "card", text, lane: "ideas", by, at });

describe("how far off this computer's clock is", () => {
  const at = (wall: number, run = wall) => { const t = { wall, run }; return { t, clock: new RoomClock(() => t.wall, () => t.run) }; };
  it("is behind by at least as much as the newest change is ahead of it, and never guessed from an old one", () => {
    const { t, clock } = at(1_000_000);
    clock.hear([{ id: "a", at: 400_000 }], "me");
    expect(clock.now()).toBe(1_000_000);
    clock.hear([{ id: "a", at: 400_000 }, { id: "b", at: 1_120_000 }], "me");
    expect(clock.now()).toBe(1_120_000);
    t.wall += 5000; t.run += 5000;
    clock.hear([{ id: "b", at: 1_120_000 }], "me");
    expect(clock.now()).toBe(1_125_000);
  });
  it("is ahead by at least as much as a change of one's own was taken before it was made", () => {
    const { t, clock } = at(1_000_000);
    clock.hear([{ id: "a", at: 5, seq: 7 }, { id: "mine", at: 1_000_000, pending: true }], "me");
    t.wall += 300; t.run += 300;
    clock.hear([{ id: "mine", at: 820_200, seq: 8, by: "me" }], "me");
    expect(clock.now()).toBe(820_500);
  });
  it("learns nothing from a change that was refused, where the older words show again", () => {
    for (const back of [{ id: "x", at: 400_000, seq: 3, by: "me" }, { id: "x", at: 700_000, seq: 9, by: "ben" }]) {
      const { clock } = at(1_000_000);
      clock.hear([{ id: "a", at: 5, seq: 7 }, { id: "x", at: 1_000_000, pending: true }], "me");
      clock.hear([back], "me");
      expect(clock.now()).toBe(1_000_000);
    }
  });
  it("says nothing of a change that waited offline, and forgets what it knew once the clock is set", () => {
    const { t, clock } = at(1_000_000);
    clock.hear([{ id: "a", at: 5, seq: 7 }, { id: "mine", at: 1_000_000, pending: true }], "me");
    t.wall += 600_000; t.run += 600_000;
    clock.hear([{ id: "mine", at: 1_600_000, seq: 8, by: "me" }], "me");
    expect(clock.now()).toBe(1_600_000);
    clock.hear([{ id: "b", at: 1_720_000 }], "me");
    expect(clock.now()).toBe(1_720_000);
    t.wall += 120_000;
    expect(clock.now()).toBe(1_720_000);
  });
});

describe("what a computer whose clock is ahead wrote", () => {
  const T = 1_000_000, FAST = 3 * MIN;
  it("a round starts and ends when it was started and finished", () => {
    const r = newRound(3, ben, T + FAST), is = roundOf([{ id: ROUND_ID, value: r, at: T }]);
    expect([is?.starts, is?.ends]).toEqual([T, T + 3 * MIN]);
    if (!is) throw new Error("no round");
    const over = roundOf([{ id: ROUND_ID, value: finished(is, ben, T + MIN + FAST), at: T + MIN }]);
    expect([over?.starts, over?.ends]).toEqual([T, T + MIN]);
  });
  it("a card is in the round and at the table it was written in", () => {
    const entries: Entry<Item>[] = [{ id: "c", value: card("c", "Mine", T + MIN + FAST), at: T + MIN }];
    expect(downOf(entries, newRound(3, me, T), "me", T + MIN + 1).map((d) => d.id)).toEqual(["c"]);
    const b = newBreakout([{ id: "g0", name: "Ember", hue: 0, people: [ben] }, { id: "g1", name: "Fern", hue: 2, people: [] }], 3, me, T);
    expect(cardTables(entries, b, new Map()).get("c")?.id).toBe("g0");
    expect(breakoutOf([{ id: BREAKOUT_ID, value: { ...b, at: b.at + FAST, starts: b.starts + FAST, ends: b.ends + FAST }, at: T }])?.ends).toBe(b.ends);
  });
  it("a match starts then too, and the game keeps the name its picks go by", () => {
    const g = newGame("battle", ["a", "b", "c"], ben, T + FAST), is = gameOf([{ id: GAME_ID, value: g as unknown as Item, at: T }]);
    expect([is?.starts, is?.stepAt]).toEqual([T + FAST, T]);
    const next = gameOf([{ id: GAME_ID, value: closeStep(g, "a", ben, T + MIN + FAST) as unknown as Item, at: T + MIN }]);
    expect([next?.starts, next?.stepAt]).toEqual([T + FAST, T + MIN]);
  });
  it("a card counts in the round, and says the same as another's", () => {
    const r = newRound(3, me, T), mine: Entry<Item> = { id: "a", value: card("a", "Shorter onboarding checklist", T + MIN, me), at: T + MIN };
    const bens: Entry<Item> = { id: "b", value: card("b", "Shorter onboarding checklist", T + MIN + FAST), at: T + MIN };
    expect(overText(roundCount([bens], r))).toBe("The round is over. 1 card from 1 person turned over.");
    expect(roundCount([mine, bens], r)).toEqual({ cards: 2, people: 2 });
    expect(echoesOf([mine, bens], r)[0]?.cards).toEqual(["a", "b"]);
  });
  it("an answer or an idea given in a warm-up counts in it", () => {
    const poll = newWarmup("pair", "Coffee or tea?", ["Coffee", "Tea"], me, T, "abc123xyz0"), id = answerId(poll.key, "ben");
    const said = { id, value: { t: "warm" as const, key: poll.key, pick: 1, by: ben, at: T + 5000 + FAST } as Item, at: T + 5000 };
    expect(answersOf([said], poll).map((a) => [a.by.id, a.at])).toEqual([["ben", T + 5000]]);
    const sprint = newWarmup("sprint", "Names", [], me, T, "abc123xyz1");
    expect(answersOf([{ id: "c", value: card("c", "Mini", T + 5000 + FAST), at: T + 5000 }], sprint)).toHaveLength(1);
    expect(answersOf([{ ...said, at: poll.ends + MIN, value: { ...said.value, at: poll.ends + MIN + FAST } as Item }], poll)).toEqual([]);
  });
  it("someone has the floor from when they were given it", () => {
    expect(floorOf([{ id: FLOOR_ID, value: giving(ben, true, me, T + FAST), at: T }])?.since).toBe(T);
  });
  it("what someone wrote before they were asked to leave stays on the board, whoever's clock is ahead", () => {
    const out = (at: number, taken: number): Entry<Item> => ({ id: calmPersonId("ben"), value: personWith(NO_CALM, ben, { out: true }, me, at) as unknown as Item, at: taken });
    const before: Entry<Item> = { id: "a", value: card("a", "Before", T + FAST), at: T }, after: Entry<Item> = { id: "b", value: card("b", "After", T + 2 * MIN), at: T + 2 * MIN };
    for (const asked of [out(T + MIN, T + MIN), out(T + MIN + FAST, T + MIN)]) {
      const all = [before, after, asked];
      expect(withoutCalm(all, calmOf(all)).map((e) => e.id)).toEqual(["a", calmPersonId("ben")]);
    }
  });
  it("one written offline and sent later keeps its times", () => {
    const r = newRound(3, ben, T);
    expect(roundOf([{ id: ROUND_ID, value: r, at: T + 60 * MIN }])).toBe(r);
  });
});

describe("a writing round on a computer whose clock is off", () => {
  type Row = { id: string; value: Item; at: number; seq?: number; by?: string; pending?: boolean };
  let root: HTMLDivElement;
  beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
  afterEach(async () => { await act(() => render(null, root)); root.remove(); fx.settings = {}; });
  const texts = () => [...root.querySelectorAll(".card .card-text")].map((p) => p.textContent);
  /** A card on its way out is drawn a moment longer. */
  const goes = async (text: string) => { for (let i = 0; i < 100 && texts().includes(text); i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); return !texts().includes(text); };
  async function open(first: Row[]) {
    let list = first;
    const watch = new Set<() => void>(), status: CollabStatus = "live";
    fx.settings = { labsRound: true };
    fx.room = {
      scope: { kind: "workspace", key: "k", label: { workspace: "k" }, self: me, role: "member", capabilities: { canWrite: true, canArrange: true, canRead: true, isPersonal: false } }, status, readOnly: false, capabilities: { canArrange: true, canRead: true, canWrite: true },
      entries: () => list, arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
      subscribe(event: string, cb: () => void) { if (event !== "change") return () => {}; watch.add(cb); return () => { watch.delete(cb); }; },
      get: (id: string) => list.find((e) => e.id === id), close: vi.fn(), patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
    };
    await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    return (next: Row[]) => act(async () => { list = next; for (const cb of watch) cb(); });
  }
  const round = (portal: number): Row => ({ id: ROUND_ID, value: newRound(3, ben, portal), at: portal });

  it("is on from its start on one that is two minutes behind, and the others' cards stay face down", async () => {
    const portal = Date.now() + 2 * MIN;
    await open([round(portal - 5000), { id: "c1", value: card("c1", "Ben's quiet idea", portal - 1000), at: portal - 1000 }]);
    expect(root.querySelector(".round-bar")).not.toBeNull();
    expect(texts()).not.toContain("Ben's quiet idea");
  });
  it("is not over as it begins on one that is four minutes ahead, once that person wrote something", async () => {
    const portal = Date.now() - 4 * MIN, rows = [round(portal - 5000), { id: "c1", value: card("c1", "Ben's quiet idea", portal - 1000), at: portal - 1000 }];
    const now = await open(rows), mine = card("c2", "My own idea", Date.now(), me);
    await now([...rows, { id: "c2", value: mine, at: Date.now(), pending: true }]);
    await now([...rows, { id: "c2", value: mine, at: portal, seq: 5, by: "me" }]);
    expect(root.querySelector(".round-bar")).not.toBeNull();
    expect(texts()).toContain("My own idea");
    expect(root.querySelector(".face-pile")?.getAttribute("aria-label")).toContain("1 card face down, from Ben");
    expect(await goes("Ben's quiet idea")).toBe(true);
  });
  it("is over when it ends on one that learned meanwhile that its clock was ahead", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
    try {
      const portal = Date.now() - MIN, rows = [round(portal), { id: "c1", value: card("c1", "Ben's quiet idea", portal + 10), at: portal + 10 }];
      const now = await open(rows), mine = card("c2", "My own idea", Date.now(), me);
      await now([...rows, { id: "c2", value: mine, at: Date.now(), pending: true }]);
      await now([...rows, { id: "c2", value: mine, at: portal + 20, seq: 5, by: "me" }]);
      await act(() => { vi.advanceTimersByTime(3 * MIN - 2000); });
      expect(root.querySelector(".round-bar")).not.toBeNull();
      await act(() => { vi.advanceTimersByTime(3000); });
      expect(root.querySelector(".round-bar")).toBeNull();
      expect(root.querySelector(".face-pile")).toBeNull();
      expect(texts()).toContain("Ben's quiet idea");
    } finally { vi.useRealTimers(); }
  });
});
