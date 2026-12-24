// The events a session led to on the Schedule (plans.ts): what the room may hold, what is read of an answer, which events show, and
// who puts one in the room, once.
import { describe, expect, it } from "vitest";
import { boardOf, recapText, removalOf, validItem, type Entry, type Item } from "../src/model";
import { planId, type PlanItem } from "../src/planItems";
import { keptPlans, nextLine, planTime, plansOf, planWrites, readPlans, toAsk, type Plan } from "../src/plans";
import { recapNote } from "../src/recapNote";
import { takenUp } from "../src/sessionInStep";

const HOUR = 3_600_000, NOW = new Date(2026, 11, 24, 9).getTime(), at = (days: number, hour: number) => new Date(2026, 11, 24 + days, hour).getTime();
const asha = { id: "me", name: "Asha" }, ben = { id: "u2", name: "Ben" };
const plan = (over: Partial<PlanItem> = {}): PlanItem => ({ t: "planned", event: "e1", title: "Follow-up: Offsite", start: at(7, 15), end: at(7, 16), by: ben, at: 1, ...over });
const card = (text = "Book the boat"): Item => ({ t: "card", text, lane: "decided", by: ben, at: 1 });
const event = (over: object = {}) => ({ id: "e1", start: at(7, 15), end: at(7, 16), title: "Follow-up: Offsite", params: { session: "s1" }, ...over });
const read = (events: object[], asked: string[] = [], more: object = {}) => { const a = readPlans({ events, ...more }, "s1", asked.map((e) => plan({ event: e }))); if (!a) throw new Error("no answer"); return a; };
const all = () => true;

describe("in the room", () => {
  it("keeps one event at its own place, with its words, its times and nothing else", () => {
    expect(validItem(planId("e1"), plan())).toBeNull();
    expect(validItem(planId("e1"), plan({ card: "c1" }))).toBeNull();
    const bad: [string, unknown][] = [
      ["planned:e2", plan()], ["e1", plan()], ["planned:c1", card()], ["planned:e1", { ...plan(), notes: "x" }], ["planned:e1", { ...plan(), private: true }], ["planned:e1", plan({ title: " " })], ["planned:e1", plan({ title: "x".repeat(121) })],
      ["planned:", plan({ event: "" })], ["planned:e1", plan({ card: "" })], ["planned:e1", plan({ end: at(7, 15) })], ["planned:e1", plan({ start: 1.5 })], ["planned:e1", { ...plan(), by: undefined }],
    ];
    for (const [id, value] of bad) expect(validItem(id, value), JSON.stringify([id, value])).toBeTypeOf("string");
  });

  it("goes with its card, and is no card, vote or count; a card with one is somebody's", () => {
    const entries: Entry<Item>[] = [{ id: "c1", value: card() }, { id: planId("e1"), value: plan({ card: "c1" }) }, { id: planId("e2"), value: plan({ event: "e2" }) }];
    expect(removalOf(entries, "c1").map((o) => o.id)).toEqual(["c1", "planned:e1"]);
    expect(removalOf(new Set(entries), "c1").map((o) => o.id)).toEqual(["c1", "planned:e1"]);
    expect(boardOf(entries, "brainstorm", "me")).toMatchObject({ cards: 1, votes: 0 });
    expect([takenUp(entries, "c1"), takenUp(entries, "c2")]).toEqual([true, false]);
  });
});

describe("an answer", () => {
  it("is read strictly, and what is from another session or from no card is not this one's", () => {
    for (const no of [null, "x", {}, { events: "x" }]) expect(readPlans(no, "s1")).toBeNull();
    const a = read([event(), event({ id: "e2", params: { session: "s2" } }), event({ id: "e3", params: { session: "s1", card: "../x" } }), event({ id: "e4", end: 1 }), event({ id: "e5", start: "soon" }), event({ id: "" }), null as never,
      event({ id: "e6", params: { session: "s1", card: "c1" } }), event({ id: "e7", params: undefined }), event({ id: "e8", title: undefined, private: true })], ["e7"], { incomplete: true });
    expect([...a.events.keys()]).toEqual(["e1", "e6", "e7", "e8"]);
    expect([a.events.get("e6")?.card, a.events.get("e7")?.made, a.events.get("e8")?.mine, a.whole]).toEqual(["c1", false, true, false]);
  });

  it("asks for at most 50, the latest ones", () => {
    const many = Array.from({ length: 60 }, (_, i) => plan({ event: `e${i}`, start: at(i, 9), end: at(i, 10) }));
    const ids = toAsk(many).map((p) => p.event);
    expect([ids.length, ids[0], ids.includes("e9"), ids.includes("e10")]).toEqual([50, "e59", false, true]);
  });
});

describe("what shows", () => {
  it("is what the room has without an answer, soonest first, and nothing that is over or whose card is gone", () => {
    const kept = [plan(), plan({ event: "e2", card: "c1", start: at(1, 9), end: at(1, 10) }), plan({ event: "e3", start: at(-1, 9), end: at(-1, 10) }), plan({ event: "e4", card: "gone" }), plan({ event: "e5", start: NOW - HOUR, end: NOW + HOUR })];
    expect(plansOf(kept, null, (c) => c === "c1", NOW).map((p) => p.event)).toEqual(["e5", "e2", "e1"]);
  });

  it("goes by this person's own Schedule: where it is now, its Only me events, and not one it knows is gone", () => {
    const kept = [plan(), plan({ event: "e2" }), plan({ event: "e3" })];
    const answer = [event({ start: at(8, 10), end: at(8, 11), title: "Offsite, part two", params: undefined }), { id: "m1", start: at(2, 9), end: at(2, 10), private: true, params: { session: "s1" } }];
    // e3 came while Schedule was being asked, so its absence says nothing.
    expect(plansOf(kept, read(answer, ["e1", "e2"]), all, NOW)).toEqual([
      { event: "m1", start: at(2, 9), end: at(2, 10), mine: true },
      { event: "e3", title: "Follow-up: Offsite", start: at(7, 15), end: at(7, 16) },
      { event: "e1", title: "Offsite, part two", start: at(8, 10), end: at(8, 11) },
    ]);
    expect(plansOf(kept, read(answer, ["e1", "e2"], { incomplete: true }), all, NOW).map((p) => p.event)).toContain("e2");
    // Written again by its maker since this person's Schedule was asked: the room has the news.
    expect(plansOf([plan({ start: at(9, 9), end: at(9, 10), at: 2 })], read([event()], ["e1"]), all, NOW)[0]?.start).toBe(at(9, 9));
    expect(plansOf([plan({ at: 2 })], read([], ["e1"]), all, NOW)).toHaveLength(1);
    // Moved to a time that is over, though the room does not know yet.
    expect(plansOf([plan()], read([event({ start: at(-1, 9), end: at(-1, 10) })], ["e1"]), all, NOW)).toEqual([]);
  });
});

describe("what goes into the room", () => {
  const room = (rows: Record<string, { value: Item; seq: number; pending?: boolean }> = {}) => (id: string) => rows[id];
  const writes = (events: object[], rows?: Parameters<typeof room>[0]) => planWrites(read(events), room(rows), asha, NOW);

  it("is an event others can see that this person's Schedule says is from here, once", () => {
    expect(writes([event()])).toEqual([{ id: "planned:e1", value: plan({ by: asha, at: NOW }), ifSeq: 0 }]);
    expect(writes([event({ params: { session: "s1", card: "c1" } })], { c1: { value: card(), seq: 1 } })[0]?.value).toEqual(plan({ card: "c1", by: asha, at: NOW }));
    for (const w of writes([event()])) expect(validItem(w.id, w.value)).toBeNull();
    // Heard of by its id alone, Only me, without words, or from a card that is gone.
    expect(writes([event({ params: undefined }), event({ id: "e2", private: true, title: undefined }), event({ id: "e3", private: true }), event({ id: "e4", title: undefined }), event({ id: "e5", params: { session: "s1", card: "c1" } })])).toEqual([]);
    expect(writes([event({ id: "x".repeat(256) })])).toEqual([]);
  });

  it("is written again only by who wrote it, and only when its words or times are others", () => {
    const mine = { "planned:e1": { value: plan({ by: asha, card: "c1" }), seq: 7 }, c1: { value: card(), seq: 1 } };
    const from = { params: { session: "s1", card: "c1" } };
    expect(writes([event(from)], mine)).toEqual([]);
    expect(writes([event({ ...from, start: at(8, 9), end: at(8, 10) })], mine)).toEqual([{ id: "planned:e1", value: plan({ by: asha, card: "c1", start: at(8, 9), end: at(8, 10), at: NOW }), ifSeq: 7 }]);
    expect(writes([event({ ...from, title: "Offsite" })], mine)).toHaveLength(1);
    expect(writes([event({ ...from, title: "Offsite" })], { ...mine, "planned:e1": { ...mine["planned:e1"], pending: true } })).toEqual([]);
    expect(writes([event({ start: at(8, 9), end: at(8, 10) })], { "planned:e1": { value: plan(), seq: 7 } })).toEqual([]);
  });
});

it("says a day and time as the person's own clock reads, with the year only when it is another", () => {
  const plain = (s: string) => s.replace(/\u202f/g, " ");
  expect(plain(planTime(at(7, 15), NOW, "en-US"))).toBe("Thu, Dec 31, 3:00 PM");
  expect(plain(planTime(at(7, 15), NOW, "en-GB"))).toMatch(/^Thu,? 31 Dec,? 15:00$/);
  expect(plain(planTime(at(9, 15), NOW, "en-US"))).toBe("Sat, Jan 2, 2027, 3:00 PM");
});

it("the summary and the note say once when the follow-up is, and never an Only me one", () => {
  const shown: Plan[] = [{ event: "m", start: at(1, 9), end: at(1, 10), mine: true }, { event: "e", start: at(2, 9), end: at(2, 10), title: "T" }];
  const next = nextLine(shown), board = boardOf([{ id: "c1", value: card() }], "brainstorm", "me");
  expect([next, nextLine(shown.slice(0, 1)), nextLine([])]).toEqual([`Next: ${planTime(at(2, 9))}`, "", ""]);
  expect(recapText("Offsite", "brainstorm", board, "today", undefined, undefined, next).split("\n")[2]).toBe(`Brainstorm · today · 1 card · ${next}`);
  expect(recapNote("brainstorm", board, false, "today", "", undefined, undefined, next).split("\n")[0]).toBe(`Brainstorm · today · 1 card · ${next}`);
  expect(recapText("Offsite", "brainstorm", board, "today").split("\n")[2]).toBe("Brainstorm · today · 1 card");
});

it("finds the kept ones among everything a room holds", () => {
  expect(keptPlans([{ id: "c1", value: card() }, { id: "planned:e1", value: plan() }])).toEqual([plan()]);
});
