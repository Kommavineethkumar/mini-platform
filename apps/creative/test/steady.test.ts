// Calm when the connection drops (Labs): the words, the phases of a drop, what is waiting, what came in while away,
// and what each choice on the two-versions sheet writes.
import { describe, expect, it } from "vitest";
import {
  arrivedWhileAway, backSaid, choicesOf, clashLine, clashOf, DROP_REST_MS, DROP_SHOW_MS, landed, noteWaiting, phaseAt,
  pillWords, planOf, queueClash, settledSaid, startDrop, steadyLab, SYNC_GIVE_UP_MS, waitingCards, waitingCount, wordsDiff,
  type Clash,
} from "../src/steady";
import type { Card } from "../src/model";

const ana = { id: "ana", name: "Ana" }, me = { id: "me", name: "Rico" };
const card = (text: string, lane = "ideas", by = ana): Card => ({ t: "card", text, lane, by, at: 1 });
const lanes: Record<string, string> = { ideas: "Ideas", doing: "Doing", done: "Done" };
const laneName = (id: string) => lanes[id] ?? id;

it("is off unless the switch is on", () => {
  expect(steadyLab(undefined)).toBe(false);
  expect(steadyLab({ labsSteady: "yes" })).toBe(false);
  expect(steadyLab({ labsSteady: true })).toBe(true);
});

describe("what is waiting", () => {
  const entries = [
    { id: "c1", value: card("One"), pending: true as const },
    { id: "c2", value: card("Two") },
    { id: "v:c2:me", value: { t: "vote", card: "c2", by: me, at: 2 }, pending: true as const },
    { id: "rules", value: { t: "rules", votes: 3, hidden: false, by: me, at: 3 }, pending: true as const },
  ];
  it("names the cards whose own change or whose vote is waiting, once each", () => {
    expect(waitingCards(entries)).toEqual(["c1", "c2"]);
    expect(waitingCount(entries)).toBe(3);
  });
  it("counts what landed from the cards that waited, leaving out those still waiting, clashed or gone", () => {
    let d = startDrop(0, entries);
    d = noteWaiting(d, [...entries, { id: "c3", value: card("Three", "ideas", me), pending: true }]);
    expect([...d.waited]).toEqual(["c1", "c2", "c3"]);
    const after = [{ id: "c1", value: card("One") }, { id: "c2", value: card("Two") }, { id: "c3", value: card("Three"), pending: true as const }];
    expect(landed(d, after)).toEqual(["c1", "c2"]);
    expect(landed(d, after, new Set(["c2"]))).toEqual(["c1"]);
    expect(landed(d, [{ id: "c2", value: card("Two") }])).toEqual(["c2"]);
  });
  it("keeps the same drop when nothing new waits", () => {
    const d = startDrop(0, entries);
    expect(noteWaiting(d, entries)).toBe(d);
  });
});

it("finds the cards other people added while the link was down, and who added them", () => {
  const before = new Set(["c1"]);
  const now = [
    { id: "c1", value: card("Old") },
    { id: "c2", value: card("From Ana") },
    { id: "c3", value: card("Mine", "ideas", me) },
    { id: "c4", value: card("Also Ana") },
    { id: "c5", value: card("Ben's", "ideas", { id: "ben", name: "Ben" }) },
    { id: "c6", value: card("Still sending") , pending: true as const },
  ];
  expect(arrivedWhileAway(before, now, "me")).toEqual({ ids: ["c2", "c4", "c5"], people: ["Ana", "Ben"] });
});

describe("phases", () => {
  const at = (o: Partial<Parameters<typeof phaseAt>[0]>) => phaseAt({ offline: false, since: 0, now: 0, waiting: 0, shown: false, ...o });
  it("shows nothing for a blip, then reconnecting, then rests", () => {
    expect(at({ offline: true, now: DROP_SHOW_MS - 1 })).toBe("steady");
    expect(at({ offline: true, now: DROP_SHOW_MS })).toBe("reconnecting");
    expect(at({ offline: true, now: DROP_REST_MS })).toBe("resting");
  });
  it("sends what is left once back, then says back online; a blip that never showed says nothing", () => {
    expect(at({ back: 10, now: 20, waiting: 2, shown: true })).toBe("sending");
    expect(at({ back: 10, now: 10 + SYNC_GIVE_UP_MS, waiting: 2, shown: true })).toBe("back");
    expect(at({ back: 10, now: 20, shown: true })).toBe("back");
    expect(at({ back: 10, now: 20, waiting: 2, shown: false })).toBe("steady");
  });
});

it("words for the pill and for a screen reader", () => {
  expect(pillWords("reconnecting", { waiting: 0, sent: 0, fresh: 0 })).toBe("Reconnecting");
  expect(pillWords("reconnecting", { waiting: 1, sent: 0, fresh: 0 })).toBe("Reconnecting · 1 change kept here");
  expect(pillWords("resting", { waiting: 3, sent: 0, fresh: 0 })).toBe("Offline · your 3 changes are safe here");
  expect(pillWords("resting", { waiting: 1, sent: 0, fresh: 0 })).toBe("Offline · your change is safe here");
  expect(pillWords("resting", { waiting: 0, sent: 0, fresh: 0 })).toBe("Offline · you can keep working");
  expect(pillWords("sending", { waiting: 2, sent: 0, fresh: 0 })).toBe("Sending 2 changes");
  expect(pillWords("back", { waiting: 0, sent: 4, fresh: 2 })).toBe("Back online · 4 sent");
  expect(pillWords("back", { waiting: 0, sent: 0, fresh: 0 })).toBe("Back online");
  expect(backSaid(1, 2, ["Ana", "Ben"])).toBe("Back online. 1 change sent. 2 new cards from Ana and Ben.");
  expect(backSaid(0, 0, [])).toBe("Back online.");
});

describe("two versions of a card", () => {
  const nameOf = (id: string) => (id === "ana" ? "Ana" : undefined);
  it("is a clash of words, of lanes, or of a card removed; nothing when they agree", () => {
    expect(clashOf({ id: "c1", mine: card("Ship it Friday"), theirs: { value: card("Ship it Monday"), by: "ana" } }, nameOf))
      .toMatchObject({ kind: "words", by: "Ana" });
    expect(clashOf({ id: "c1", mine: card("Same", "doing"), theirs: { value: card("Same", "done"), by: "ana" } }, nameOf))
      .toMatchObject({ kind: "moved" });
    expect(clashOf({ id: "c1", mine: card("Gone soon"), theirs: { by: "ana" } }, nameOf)).toMatchObject({ kind: "gone", by: "Ana" });
    expect(clashOf({ id: "c1", mine: card("Same"), theirs: { value: card("Same"), by: "ana" } }, nameOf)).toBeNull();
    expect(clashOf({ id: "v1", mine: { t: "vote", card: "c1" }, theirs: { by: "ana" } }, nameOf)).toBeNull();
    // A writer the session doesn't know by id: the card's own author when it is the same person, else "Someone".
    expect(clashOf({ id: "c1", mine: card("A"), theirs: { value: card("B", "ideas", { id: "zoe", name: "Zoe" }), by: "zoe" } }, () => undefined)).toMatchObject({ by: "Zoe" });
    expect(clashOf({ id: "c1", mine: card("A"), theirs: { value: card("B"), by: "x" } }, () => undefined)).toMatchObject({ by: "Someone" });
  });

  const words = clashOf({ id: "c1", mine: card("Ship it Friday", "doing"), theirs: { value: card("Ship it Monday"), by: "ana" } }, nameOf) as Clash;
  const moved = clashOf({ id: "c1", mine: card("Same", "doing"), theirs: { value: card("Same", "done"), by: "ana" } }, nameOf) as Clash;
  const gone = clashOf({ id: "c1", mine: card("Keep me", "ideas", { id: "zoe", name: "Zoe" }), theirs: { by: "ana" } }, nameOf) as Clash;

  it("says what happened in one line", () => {
    expect(clashLine(words, laneName, true)).toBe("Ana changed this card while you were offline.");
    expect(clashLine(moved, laneName, false)).toBe("Ana moved it to Done at the same moment as you; you moved it to Doing.");
    expect(clashLine(gone, laneName, true)).toBe("Ana removed this card while you were offline.");
  });

  it("offers a calm first choice that changes nothing", () => {
    expect(choicesOf(words, laneName).map((c) => c.label)).toEqual(["Keep theirs", "Use mine", "Keep both"]);
    expect(choicesOf(moved, laneName).map((c) => c.label)).toEqual(["Leave in Done", "Move to Doing"]);
    expect(choicesOf(gone, laneName).map((c) => c.label)).toEqual(["Let it go", "Put it back"]);
    for (const c of [words, moved, gone]) expect(planOf(c, "theirs", me, 5)).toEqual({ do: "nothing" });
  });

  it("writes mine over theirs from the version on the board now, only the parts that differ", () => {
    expect(planOf(words, "mine", me, 5)).toEqual({ do: "patch", id: "c1", fields: { text: "Ship it Friday", lane: "doing" }, base: card("Ship it Monday") });
    expect(planOf(moved, "mine", me, 5)).toEqual({ do: "patch", id: "c1", fields: { lane: "doing" }, base: card("Same", "done") });
  });

  it("keeps both as my own new card in the lane theirs is in, and puts a removed card back with its first author", () => {
    expect(planOf(words, "both", me, 5)).toEqual({ do: "add", card: { t: "card", text: "Ship it Friday", lane: "ideas", by: me, at: 5 } });
    expect(planOf(gone, "back", me, 5)).toEqual({ do: "add", card: { t: "card", text: "Keep me", lane: "ideas", by: { id: "zoe", name: "Zoe" }, at: 5 } });
    expect(settledSaid(words, "both")).toBe("Kept both: yours is a new card beside theirs.");
    expect(settledSaid(words, "theirs")).toBe("Kept Ana’s version.");
  });

  it("keeps only the newest clash of each card, in arrival order", () => {
    const again = { ...words, mine: card("Ship it Thursday") } as Clash;
    expect(queueClash(queueClash(queueClash([], words), moved), again)).toEqual([again]);
    const other = { ...moved, id: "c2" } as Clash;
    expect(queueClash(queueClash([], words), other).map((c) => c.id)).toEqual(["c1", "c2"]);
  });
});

describe("words that differ", () => {
  it("lights only what changed, keeping spaces with their words", () => {
    expect(wordsDiff("Ship it Monday", "Ship it Friday")).toEqual([{ text: "Ship it ", changed: false }, { text: "Friday", changed: true }]);
    expect(wordsDiff("a b", "a b")).toEqual([{ text: "a b", changed: false }]);
    expect(wordsDiff("", "new words")).toEqual([{ text: "new words", changed: true }]);
    expect(wordsDiff("x y z", "")).toEqual([]);
    expect(wordsDiff("Plan the launch party", "Plan the big launch")).toEqual([
      { text: "Plan the ", changed: false }, { text: "big ", changed: true }, { text: "launch", changed: false },
    ]);
  });
  it("joins the pieces back into the new text exactly", () => {
    const next = "Move  the\tretro to\nThursday, after lunch";
    expect(wordsDiff("Move the retro to Wednesday", next).map((p) => p.text).join("")).toBe(next);
  });
});
