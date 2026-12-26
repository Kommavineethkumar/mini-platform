// The lanes of a session used again (laneShape.ts): in a saved template, and in another project.
import { expect, it, describe } from "vitest";
import type { MiniCollab } from "@mini/sdk";
import { carryShape, readCarry, shapeWords, takeCarry } from "../src/carry";
import { addLane, changeLane, laneEntryId, layoutOf, moveLane, removeLane, type LaneWrite } from "../src/laneItems";
import { isShape, shapeLanes, shapeOf, shapeWrites } from "../src/laneShape";
import { boardOf, LANES, validItem, type Entry, type Item } from "../src/model";
import { cardsOfSession, madeTemplates, PLAIN_WARMUP, savedOf, savedProblem, stepsFromGuide, stepsFromLanes } from "../src/saved";
import { laneIndex, placedCards, startTemplate } from "../src/templates";

const by = { id: "me", name: "Rico" }, ana = { id: "ana", name: "Ana" };
const holding = (entries: Entry<Item>[], ...writes: LaneWrite[]): Entry<Item>[] => {
  const m = new Map(entries.map((e) => [e.id, e.value]));
  for (const w of writes) { expect(validItem(w.id, w.value)).toBeNull(); m.set(w.id, w.value); }
  return [...m].map(([id, value]) => ({ id, value }));
};
const OWN = "own-aaaaaaa";
/** Wild ideas (teal), Later, Decided: Ideas renamed, one added, Shortlist taken off, Decided last. */
const changed = (): Entry<Item>[] => {
  const lay = (e: Entry<Item>[]) => layoutOf(e, "brainstorm");
  let e = holding([], changeLane(lay([]), "ideas", { title: "Wild ideas", color: "teal" }, by, 1) as LaneWrite);
  e = holding(e, ...addLane(lay(e), { id: OWN, title: "Later", color: "red" }, by, 2, 1));
  return holding(e, removeLane(lay(e), "shortlist", "ideas", by, 3) as LaneWrite);
};
const SHAPE = [{ id: "ideas", title: "Wild ideas", color: "teal" as const }, { id: OWN, title: "Later", color: "red" as const }, { id: "decided", title: "Decided" }];

describe("the shape of a session's lanes", () => {
  it("is the lanes on its board, and nothing about who made them or what was taken off", () => {
    expect(shapeOf(changed(), "brainstorm")).toEqual(SHAPE);
    expect(JSON.stringify(shapeOf(changed(), "brainstorm"))).not.toMatch(/Rico|Shortlist/);
  });
  it("is nothing for a session nobody changed, or one that was changed back", () => {
    expect(shapeOf([], "brainstorm")).toBeUndefined();
    const e = holding([], ...moveLane(layoutOf([], "brainstorm"), "decided", 0, by, 1));
    expect(shapeOf(e, "brainstorm")).toHaveLength(3);
    expect(shapeOf(holding(e, ...moveLane(layoutOf(e, "brainstorm"), "decided", 2, by, 2)), "brainstorm")).toBeUndefined();
  });
  it("gives a new session the same lanes, with what was taken off waiting in Edit lanes", () => {
    const e = holding([], ...shapeWrites("brainstorm", SHAPE, ana, 9)), l = layoutOf(e, "brainstorm");
    expect(shapeOf(e, "brainstorm")).toEqual(SHAPE);
    expect(l.gone.map((g) => g.title)).toEqual(["Shortlist"]);
    expect(e.every((x) => (x.value as { by: unknown }).by === ana)).toBe(true);
    // Its last lane may be one of its own alone.
    const one = holding([], ...shapeWrites("brainstorm", [SHAPE[1] as (typeof SHAPE)[1]], ana, 9));
    expect(boardOf(one, "brainstorm", "ana").lanes.map((x) => x.lane.title)).toEqual(["Later"]);
    expect(shapeWrites("brainstorm", undefined, ana, 9)).toEqual([]);
    expect(shapeLanes("review")).toBe(LANES.review);
  });
  it("is read strictly", () => {
    expect(isShape("brainstorm", SHAPE)).toBe(true);
    for (const bad of [null, [], {}, [...SHAPE, SHAPE[0]], [{ id: "good", title: "Another kind's" }], [{ id: "ideas", title: " " }], [{ id: "ideas", title: "x".repeat(33) }], [{ id: "ideas", title: "a\nb" }],
      [{ id: "ideas", title: "A", color: "gold" }], [{ id: "ideas", title: "A", by }], [{ title: "A" }], Array.from({ length: 9 }, (_, i) => ({ id: `own-aaaaaa${i}`, title: "A" }))]) expect(isShape("brainstorm", bad), JSON.stringify(bad)).toBe(false);
  });
});

describe("a saved template", () => {
  const choice = { name: "Our ideas", line: "", kind: "brainstorm" as const, moment: "ideas" as const, warmup: PLAIN_WARMUP };
  it("keeps the session's own lanes, with its cards and steps in them", () => {
    const cards = cardsOfSession("brainstorm", [{ lane: "decided", text: "Go" }, { lane: OWN, text: "Not now" }, { lane: "shortlist", text: "Gone" }], SHAPE);
    expect(cards).toEqual([{ lane: OWN, text: "Not now" }, { lane: "decided", text: "Go" }]);
    const steps = stepsFromLanes("brainstorm", SHAPE);
    expect(steps.map((s) => [s.lane, s.say])).toEqual([["ideas", "Everyone adds to Wild ideas."], [OWN, "Everyone adds to Later."], ["decided", expect.stringContaining("Everyone adds to Decided. ")]]);
    expect(stepsFromGuide("brainstorm", { steps: [{ name: "Park it", minutes: 5, lane: OWN }] }, SHAPE).steps[0]?.lane).toBe(OWN);
    const { entry, problem } = savedOf({ ...choice, lanes: SHAPE, steps, cards }, by, 5);
    expect([problem, savedProblem(JSON.parse(JSON.stringify(entry)))]).toEqual([null, null]);
    const [made] = madeTemplates([{ id: "t", value: entry }]);
    expect(made?.lanes).toEqual(SHAPE);
    expect(made && placedCards(made)).toEqual(cards);
    expect(laneIndex("brainstorm", "decided", SHAPE)).toBe(2);
  });
  it("from before lanes could be changed reads as it did, and one with lanes that cannot be read is left out", () => {
    const { entry } = savedOf({ ...choice, steps: stepsFromLanes("brainstorm"), cards: [{ lane: "shortlist", text: "A" }] }, by, 5);
    expect(entry && "lanes" in entry).toBe(false);
    expect(madeTemplates([{ id: "old", value: entry }])[0]).toMatchObject({ cards: [{ lane: "shortlist", text: "A" }] });
    expect(savedProblem({ ...entry, lanes: [{ id: "ideas", title: "" }] })).toBe("The template's lanes cannot be read.");
    // A card in a lane that this template does not have.
    expect(savedProblem({ ...entry, lanes: SHAPE })).not.toBeNull();
  });
  it("starts a session with those lanes, written with its cards in one step", async () => {
    const batches: { id: string; value: Item }[][] = [];
    const collab = { room: async () => ({ readOnly: false, batch: async (ops: { id: string; value: Item }[]) => { batches.push(ops); }, close: () => {} }) } as unknown as MiniCollab;
    const list = { update: async () => {} };
    await startTemplate(list as never, collab, { template: { id: "t", name: "Our ideas", kind: "brainstorm", lanes: SHAPE }, title: "Again", steps: stepsFromLanes("brainstorm", SHAPE), cards: [{ lane: OWN, text: "Not now" }] }, ana, 9, 0.5, () => "c1");
    expect(batches).toHaveLength(1);
    const room = (batches[0] ?? []).map(({ id, value }) => ({ id, value }));
    expect(boardOf(room, "brainstorm", "ana").lanes.map((l) => [l.lane.title, l.lane.color, l.cards.length])).toEqual([["Wild ideas", "teal", 0], ["Later", "red", 1], ["Decided", undefined, 0]]);
  });
});

describe("Use this shape in another project", () => {
  const NOW = 1_800_000_000_000, ID = "abcdefgh12";
  it("carries the lanes apart from what may go anywhere, so their names stay where words stay", async () => {
    const c = carryShape("brainstorm", null, ID, NOW, SHAPE), asks: Record<string, unknown>[] = [];
    const { mini } = await import("@mini/sdk");
    const places = Object.getOwnPropertyDescriptor(mini, "places");
    Object.defineProperty(mini, "places", { configurable: true, value: { take: async (a: Record<string, unknown>) => { asks.push(a); return { ok: true }; } } });
    try { await takeCarry(c, "Names"); await takeCarry(carryShape("brainstorm", null, ID, NOW), "Names"); } finally { if (places) Object.defineProperty(mini, "places", places); else delete (mini as { places?: unknown }).places; }
    expect(JSON.stringify(asks[0]?.params)).not.toMatch(/Wild|Later|lanes/);
    expect(readCarry(asks[0]?.withWords, NOW)?.lanes).toEqual(SHAPE);
    expect(readCarry(asks[0]?.params, NOW)?.lanes).toBeUndefined();
    expect(asks[1]).not.toHaveProperty("withWords");
  });
  it("says which lanes come, and reads lanes it cannot use as those of the kind", () => {
    expect(shapeWords({ kind: "brainstorm", lanes: SHAPE })).toContain("Comes with the lanes Wild ideas, Later and Decided, and no cards.");
    const c = readCarry({ carry: { ...carryShape("brainstorm", null, ID, NOW), lanes: [{ id: "good", title: "x" }] } }, NOW);
    expect(c).not.toBeNull();
    expect(c?.lanes).toBeUndefined();
  });
  it("keeps the ids that lanes have in a session", () => { expect(shapeWrites("brainstorm", SHAPE, by, 1).map((w) => w.id)).toContain(laneEntryId(OWN)); });
});
