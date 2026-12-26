import { describe, expect, it } from "vitest";
import type { CollabEntry } from "@mini/types";
import { teamAnswer } from "./teamAnswer";
import { teamRows, type TeamEntry, type TeamPage } from "./teamPages";
import { teamRoomProblem } from "./teamRoom";
import { searchTeam, searchWords } from "./teamSearch";
import { TAKE_MAX, cleanTake, pageOfTake, spentTakes, takeEntryId, teamTakeProblem, teamTakeRows, type TeamTake } from "./teamTakes";

const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" };
const page = (over: Partial<TeamPage> = {}): TeamPage => ({ v: 1, url: "https://tides.example/tables", title: "Tide tables", at: 1_000, by: asha, ...over });
const take = (over: Partial<TeamTake> = {}): TeamTake => ({ v: 1, take: "Friday is fine", at: 2_000, by: ben, ...over });
const entry = <T extends { by: { id: string } }>(id: string, value: T, by = value.by.id): CollabEntry<T> => ({ id, value, by, seq: 1, at: 1 });
const pagesOf = (all: CollabEntry<unknown>[]) => teamRows(all as CollabEntry<TeamEntry>[], asha.id);
const rowsOf = (all: CollabEntry<unknown>[]) => teamTakeRows(all, pagesOf(all), asha.id);

it("goes as one plain line, never cut inside a character", () => {
  expect(cleanTake("  Friday\n is\u202e fine ")).toBe("Friday is fine");
  const wave = cleanTake(`x${"🌊".repeat(TAKE_MAX)}`);
  expect(wave).toBe(`x${"🌊".repeat(Math.floor((TAKE_MAX - 1) / 2))}`);
  expect(teamTakeProblem("h:tide:one1", take({ take: wave }))).toBeNull();
});

it("is believed only in the form it is sent in", () => {
  const id = takeEntryId("p:tide", "one1");
  expect(id).toBe("h:tide:one1");
  expect(pageOfTake(id)).toBe("p:tide");
  expect(teamRoomProblem(id, take())).toBeNull();
  expect(teamTakeProblem("q:tide:one1", take())).toBeUndefined();
  for (const [at, bad] of [["h:tide", take()], [id, take({ take: "" })], [id, take({ take: "two\nlines" })], [id, take({ take: "x".repeat(TAKE_MAX + 1) })], [id, take({ at: 0 })], [id, null]] as const)
    expect(teamRoomProblem(at, bad), JSON.stringify(bad)?.slice(0, 60)).toEqual(expect.any(String));
});

describe("the takeaways of each page", () => {
  it("are one for each person, in order, and only from who wrote them", () => {
    const all = [entry("p:tide", page()), entry("h:tide:mine", take({ by: asha, at: 9_000 })), entry("h:tide:old1", take({ take: "Not sure", at: 1_500 })), entry("h:tide:new1", take()), entry("h:tide:forged", take({ at: 99_000 }), "u_eve"), entry("h:gone:one1", take())];
    expect(rowsOf(all)).toEqual({ "p:tide": [expect.objectContaining({ id: "h:tide:new1", mine: false }), expect.objectContaining({ id: "h:tide:mine", mine: true })] });
    expect(rowsOf([...all].reverse())).toEqual(rowsOf(all));
  });
  it("are together when two people added the page at once", () => {
    const all = [entry("p:tide", page()), entry("p:tide2", page({ at: 1_001, by: ben, url: "https://www.tides.example/tables/" })), entry("h:tide:one1", take({ by: asha })), entry("h:tide2:two2", take({ at: 3_000 }))];
    expect(rowsOf(all)["p:tide"]?.map((t) => t.id)).toEqual(["h:tide:one1", "h:tide2:two2"]);
  });
  it("find their page in the team’s search, and are told to an agent with who wrote each", () => {
    const all = [entry("p:tide", page()), entry("h:tide:one1", take()), entry("h:tide:mine", take({ by: asha, take: "Take the early boat", at: 3_000 }))];
    const lists = { pages: pagesOf(all), passages: {}, takes: rowsOf(all), groups: [], links: [], sites: [], watches: [] };
    expect(searchTeam(lists, searchWords("early boat")).pages.map((p) => p.id)).toEqual(["p:tide"]);
    expect(searchTeam(lists, searchWords("late boat")).pages).toEqual([]);
    expect(teamAnswer({ me: asha.id, place: "Harbour", readAt: 1, entries: all }, 4_000).pages[0]?.takeaways).toEqual([{ by: "Ben", text: "Friday is fine" }, { by: "you", text: "Take the early boat" }]);
  });
});

it("lets go of one’s own on pages that are gone, but not at once", () => {
  const all = [entry("p:tide", page()), entry("h:tide:one1", take({ by: asha })), entry("h:gone:mine", take({ by: asha })), entry("h:gone:bens", take()), entry("h:gone:late", take({ by: asha, at: 3_600_000 }))];
  expect(spentTakes(all, asha.id, 3_700_000)).toEqual(["h:gone:mine"]);
});
