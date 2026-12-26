// Creative's features where they meet: own lanes, card details, days on the timeline, the lists and pictures of many sessions.
import { describe, expect, it } from "vitest";
import type { WorkBoardNote } from "@mini/sdk";
import { questionLane } from "../src/askLink";
import { lockedWords, straysWords } from "../src/bring";
import { carriedCards } from "../src/carry";
import { storyOf } from "../src/catchMeUp";
import { copiesOf } from "../src/copyCards";
import { boardBackPlan, sessionBoardOf } from "../src/fromBoard";
import { sessionPrefill } from "../src/handoff";
import { sayStep, shelfOf, shelfProblem } from "../src/history";
import { laneEntryId, lanesIn, type LaneItem } from "../src/laneItems";
import { boardOf, removalOf, validItem, type Card, type Entry, type Item } from "../src/model";
import { readSession } from "../src/outcomes";
import { recapParts } from "../src/recapOrder";
import { peekSession } from "../src/sessionChoices";
import { whenId, type When } from "../src/timelineItems";
import { whensOf } from "../src/cardDays";
import { sharedRoom } from "./support/sharedRoom";

const ANA = { id: "ana", name: "Ana" }, BEN = { id: "ben", name: "Ben" }, NOW = Date.now();
const card = (id: string, lane: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane, by: BEN, at: NOW - 1000 + id.charCodeAt(0), ...o } });
const lane = (id: string, title: string, o: Partial<LaneItem> = {}): Entry<Item> => ({ id: laneEntryId(id), value: { t: "lane", title, color: "", pos: 9000, gone: "", by: BEN, at: 1, ...o } });
const when = (id: string, o: Partial<When> = {}): Entry<Item> => ({ id: whenId(id), value: { t: "when", card: id, start: "2027-01-04", end: "2027-01-08", who: BEN, by: BEN, at: 5, ...o } });
const RISKS = "own-risks01";
const view = (entries: Entry<Item>[], id: string) => boardOf(entries, "brainstorm", ANA.id).lanes.flatMap((l) => l.cards).filter((c) => c.id === id);

describe("a card's days on the timeline go where the card goes", () => {
  it("leave with it when it is deleted, and come back from the shelf of removed cards", () => {
    const all = [card("a", "ideas"), when("a"), card("b", "ideas"), when("b")];
    expect(removalOf(all, "a").map((o) => o.id).sort()).toEqual(["a", whenId("a")]);
    const [shelf] = shelfOf(all.slice(0, 2).map((e) => ({ id: e.id, before: e.value })), BEN, 40);
    expect([shelf?.items.map((i) => i.id), shelfProblem(shelf)]).toEqual([["a", whenId("a")], null]);
  });
  it("are copied with it to another session, but not while it was taken off the timeline", () => {
    const all = [card("a", "ideas"), when("a"), card("b", "ideas"), when("b", { off: true, end: null, who: null })];
    const [a, b] = copiesOf([...view(all, "a"), ...view(all, "b")], "brainstorm", ANA, 50, ((n) => () => `new${++n}`)(0), undefined, undefined, [], whensOf(all));
    expect(a?.more).toEqual([{ op: "set", id: whenId("new1"), value: { t: "when", card: "new1", start: "2027-01-04", end: "2027-01-08", who: BEN, by: ANA, at: 50 } }]);
    for (const m of a?.more ?? []) expect(validItem(m.id, m.value)).toBeNull();
    expect(b).not.toHaveProperty("more");
  });
  it("are named in the list of changes, and so is a lane", () => {
    const say = (id: string, before?: Item, after?: Item) => sayStep({ touches: [{ id, ...(before ? { before } : {}), ...(after ? { after } : {}) }], at: 1 }, (l) => l, () => "Print the signs");
    const on = when("a").value, off = when("a", { off: true }).value;
    expect(say(whenId("a"), undefined, on)).toMatchObject({ what: "put on the timeline", card: "Print the signs" });
    expect(say(whenId("a"), on, when("a", { end: null }).value).what).toBe("changed the dates of");
    expect([say(whenId("a"), on, off).what, say(whenId("a"), on).what]).toEqual(["took off the timeline", "took off the timeline"]);
    const was = lane(RISKS, "Risks").value;
    expect(say(laneEntryId(RISKS), undefined, was).what).toBe("changed the lane “Risks”");
    expect(say(laneEntryId(RISKS), was, lane(RISKS, "Risks", { gone: "ideas" }).value).what).toBe("removed the lane “Risks”");
    expect(say(laneEntryId(RISKS), lane(RISKS, "Risks", { gone: "ideas" }).value, was).what).toBe("brought back the lane “Risks”");
  });
});

describe("lanes that people named, added or took off", () => {
  it("take a copied card in the session that has them, and one that was taken off sends it on", () => {
    const all = [lane(RISKS, "Risks"), card("a", RISKS), card("b", "decided")], cards = [...view(all, "a"), ...view(all, "b")];
    const to = (there: Entry<Item>[]) => copiesOf(cards, "brainstorm", ANA, 50, () => "x", undefined, undefined, there).map((m) => m.card.lane);
    expect(to([])).toEqual(["ideas", "decided"]);
    expect(to([lane(RISKS, "Risks"), lane("decided", "Decided", { gone: "shortlist" })])).toEqual([RISKS, "shortlist"]);
  });
  it("are the lanes that cards from another project go into, and are named so", () => {
    const lanes = lanesIn([lane("ideas", "Thoughts", { pos: 1 }), lane("decided", "Decided", { gone: "ideas" }), lane(RISKS, "Risks")], "brainstorm");
    const cards = [{ text: "x", lane: "decided" }, { text: "y", lane: RISKS }];
    expect(carriedCards(cards, "brainstorm", ANA, 1, () => "i", lanes).map((c) => c.card.lane)).toEqual(["ideas", RISKS]);
    expect(straysWords(cards, "brainstorm", lanes)).toBe("Cards whose lane is not here go to Thoughts.");
    expect(lockedWords(cards, "brainstorm", (l) => l === "ideas", lanes)).toBe("Thoughts is locked here for now, so no cards can go there.");
  });
  it("match the frames of a board the session was put on, and a card whose lane was taken off has not moved there", () => {
    const all = [lane("ideas", "Thoughts", { pos: 1 }), lane("shortlist", "Shortlist", { gone: "ideas" }), lane(RISKS, "Risks"), card("a", "shortlist"), card("b", "ideas")], { cards, lanes } = sessionBoardOf(all, "brainstorm");
    const note = (id: string, text: string, at: string): WorkBoardNote => ({ id, text, lane: at, at: 1 });
    const plan = boardBackPlan([note("n1", "Card a", "Thoughts"), note("n2", "Card b", "Risks"), note("n3", "New one", "Risks")], cards, "brainstorm", undefined, lanes);
    expect(plan.moved.map((m) => [m.card, m.to])).toEqual([["b", RISKS]]);
    expect(plan.added.map((m) => [m.text, m.laneTitle])).toEqual([["New one", "Risks"]]);
  });
  it("are what a new card is offered from another app, and where a question from Builder goes", async () => {
    const room = sharedRoom([lane("agenda", "Today", { pos: 1 }), lane(RISKS, "Risks")]);
    const seen = await peekSession({ room: async () => room.as(ANA) } as never, "k", "s1");
    expect(seen.lanes?.("meeting").map((l) => l.title)).toEqual(["Today", "Notes", "Actions", "Risks"]);
    expect(await peekSession({ room: async () => sharedRoom([card("a", "agenda")]).as(ANA) } as never, "k", "s1")).toEqual({ state: "ok" });
    expect(questionLane("review", lanesIn([lane("question", "Questions", { gone: "good" })], "review"))).toBe(lanesIn([], "review")[0]?.id);
  });
  it("come after what was decided in what an app is made from", () => {
    const board = boardOf([lane(RISKS, "Risks", { pos: 1 }), card("a", RISKS), card("b", "decided")], "brainstorm", ANA.id), words = sessionPrefill({ session: "s", title: "Plan", kind: "brainstorm" }, board, false);
    expect(words.indexOf("Decided:")).toBeGreaterThan(0);
    expect(words.indexOf("Risks:")).toBeGreaterThan(words.indexOf("Decided:"));
  });
  it("do not take the place of what was decided in the recap and the report", () => {
    const board = boardOf([lane(RISKS, "Risks", { pos: 1 }), card("a", RISKS), card("b", "decided")], "brainstorm", ANA.id);
    expect(recapParts("brainstorm", board).filter((p) => p.cards.length > 0).map((p) => [p.title, p.stage])).toEqual([["Decided", "agreed"], ["Risks", "rest"]]);
  });
  it("are called by their own name in what somebody missed", () => {
    const told = (extra: Entry<Item>[]) => {
      const entries = [...extra, card("a", "decided", { at: NOW - 100 })];
      return storyOf({ mode: "away", since: NOW - 5000, now: NOW, entries, board: boardOf(entries, "brainstorm", ANA.id), me: ANA.id, veiled: false, live: null, round: null, comings: [] })?.beats.map((b) => b.text).join(" ");
    };
    expect(told([])).toContain("Decided: “Card a”");
    expect(told([lane("decided", "We go with", { pos: 3000 })])).toContain("We go with: “Card a”");
  });
});

it("tells nothing of a session whose host asks people to knock, to someone who is still outside", async () => {
  const shared = sharedRoom([card("a", "decided")]), at = (inside: string[]) => ({
    room: async () => ({ ...shared.as(ANA), presence: () => [{ id: BEN.id, name: "Ben", hue: 1, live: { "creative.door": { since: 1, in: inside, no: [] } } }] }),
  }) as never;
  const row = { session: "s1", kind: "brainstorm" } as never;
  expect(await readSession(at([BEN.id]), "k", { row })).toMatchObject({ items: [], cards: 0, until: expect.any(Number) });
  expect((await readSession(at([BEN.id, ANA.id]), "k", { row }))?.items.map((f) => f.card)).toEqual(["a"]);
});
