// An event for everyone made from a shape (teamTimes.ts): the form Schedule is opened with, what is read of its answer, and the words.
import { describe, expect, it } from "vitest";
import type { ShapeId } from "../src/model";
import { readTeam, teamForm, teamName, teamNow, teamWords } from "../src/teamTimes";

const PLACE = { workspace: "acc_1/ws_1", project: "launch" }, S = "ab12:3" as ShapeId;
const params = { go: S, ws: "acc_1/ws_1", prj: "launch" };
const now = new Date(2027, 0, 5, 12).getTime(), TODAY = "2027-01-05"; // a Tuesday
const row = (day: number, hour: number, o: Record<string, unknown> = {}) => {
  const d = `2027-01-${String(day).padStart(2, "0")}`, h = (n: number) => `${d}T${String(n).padStart(2, "0")}:00`;
  return { back: { view: "main", params }, eventId: `e${day}`, day: d, start: h(hour), end: h(hour + 1), ...o };
};
const of = (...events: unknown[]) => readTeam({ events }, PLACE, now).get(S) ?? [];

describe("what Schedule says", () => {
  it("those to come first, soonest first; then the last one that was", () => {
    const all = of(row(3, 9), row(14, 15), row(4, 9), row(6, 9));
    expect(all.map((s) => s.eventId)).toEqual(["e6", "e14", "e4", "e3"]);
    expect(teamNow(all, now).map((s) => s.eventId)).toEqual(["e6", "e14"]);
    expect(teamNow(of(row(3, 9), row(4, 9)), now).map((s) => s.eventId)).toEqual(["e4"]);
    expect(teamNow(undefined, now)).toEqual([]);
    // The page stayed open while it ended.
    expect(teamNow(of(row(5, 13)), now + 3 * 3_600_000)).toHaveLength(1);
  });
  it("leaves out what is not an event of one shape on this board", () => {
    const back = (p: unknown) => row(6, 9, { back: { view: "main", params: p } });
    expect(of(null, "x", back({ ...params, ws: "acc_1/ws_2" }), back({ ...params, prj: "other" }), back({ go: S }), back({ ...params, board: "copy" }), back({ ...params, go: `${S},s:4` }), back({ ...params, go: "x" }), back(null),
      row(6, 9, { eventId: "" }), row(6, 9, { day: "soon" }), row(6, 9, { start: "9" }), row(6, 9, { end: "2027-01-06T08:00" }))).toEqual([]);
    for (const odd of [null, [], { events: "x" }]) expect(readTeam(odd, PLACE, now).size).toBe(0);
  });
});

describe("the form", () => {
  const first = { day: "2027-01-06", stamp: "2027-01-06T09:00", start: new Date(2027, 0, 6, 9).getTime(), end: new Date(2027, 0, 6, 10).getTime() };
  it("has the words, the time and the link, for everyone", () => {
    expect(teamForm(S, PLACE, { title: "Workshop", notes: "- Vote" }, 60, first, 5)?.params).toEqual({ intent: "create.event", from: "dev.mini.canvas", at: 5, data: { title: "Workshop", notes: "- Vote", start: first.start, end: first.end, everyone: true, back: { view: "main", params } } });
    expect(teamForm(S, PLACE, { title: "Workshop", notes: "" }, 60, undefined, 5)?.params.data).toEqual({ title: "Workshop", everyone: true, back: { view: "main", params } });
    expect(teamForm(S, { workspace: "no spaces", project: null }, { title: "Workshop", notes: "" }, 60, first, 5)).toBeNull();
  });
  it("keeps a long first line whole in the notes", () => {
    const long = "word ".repeat(40).trim(), data = teamForm(S, PLACE, { title: long, notes: "rest" }, 60, first, 5)?.params.data;
    expect(data?.title.length).toBeLessThanOrEqual(120);
    expect(data?.notes).toBe(`${long}\n\nrest`);
  });
});

it("the words: near as a person says it, far with the date, and that it was", () => {
  expect(teamWords(of(row(6, 15)), TODAY)).toBe("Tomorrow 3:00 PM");
  expect(teamWords(of(row(14, 15), row(15, 9)), TODAY)).toBe("Thu, Jan 14, 3:00 PM and 1 more");
  expect(teamWords(of(row(4, 9)), TODAY)).toBe("Was Mon, Jan 4");
  expect(teamWords(of(row(5, 9)), TODAY)).toBe("Was today");
  expect(teamWords([], TODAY)).toBe("");
  expect(teamName("Workshop", of(row(14, 15)), TODAY)).toBe("Event for everyone from “Workshop”: Thu, Jan 14, 3:00 – 4:00 PM. Open it in Schedule");
  expect(teamName("Workshop", of(row(4, 9)), TODAY)).toBe("Event for everyone from “Workshop”: was Mon, Jan 4. Open it in Schedule");
});
