import { describe, expect, it } from "vitest";
import type { CollabEntry } from "@mini/types";
import type { TeamGroupRow } from "./teamGroups";
import { TEAM_PICKS_MAX, groupPickWords, livePicks, pickedWords, teamPickProblem, teamPickRows, withPick, type TeamPicked } from "./teamPicks";

const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" }, vic = { id: "u_vic", name: "Vic" };
const entry = (id: string, value: unknown, by = (value as { by: { id: string } }).by.id): CollabEntry<unknown> => ({ id, value, by, seq: 1, at: 1 });
const picks = (by: typeof asha, ...list: string[]): TeamPicked => ({ v: 1, picks: list, by });
const choice = (by: typeof asha, page: string) => ({ v: 1, page, at: 1, by });
const row = (id: string, ...pages: string[]): TeamGroupRow => ({ v: 1, name: "Hotels", at: 1, by: asha, id, mine: true, pending: false, pages: pages.map((p) => ({ v: 1, id: p, url: `https://${p}.example/`, title: `Page ${p}`, at: 1, by: asha, mine: true, pending: false })) });
const groups = [row("gone1", "pagea", "pageb"), row("gtwo2", "pagec")];

describe("what is believed of an entry", () => {
  it("takes picks and a choice, and leaves other ids to the rest of the room", () => {
    expect(teamPickProblem("k:u_asha", picks(asha, "gone1:pagea"))).toBeNull();
    expect(teamPickProblem("c:gone1", choice(asha, "pagea"))).toBeNull();
    expect(teamPickProblem("p:pagea", {})).toBeUndefined();
  });
  it.each([
    ["k:u_asha", { v: 1, picks: "all", by: asha }], ["k:u_asha", picks(asha, "https://a.example/?token=1")], ["k:u_asha", picks(asha, ...Array<string>(TEAM_PICKS_MAX + 1).fill("gone1:pagea"))],
    ["k:u_asha", { v: 1, picks: [] }], ["c:gone1", { ...choice(asha, "pagea"), at: "now" }], ["c:gone1", choice(asha, "../x")], ["c:", choice(asha, "pagea")],
  ])("refuses %s when it is not that", (id, value) => { expect(teamPickProblem(id, value)).toEqual(expect.any(String)); });
});

describe("what a group shows", () => {
  it("tells who picked what, me apart, and which page was chosen", () => {
    const got = teamPickRows([entry("k:u_vic", picks(vic, "gone1:pagea")), entry("k:u_ben", picks(ben, "gone1:pagea", "gone1:pagea", "gtwo2:pagec")), entry("k:u_asha", picks(asha, "gone1:pagea")), entry("c:gtwo2", choice(ben, "pagec"))], groups, "u_asha");
    expect(got).toEqual({
      gone1: { pages: { pagea: { mine: true, others: [ben, vic] } } },
      gtwo2: { pages: { pagec: { mine: false, others: [ben] } }, chosen: { page: "pagec", by: ben, mine: false } },
    });
    expect(pickedWords(got.gone1?.pages.pagea)).toBe("Picked by you, Ben and Vic");
    expect(groupPickWords(groups[0] as TeamGroupRow, got.gone1)).toBe("3 picks");
    expect(groupPickWords(groups[1] as TeamGroupRow, got.gtwo2)).toBe("Chosen: Page pagec");
  });
  it("counts nothing written in somebody else's name, on a page that is gone, or in a group that is gone", () => {
    expect(teamPickRows([
      entry("k:u_ben", picks(ben, "gone1:pagea"), "u_vic"), entry("k:u_asha", picks(ben, "gone1:pagea"), "u_ben"), entry("c:gone1", choice(ben, "pagea"), "u_vic"),
      entry("k:u_vic", picks(vic, "gone1:gonep", "gonex:pagea")), entry("c:gtwo2", choice(ben, "gonep")),
    ], groups, "u_asha")).toEqual({});
    expect(pickedWords(undefined)).toBe("");
    expect(groupPickWords(groups[0] as TeamGroupRow, undefined)).toBe("");
  });
});

describe("my picks", () => {
  const live = livePicks(groups);
  it("adds one, once, takes one back, and lets go of pages no group has", () => {
    const one = withPick(undefined, asha, "gone1:pagea", true, live);
    expect(one.picks).toEqual(["gone1:pagea"]);
    expect(withPick(one, asha, "gone1:pagea", true, live).picks).toEqual(["gone1:pagea"]);
    expect(withPick(picks(asha, "gonex:pagez", "gone1:pageb"), asha, "gtwo2:pagec", true, live).picks).toEqual(["gone1:pageb", "gtwo2:pagec"]);
    expect(withPick(one, asha, "gone1:pagea", false, live).picks).toEqual([]);
  });
});
