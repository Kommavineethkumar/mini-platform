import { describe, expect, it } from "vitest";
import type { CollabEntry } from "@mini/types";
import { teamAnswer } from "./teamAnswer";
import { teamRoomProblem } from "./teamRoom";
import { cleanWant, findEntryId, mayBeMeant, spentFinds, teamWantRows, wantNewsWords, wantOfFind, type TeamFind, type TeamWant } from "./teamWants";

const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" };
const want = (over: object = {}): TeamWant => ({ v: 1, want: "The winter ferry timetable", at: 1_000, by: ben, ...over });
const find = (over: object = {}): TeamFind => ({ v: 1, url: "https://ferries.example/winter", title: "Winter ferries", at: 2_000, by: asha, ...over });
const entry = (id: string, value: TeamWant | TeamFind, by = value.by.id): CollabEntry<unknown> => ({ id, value, by, seq: 1, at: 1 });

describe("what the team looks for", () => {
  it("is one plain line, as its writer typed it", () => {
    expect(cleanWant("  The ferry\n timetable\u202e ")).toBe("The ferry timetable");
    expect(teamRoomProblem("a:ferry", want())).toBeNull();
    for (const bad of [{ want: "" }, { want: "two\nlines" }, { want: "x".repeat(201) }, { at: 0 }, { by: undefined }, { v: 2 }]) expect(teamRoomProblem("a:ferry", want(bad))).not.toBeNull();
    expect(teamRoomProblem("a:x", want())).not.toBeNull();
  });
  it("takes only pages that may be shared for an answer", () => {
    expect(findEntryId("a:ferry", "one1")).toBe("b:ferry:one1");
    expect([wantOfFind("b:ferry:one1"), wantOfFind("a:ferry"), wantOfFind("p:ferry")]).toEqual(["a:ferry", undefined, undefined]);
    expect(teamRoomProblem("b:ferry:one1", find())).toBeNull();
    for (const url of ["https://ferries.example/?token=abc", "http://localhost:3000/", "javascript:alert(1)", "https://asha:pw@ferries.example/"]) expect(teamRoomProblem("b:ferry:one1", find({ url }))).not.toBeNull();
  });
  it("shows newest first with its answers in order, each page once, and nothing in somebody else's name", () => {
    const rows = teamWantRows([
      entry("a:ferry", want()), entry("a:tides", want({ at: 5_000, want: "Tide tables", by: asha })), entry("a:forged", want({ at: 9_000 }), "u_mallory"),
      entry("b:ferry:two2", find({ at: 4_000, url: "https://quay.example/", title: "Quay" })), entry("b:ferry:one1", find()), entry("b:ferry:same", find({ at: 3_000 })),
      entry("b:ferry:evil", find({ at: 1, url: "https://evil.example/" }), "u_mallory"), entry("b:gone:one1", find()),
    ], asha.id);
    expect(rows.map((r) => [r.id, r.mine, r.finds.map((f) => f.id)])).toEqual([["a:tides", true, []], ["a:ferry", false, ["b:ferry:one1", "b:ferry:two2"]]]);
  });
  it("lets go of one's own answers a while after the ask went", () => {
    const all = [entry("a:tides", want()), entry("b:tides:one1", find()), entry("b:gone:one1", find()), entry("b:gone:two2", find({ by: ben }))];
    expect(spentFinds(all, asha.id, 3_000)).toEqual([]);
    expect(spentFinds(all, asha.id, 4_000_000)).toEqual(["b:gone:one1"]);
  });
  it("finds the person's own tabs that may be meant by the words they share, likeliest first", () => {
    const tabs = [{ url: "https://news.example/", title: "Morning news" }, { url: "https://ferries.example/summer", title: "Ferries in summer" }, { url: "https://ferries.example/winter", title: "Winter timetable" }, { url: "https://ferries.example/winter#top", title: "Winter timetable" }];
    expect(mayBeMeant("Does anyone have the winter ferry timetable?", tabs).map((t) => t.url)).toEqual(["https://ferries.example/winter", "https://ferries.example/summer"]);
    expect(mayBeMeant("the page", tabs)).toEqual([]);
  });
  it("is told of in one line, an answer to one's own first", () => {
    const [row] = teamWantRows([entry("a:ferry", want()), entry("b:ferry:one1", find())], ben.id);
    if (!row) throw new Error("no row");
    expect(wantNewsWords(row.finds, [row])).toBe("Asha found “Winter ferries” for you");
    expect(wantNewsWords([], [row])).toBe("Ben is looking for “The winter ferry timetable”");
    expect(wantNewsWords([], [row, row])).toBe("Teammates are looking for 2 pages");
    expect(wantNewsWords([], [])).toBeNull();
  });
  it("is told to an agent with who asked and who answered", () => {
    expect(teamAnswer({ me: asha.id, place: "Harbour", readAt: 1, entries: [entry("a:ferry", want()), entry("b:ferry:one1", find())] }, 4_000).lookingFor)
      .toEqual([{ what: "The winter ferry timetable", by: "Ben", found: [{ url: "https://ferries.example/winter", title: "Winter ferries", by: "you" }] }]);
  });
});
