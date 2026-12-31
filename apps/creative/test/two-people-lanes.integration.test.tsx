// @vitest-environment happy-dom
// Two people changing a session's lanes at the same time, each with their own Mini and one Portal between them
// (tools/e2e/two-people.ts): one name, colour, place or removal never quietly undoes another of the same lane.
import { afterEach, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { laneEntryId, layoutOf } from "../src/laneItems";
import type { Item } from "../src/model";
import { validItem } from "../src/model";
import type { Room } from "../src/rooms";
import { LANE_PASSED, laneOvertaken, useLaneTools, type LaneTools } from "../src/useLaneTools";
import type { Removed } from "../src/undo";

const offs: (() => void)[] = [];
afterEach(() => { for (const off of offs.splice(0)) off(); });

/** The lanes as one person has them, with the notices they were given. */
async function lanesOf(mini: Mini) {
  const room = (await mini.collab.room("s.lanes", { validate: validItem })) as unknown as Room<Item>, me = mini.collab.scope().self ?? { id: "", name: "" };
  const at = { tools: undefined as LaneTools | undefined, undo: undefined as Removed<Item> | undefined, said: [] as string[], failed: 0 };
  const layout = () => layoutOf(room.entries(), "brainstorm"), div = document.createElement("div");
  const free = () => true, none = () => 0, track = <T,>(p: Promise<T>) => p, say = (t: string) => { at.said.push(t); };
  const failed = () => () => { at.failed++; }, offerUndo = (_r: unknown, removed: Removed<Item>) => { at.undo = removed; return () => true; }, dropUndo = () => { at.undo = undefined; };
  function Probe() { at.tools = useLaneTools({ on: true, room, kind: "brainstorm", layout: layout(), me, cardsIn: none, isFree: free, track, failed, offerUndo, dropUndo, notice: say, said: say }); return null; }
  await act(async () => { render(h(Probe, {}), div); });
  offs.push(() => { render(null, div); room.close(); });
  const lane = (id: string) => layout().lanes.find((l) => l.id === id);
  const does = async (what: (t: LaneTools) => void) => { await act(async () => { if (at.tools) what(at.tools); }); };
  return { room, at, layout, lane, does };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("keeps both changes to one lane, and of two names the one that came first, said to whoever was late", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: ["dev.mini.creative"], project: "Launch" });
  try {
    const [a, b] = await Promise.all(["Asha", "Ben"].map(async (n) => lanesOf(await t.of(n).mini("dev.mini.creative"))));
    if (!a || !b) throw new Error("Someone is missing");
    const both = (what: string, is: () => boolean) => until(what, is, 20_000);

    // Nobody has touched these lanes yet. Ben is offline while Asha works on.
    await t.of("Ben").offline();
    await b.does((x) => x.color("ideas", "teal"));
    await b.does((x) => x.move("decided", 0));
    await a.does((x) => x.rename("ideas", "Wild thoughts"));
    await a.does((x) => x.remove("decided"));
    await until("Asha's changes at the Portal", () => a.room.entries().length === 2 && a.room.entries().every((e) => !e.pending));
    await t.of("Ben").online();
    await both("both to have both changes of Ideas", () => [a, b].every((p) => p.lane("ideas")?.title === "Wild thoughts" && p.lane("ideas")?.color === "teal"));
    await both("Decided to stay off the board", () => [a, b].every((p) => p.lane("decided") === undefined && (p.layout().pos.get("decided") ?? 9) < (p.layout().pos.get("ideas") ?? 0)));

    // The same lane again, now that it has an entry of its own, and a name against a name.
    const refused: string[] = [];
    offs.push(b.room.subscribe("conflict", ({ id }) => { refused.push(id); }));
    await t.of("Ben").offline();
    await b.does((x) => x.rename("ideas", "Ben's name"));
    await b.does((x) => x.color("shortlist", "red"));
    await a.does((x) => x.rename("ideas", "Asha's name"));
    await a.does((x) => x.rename("shortlist", "Best ones"));
    await until("Asha's names at the Portal", () => a.room.entries().every((e) => !e.pending));
    await t.of("Ben").online();
    await both("one name for both", () => [a, b].every((p) => p.lane("ideas")?.title === "Asha's name" && p.lane("ideas")?.color === "teal"));
    await both("Ben's colour with Asha's name", () => [a, b].every((p) => p.lane("shortlist")?.title === "Best ones" && p.lane("shortlist")?.color === "red"));
    expect(refused).toEqual([laneEntryId("ideas")]);

    // Both online, in the same moment, on a lane that has no entry yet.
    await Promise.all([a.does((x) => x.back("decided")), b.does((x) => x.back("decided"))]);
    await both("Decided back", () => [a, b].every((p) => p.lane("decided") !== undefined));
    await t.of("Ben").offline();
    await a.does((x) => x.color("shortlist", "pink"));
    await t.of("Ben").online();
    await b.does((x) => x.rename("shortlist", "Best of all"));
    await both("both changes of Shortlist", () => [a, b].every((p) => p.lane("shortlist")?.title === "Best of all" && p.lane("shortlist")?.color === "pink"));
    await a.does((x) => x.rename("shortlist", "Best ones"));
    await both("Ben to see it", () => b.lane("shortlist")?.title === "Best ones");

    // Taking a change back takes back that change alone.
    await b.does((x) => x.rename("shortlist", "Top"));
    const undo = b.at.undo;
    await both("Asha to see it", () => a.lane("shortlist")?.title === "Top");
    await a.does((x) => x.color("shortlist", "blue"));
    await both("Ben to see the colour", () => b.lane("shortlist")?.color === "blue");
    expect(await undo?.restore?.()).toBe(true);
    await both("the name back and the colour kept", () => [a, b].every((p) => p.lane("shortlist")?.title === "Best ones" && p.lane("shortlist")?.color === "blue"));
    await b.does((x) => x.rename("shortlist", "Top"));
    const late = b.at.undo;
    await both("Asha to see it again", () => a.lane("shortlist")?.title === "Top");
    await a.does((x) => x.rename("shortlist", "Mine"));
    await both("Ben to see it", () => b.lane("shortlist")?.title === "Mine");
    expect(await late?.restore?.()).toBe(false);
    expect(b.at.said).toContain(LANE_PASSED);
    expect([a.at.failed, b.at.failed]).toEqual([0, 0]);
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("keeps both of two changes made online in the same moment, to a lane that nobody had touched", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: ["dev.mini.creative"], project: "Launch" });
  try {
    const [a, b] = await Promise.all(["Asha", "Ben"].map(async (n) => lanesOf(await t.of(n).mini("dev.mini.creative"))));
    if (!a || !b) throw new Error("Someone is missing");
    a.at.tools?.rename("ideas", "Wild thoughts");
    b.at.tools?.color("ideas", "teal");
    await until("both changes for both", () => [a, b].every((p) => p.lane("ideas")?.title === "Wild thoughts" && p.lane("ideas")?.color === "teal"), 20_000);
    expect([a.at.failed, b.at.failed]).toEqual([0, 0]);
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("keeps two quick changes made offline to a lane that nobody had touched, when a teammate changed it too", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: ["dev.mini.creative"], project: "Launch" });
  try {
    const [a, b] = await Promise.all(["Asha", "Ben"].map(async (n) => lanesOf(await t.of(n).mini("dev.mini.creative"))));
    if (!a || !b) throw new Error("Someone is missing");
    await t.of("Ben").offline();
    await b.does((x) => { x.color("ideas", "teal"); x.rename("ideas", "Wild thoughts"); });
    await a.does((x) => x.remove("ideas"));
    await until("Asha's change at the Portal", () => a.room.entries().length === 1 && a.room.entries().every((e) => !e.pending));
    await t.of("Ben").online();
    await until("Ben's changes at the Portal", () => b.room.entries().every((e) => !e.pending), 20_000);
    await a.does((x) => x.back("ideas"));
    await until("the name and the colour for both", () => [a, b].every((p) => p.lane("ideas")?.title === "Wild thoughts" && p.lane("ideas")?.color === "teal"), 20_000);
    expect([a.at.failed, b.at.failed]).toEqual([0, 0]);
  } finally { await t.end(); }
}, 120_000);

it("says what became of a name that came too late, and nothing where both did the same", () => {
  const by = { id: "a", name: "Asha" }, lane = { t: "lane" as const, title: "Mine", color: "" as const, pos: 1, gone: "", by, at: 1 };
  expect(laneOvertaken(lane, { ...lane, title: "Theirs", at: 2 })).toBe("Someone else renamed this lane first, so it is called “Theirs” and not “Mine”.");
  expect(laneOvertaken(lane, { ...lane, gone: "ideas" })).toMatch(/your change of it did not count/);
  expect(laneOvertaken(lane, { ...lane, at: 9, by: { id: "b", name: "Ben" } })).toBeNull();
});
