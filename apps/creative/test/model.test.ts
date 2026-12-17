import { describe, expect, it } from "vitest";
import {
  boardOf, dateText, itemProblem, keepViews, KINDS, laneOf, LANES, LIMITS, listSessions, newSessionId, oneLine, parseParams, removalOf, roomOf, sameSession,
  SESSION_ID, sessionProblem, STARTERS, timeLeft, voteId, type Card, type Entry, type Item, type SessionInfo, type Vote,
} from "../src/model";
import { requireFixture } from "./requireFixture";

const rico = { id: "u1", name: "Rico" };
const nova = { id: "u2", name: "Nova" };
const T0 = 1_700_000_000_000;
const HOUR = 3_600_000;

const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by: rico, at: T0, ...o } });
const vote = (cardId: string, by = rico, at = T0): Entry<Item> => ({ id: voteId(cardId, by.id), value: { t: "vote", card: cardId, by, at } satisfies Vote });
const info = (o: Partial<SessionInfo> = {}): SessionInfo => ({ title: "Offsite ideas", kind: "brainstorm", by: rico, at: T0, ...o });

describe("rooms and ids", () => {
  it("names a room that fits the longest session id", () => {
    const longest = "a".repeat(61);
    expect(SESSION_ID.test(longest)).toBe(true);
    expect(roomOf(longest)).toHaveLength(63);
    expect(SESSION_ID.test("a".repeat(62))).toBe(false);
  });

  it("makes ids Creative itself accepts", () => {
    for (const r of [0, 0.5, 0.999999]) expect(SESSION_ID.test(newSessionId(T0, r))).toBe(true);
    expect(newSessionId(T0, 0.1)).not.toBe(newSessionId(T0, 0.9));
  });
});

describe("sessionProblem", () => {
  it("accepts a session with or without a time", () => {
    expect(sessionProblem(info())).toBeNull();
    expect(sessionProblem(info({ starts: T0, ends: T0 + HOUR }))).toBeNull();
  });

  it("says what is wrong in words", () => {
    expect(sessionProblem(null)).toBe("This is not a session.");
    expect(sessionProblem(info({ title: "  " }))).toBe("Give the session a title.");
    expect(sessionProblem(info({ title: "x".repeat(LIMITS.title + 1) }))).toContain("under 120");
    expect(sessionProblem({ ...info(), kind: "party" })).toBe("Choose what kind of session this is.");
    expect(sessionProblem({ ...info(), by: { id: "u1" } })).toBe("The session does not say who made it.");
    expect(sessionProblem(info({ starts: T0 }))).toContain("both a start and an end");
    expect(sessionProblem(info({ starts: T0, ends: T0 }))).toBe("The session's times cannot be read.");
  });
});

describe("itemProblem", () => {
  it("accepts a card and a vote", () => {
    expect(itemProblem(card("a").value)).toBeNull();
    expect(itemProblem(vote("a").value)).toBeNull();
  });

  it("refuses what is neither, or is incomplete", () => {
    expect(itemProblem([])).toBe("This is not a card.");
    expect(itemProblem({ ...card("a").value, t: "shape" })).toBe("This is not a card.");
    expect(itemProblem({ ...card("a").value, text: " " })).toBe("Write something on the card.");
    expect(itemProblem({ ...card("a").value, text: "x".repeat(LIMITS.text + 1) })).toContain("under 500");
    expect(itemProblem({ ...card("a").value, lane: "" })).toBe("The card does not say where it belongs.");
    expect(itemProblem({ ...card("a").value, by: null })).toBe("The card does not say who wrote it.");
    expect(itemProblem({ t: "vote", card: "", by: rico, at: T0 })).toBe("The vote does not say which card it is for.");
  });
});

describe("parseParams", () => {
  it("reads what Schedule sends", () => {
    expect(parseParams({ session: "ev1.20240205", title: " Design review ", kind: "review", starts: T0, ends: T0 + HOUR }))
      .toEqual({ session: "ev1.20240205", title: "Design review", kind: "review", starts: T0, ends: T0 + HOUR });
  });

  it("opens the session even when the rest is off", () => {
    expect(parseParams({ session: "ev1", title: "", kind: "party", starts: T0, ends: T0 - 1 })).toEqual({ session: "ev1", title: "Untitled session", kind: "meeting" });
    expect(parseParams({ session: "ev1", title: "x".repeat(300) })?.title).toHaveLength(LIMITS.title);
  });

  it("refuses a request without a usable session id", () => {
    for (const p of [undefined, null, {}, { session: 7 }, { session: "Has Spaces" }, { session: "../etc" }, { session: "" }]) expect(parseParams(p)).toBeNull();
  });
});

describe("listSessions", () => {
  it("puts what is on now first, then what is coming, then the rest", () => {
    const now = T0 + 10 * HOUR;
    const out = listSessions([
      { id: "old", value: info({ title: "Old", starts: T0, ends: T0 + HOUR }) },
      { id: "later", value: info({ title: "Later", starts: now + 5 * HOUR, ends: now + 6 * HOUR }) },
      { id: "soon", value: info({ title: "Soon", starts: now + HOUR, ends: now + 2 * HOUR }) },
      { id: "on", value: info({ title: "On", starts: now - HOUR, ends: now + HOUR }) },
      { id: "adhoc", value: info({ title: "Ad hoc", at: now - HOUR }) },
    ], now);
    expect(out.now.map((r) => r.title)).toEqual(["On"]);
    expect(out.next.map((r) => r.title)).toEqual(["Soon", "Later"]);
    expect(out.earlier.map((r) => r.title)).toEqual(["Ad hoc", "Old"]);
  });

  it("leaves out what it cannot open", () => {
    const out = listSessions([{ id: "Bad Id", value: info() }, { id: "ok", value: { ...info(), kind: "party" } as unknown as SessionInfo }], T0);
    expect([...out.now, ...out.next, ...out.earlier]).toEqual([]);
  });

  it("knows when opening a session changes nothing", () => {
    const o = { session: "a", title: "Offsite ideas", kind: "brainstorm" as const };
    expect(sameSession(info(), o)).toBe(true);
    expect(sameSession(info(), { ...o, title: "Renamed" })).toBe(false);
    expect(sameSession(info(), { ...o, starts: T0, ends: T0 + HOUR })).toBe(false);
    expect(sameSession(undefined, o)).toBe(false);
  });
});

describe("boardOf", () => {
  it("sorts cards into the lanes of the kind, in the order they were written", () => {
    const b = boardOf([card("b", { at: T0 + 2 }), card("a", { at: T0 + 1 }), card("c", { lane: "decided" })], "brainstorm", "u1");
    expect(b.lanes.map((l) => [l.lane.id, l.cards.map((c) => c.id)])).toEqual([["ideas", ["a", "b"]], ["shortlist", []], ["decided", ["c"]]]);
    expect(b.cards).toBe(3);
  });

  it("keeps a card of another kind in the first lane", () => {
    const b = boardOf([card("a", { lane: "ideas" })], "review", "u1");
    expect(requireFixture(b.lanes[0], "first board lane").cards.map((c) => c.id)).toEqual(["a"]);
    expect(laneOf(card("a").value as Card, "review")).toBe(LANES.review[0]);
    expect(laneOf(card("a", { lane: "change" }).value as Card, "review").title).toBe("To change");
  });

  it("counts a person once per card and knows my vote", () => {
    const twice: Entry<Item> = { id: "dup", value: { t: "vote", card: "a", by: nova, at: T0 + 9 } };
    const b = boardOf([card("a"), card("b"), vote("a", nova, T0 + 2), vote("a", rico, T0 + 1), twice, vote("gone", rico)], "brainstorm", "u2");
    const lane = requireFixture(b.lanes[0], "first board lane");
    const a = requireFixture(lane.cards[0], "first card");
    expect([a.votes, a.mine, a.voters]).toEqual([2, true, ["Rico", "Nova"]]);
    expect(lane.cards[1]).toMatchObject({ votes: 0, mine: false });
    expect(b.votes).toBe(2);
  });

  it("goes by votes when asked, written order breaking ties", () => {
    const entries = [card("a", { at: T0 + 1 }), card("b", { at: T0 + 2 }), card("c", { at: T0 + 3 }), vote("c", rico), vote("c", nova), vote("b", rico)];
    expect(requireFixture(boardOf(entries, "brainstorm", "u1", true).lanes[0], "first vote-sorted lane").cards.map((c) => c.id)).toEqual(["c", "b", "a"]);
    expect(requireFixture(boardOf(entries, "brainstorm", "u1").lanes[0], "first creation-sorted lane").cards.map((c) => c.id)).toEqual(["a", "b", "c"]);
  });

  it("skips entries that are not ours", () => {
    const b = boardOf([card("a"), { id: "x", value: { t: "card", text: "", lane: "ideas", by: rico, at: T0 } }, { id: "y", value: 4 as unknown as Item }], "brainstorm", "u1");
    expect(b.cards).toBe(1);
  });
});

describe("keepViews", () => {
  const base = () => [card("a", { at: T0 + 1 }), card("b", { at: T0 + 2 }), card("c", { lane: "decided" })];
  it("keeps every card and lane a change did not touch, so only what changed is drawn again", () => {
    const before = keepViews(null, boardOf(base(), "brainstorm", "u1"));
    const after = keepViews(before, boardOf([...base(), vote("b", nova)], "brainstorm", "u1"));
    expect(after).not.toBe(before);
    expect(after.lanes[0]!.cards[0]).toBe(before.lanes[0]!.cards[0]);
    expect(after.lanes[0]!.cards[1]).not.toBe(before.lanes[0]!.cards[1]);
    expect(after.lanes[0]!.cards[1]).toMatchObject({ id: "b", votes: 1 });
    expect(after.lanes[1]).toBe(before.lanes[1]);
    expect(after.lanes[2]).toBe(before.lanes[2]);
    expect(after.votes).toBe(1);
  });

  it("redraws an open card when Builder marks it changed and when Undo removes the mark", () => {
    const before = keepViews(null, boardOf(base(), "brainstorm", "u1"));
    const entries = base();
    const mark = { at: T0 + 3, app: "Launch tracker" };
    entries[0] = card("a", { at: T0 + 1, changed: mark });
    const cards = (board: ReturnType<typeof boardOf>) => requireFixture(board.lanes[0], "first lane").cards;
    const marked = keepViews(before, boardOf(entries, "brainstorm", "u1"));
    expect(requireFixture(cards(marked)[0], "marked card").card.changed).toEqual(mark);
    expect(cards(marked)[1]).toBe(requireFixture(cards(before)[1], "other card"));
    const undone = keepViews(marked, boardOf(base(), "brainstorm", "u1"));
    expect(requireFixture(cards(undone)[0], "unmarked card").card.changed).toBeUndefined();
    expect(cards(undone)[1]).toBe(requireFixture(cards(before)[1], "other card"));
  });

  it("returns the same board when nothing in it changed", () => {
    const before = keepViews(null, boardOf(base(), "brainstorm", "u1"));
    expect(keepViews(before, boardOf(base(), "brainstorm", "u1"))).toBe(before);
  });

  it("sees a card value changed in place as changed", () => {
    const entries = base();
    const before = keepViews(null, boardOf(entries, "brainstorm", "u1"));
    (entries[0]!.value as Card).text = "Rewritten";
    const after = keepViews(before, boardOf([...entries], "brainstorm", "u1"));
    expect(after.lanes[0]!.cards[0]!.card.text).toBe("Rewritten");
    expect(after.lanes[0]!.cards[0]).not.toBe(before.lanes[0]!.cards[0]);
  });

  it("lays the cards out again for another kind of session", () => {
    const before = keepViews(null, boardOf(base(), "brainstorm", "u1"));
    const after = keepViews(before, boardOf(base(), "review", "u1"));
    expect(after.lanes[0]!.lane).toBe(LANES.review[0]);
    expect(after.lanes[0]).not.toBe(before.lanes[0]);
  });
});

describe("dateText", () => {
  it("writes a date as toLocaleString does", () => {
    const o: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
    expect(dateText(T0, o, "en-US")).toBe(new Date(T0).toLocaleDateString("en-US", o));
    expect(dateText(T0, o, "en-US")).toBe(dateText(T0, o, "en-US"));
    expect(dateText(Number.NaN, o, "en-US")).toBe(new Date(Number.NaN).toLocaleString("en-US", o));
  });
});

describe("removalOf", () => {
  it("takes a card away with its votes and nothing else", () => {
    const ops = removalOf([card("a"), card("b"), vote("a", rico), vote("a", nova), vote("b", rico)], "a");
    expect(ops).toEqual([{ op: "del", id: "a" }, { op: "del", id: "v:a:u1" }, { op: "del", id: "v:a:u2" }]);
  });
});

describe("words", () => {
  it("cuts a long card to one line", () => {
    expect(oneLine("  Two\nlines  here ")).toBe("Two lines here");
    expect(oneLine("x".repeat(80), 10)).toBe(`${"x".repeat(9)}…`);
  });
});

describe("first cards for a new board", () => {
  it("puts every suggestion in a lane its kind has, in plain words that a card accepts", () => {
    for (const k of KINDS) {
      const lanes = new Set(LANES[k].map((l) => l.id));
      for (const [lane, texts] of Object.entries(STARTERS[k])) {
        expect(lanes.has(lane)).toBe(true);
        for (const text of texts) {
          expect(itemProblem({ t: "card", text, lane, by: { id: "a", name: "A" }, at: 1 })).toBeNull();
          expect(text).not.toContain("!");
        }
      }
    }
  });
});

describe("timeLeft", () => {
  it("says the time left in plain words, a part minute counting as a whole one", () => {
    expect(timeLeft(T0 + 12 * 60_000, T0)).toBe("12 min left");
    expect(timeLeft(T0 + 30_000, T0)).toBe("1 min left");
    expect(timeLeft(T0 + HOUR, T0)).toBe("1 hr left");
    expect(timeLeft(T0 + HOUR + 5 * 60_000, T0)).toBe("1 hr 5 min left");
    expect(timeLeft(T0, T0)).toBe("");
    expect(timeLeft(T0 - 1, T0)).toBe("");
  });
});
