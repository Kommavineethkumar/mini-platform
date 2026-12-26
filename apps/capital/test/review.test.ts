import { describe, expect, it } from "vitest";
import type { Row } from "../src/core";
import { carriedWords, carrySteps, headline, lastChange, nextWeek, nextWeekName, placesIn, plannedThere, readCarried, readReview, type Review, reviewFromParams, reviewOf, reviewText, starters, valueWords, versusWords, weekFacts, weekToOffer, withLine } from "../src/review/reviewModel";

// Dec 14 to 20 and Dec 21 to 27, 2026, are weeks from Monday.
const FROM = "2026-12-14";
const hour = (id: string, date: string, over: Partial<Row> = {}): Row => ({ id, date, startTime: "09:00", intention: id, category: "Learning", status: "completed", updatedAt: "2026-12-01T00:00:00.000Z", ...over });
const planned = (id: string, date: string, over: Partial<Row> = {}) => hour(id, date, { status: "planned", ...over });
const review = (id: string, over: Partial<Review> = {}) => readReview({ id, ...over }) as Review;
const at = (day: number, h: number) => new Date(2026, 11, day, h, 0);

describe("what a week held", () => {
  const facts = weekFacts([
    hour("a", "2026-12-14", { score: 5 }), hour("b", "2026-12-20", { score: 4, category: "Work & Domain Depth" }), hour("odd", "2026-12-15", { category: "Gardening" }),
    planned("open", "2026-12-16"), hour("next", "2026-12-21"), hour("before", "2026-12-13", { score: 3 }), hour("long ago", "2026-12-06"),
  ], FROM);
  it("counts its own seven days beside the seven before", () => {
    expect([facts.now.count, facts.before.count, facts.to]).toEqual([3, 1, "2026-12-20"]);
    expect(facts.open.map(h => h.id)).toEqual(["open"]);
    expect(facts.days.map(d => d.hours.length)).toEqual([1, 1, 1, 0, 0, 0, 1]);
    expect(headline(facts, true)).toBe("3 hours closed, 1 still open");
    expect(headline(facts, false)).toBe("3 hours closed so far, 1 still open");
  });
  it("names every hour's category, also one Capital does not have, with the week before", () => {
    expect(facts.went.map(c => [c.category, c.hours, c.before])).toEqual([["Learning", 1, 1], ["Work & Domain Depth", 1, 0], ["Something else", 1, 0]]);
  });
  it("says the change in words", () => {
    expect([versusWords(5, 3), versusWords(2, 3), versusWords(3, 3), versusWords(3, 0), versusWords(0, 0)]).toEqual(["2 more than the week before", "1 fewer than the week before", "The same as the week before", "None in the week before", "None in the week before either"]);
    expect([valueWords(4.5, 3), valueWords(3.01, 3), valueWords(null, 3)]).toEqual(["1.5 higher than the week before", "The same as the week before", ""]);
  });
  it("offers lines from the week to begin with, and adds one after what is written", () => {
    const s = starters(weekFacts([hour("Demo", FROM, { score: 5, output: "Demo shown" }), hour("Call", FROM, { interruptions: 2, followUp: "Book a room" })], FROM));
    expect(s).toEqual({ well: ["Demo shown"], blocked: ["Interrupted 2 times during Call"], change: ["Book a room"] });
    expect(withLine("Mine ", "More")).toBe("Mine\nMore");
    expect(withLine("", "More")).toBe("More");
  });
});

describe("where open hours go", () => {
  it("to the week after, or to this one when that is over too", () => {
    expect([nextWeek("2026-12-21", "2026-12-26"), nextWeekName("2026-12-28", "2026-12-26")]).toEqual(["2026-12-28", "Next week"]);
    expect([nextWeek(FROM, "2026-12-22"), nextWeekName("2026-12-21", "2026-12-22")]).toEqual(["2026-12-21", "This week"]);
    expect(nextWeek("2026-11-02", "2026-12-26")).toBe("2026-12-21");
  });
  it("each keeps its weekday and time where that is free, and none lands on another", () => {
    const a = planned("a", "2026-12-15"), b = planned("b", "2026-12-15"), taken = planned("taken", "2026-12-22", { startTime: "10:00" });
    const places = placesIn([a, b, taken], [a, b], "2026-12-21", at(20, 18));
    expect(places.get("a")).toEqual({ date: "2026-12-22", startTime: "09:00" });
    expect(places.get("b")).toEqual({ date: "2026-12-22", startTime: "11:00" });
  });
  it("never to a day that has passed, nor to a day off unless nothing else is left", () => {
    const mon = planned("mon", "2026-12-14"), sat = planned("sat", "2026-12-19");
    expect(placesIn([mon], [mon], "2026-12-21", at(23, 8)).get("mon")?.date).toBe("2026-12-23");
    expect(placesIn([sat], [sat], "2026-12-21", at(20, 8)).get("sat")?.date).toBe("2026-12-26");
    expect(placesIn([mon], [mon], "2026-12-21", at(26, 8)).get("mon")?.date).toBe("2026-12-26");
    expect(placesIn([mon], [mon], "2026-12-21", new Date(2026, 11, 27, 23, 30)).get("mon")).toBeNull();
    // Saturday at eight in the evening: Sunday morning, not nine at night.
    expect(placesIn([mon], [mon], "2026-12-21", at(26, 20)).get("mon")).toEqual({ date: "2026-12-27", startTime: "09:00" });
  });
  it("keeps clear of what is on the schedule", () => {
    const a = planned("a", "2026-12-14"), start = new Date(2026, 11, 21, 9).getTime();
    expect(placesIn([a], [a], "2026-12-21", at(20, 8), [6, 7], [{ start, end: start + 3_600_000 }]).get("a")?.startTime).toBe("10:00");
  });
  it("makes one list of changes, and says it", () => {
    const a = planned("a", "2026-12-14"), b = planned("b", "2026-12-15", { category: "Gardening" }), c = planned("c", "2026-12-16");
    const { steps, carried } = carrySteps([a, b, c], new Map([["a", "week"], ["b", "backlog"]] as const), new Map([["a", { date: "2026-12-21", startTime: "09:00" }]]));
    expect(steps.map(s => s.action)).toEqual(["hour.restore", "backlog.add", "hour.delete"]);
    expect(steps[1]?.input).toMatchObject({ title: "b", category: "Work & Domain Depth", minutes: 60 });
    expect(carried).toEqual([{ title: "a", to: "week", date: "2026-12-21", startTime: "09:00" }, { title: "b", to: "backlog" }]);
    expect(carriedWords(carried, "Next week")).toBe("Moved 1 hour to next week and 1 to the backlog");
    expect(carriedWords(carried.slice(1), "Next week")).toBe("Moved 1 hour to the backlog");
  });
});

describe("when it is offered", () => {
  const hours = [hour("a", "2026-12-15"), hour("b", "2026-12-22")];
  const offer = (now: Date, over: object = {}) => weekToOffer({ hours, reviews: [], declined: [], now, firstDay: 1, off: [6, 7], ...over });
  it("from the afternoon of the last working day, and on the first two days of the next week", () => {
    expect(offer(at(25, 14))).toBeNull();
    expect(offer(at(25, 15))).toBe("2026-12-21");
    expect(offer(at(27, 9))).toBe("2026-12-21");
    expect([offer(at(21, 9)), offer(at(22, 9)), offer(at(23, 9))]).toEqual([FROM, FROM, null]);
  });
  it("not once it is finished or declined, nor for a week with nothing in it", () => {
    expect(offer(at(26, 9), { reviews: [review("2026-12-21", { finishedAt: "x" })] })).toBeNull();
    expect(offer(at(26, 9), { reviews: [review("2026-12-21", { well: "Begun" })] })).toBe("2026-12-21");
    expect(offer(at(26, 9), { declined: ["2026-12-20"] })).toBeNull();
    expect(offer(at(26, 9), { hours: [] })).toBeNull();
  });
});

describe("reviews that were kept", () => {
  it("counts one from a week that began on another day, for the week it mostly covers", () => {
    const sunday = review("2026-12-13");
    expect(reviewOf([sunday], FROM)).toBe(sunday);
    expect(reviewOf([sunday], "2026-12-21")).toBeUndefined();
  });
  it("recalls the change wanted in the last finished one, not in a later or an old one", () => {
    const all = [review("2026-12-21", { change: "later", finishedAt: "x" }), review("2026-12-07", { change: "Start earlier", finishedAt: "x" }), review("2026-11-30", { change: "older", finishedAt: "x" })];
    expect(lastChange(all, FROM)).toBe("Start earlier");
    expect(lastChange([review("2026-12-07", { change: "Not finished" })], FROM)).toBe("");
    expect(lastChange([review("2026-10-05", { change: "Old", finishedAt: "x" })], FROM)).toBe("");
  });
  it("reads what is damaged as far as it goes", () => {
    expect(readReview({ id: "not a day" })).toBeNull();
    expect(readReview({ id: FROM, well: 7, carried: "x" })).toMatchObject({ well: "", carried: [], finishedAt: "" });
    expect(readCarried([{ title: "a", to: "week", date: "soon", startTime: "9" }, { title: "", to: "week" }, { title: "b", to: "moon" }, null])).toEqual([{ title: "a", to: "week" }]);
  });
  it("copies as text, and opens from a link", () => {
    const words = { well: "Shipped it", blocked: "", change: "One thing at a time", carried: [{ title: "Draft", to: "backlog" as const }] };
    expect(reviewText(weekFacts([hour("a", FROM, { score: 4 })], FROM), words, "2026-12-26").replace(/ |–/g, m => (m === "–" ? "-" : " "))).toMatch(/^Week review, Dec 14\s-\s20\n1 hour closed\. None in the week before\.\nAverage value 4\.0 of 5\.\n\nWhere the time went\n- Learning: 1 hour\n\nWhat went well\?\nShipped it\n\nWhat will you change\?\nOne thing at a time\n\nCarried over\n- Draft: In the backlog$/);
    expect([reviewFromParams({ review: FROM }), reviewFromParams({ review: true }), reviewFromParams({ review: "x" }), reviewFromParams(null)]).toEqual([FROM, true, undefined, undefined]);
  });
});

it("finds an hour that the next week has already, and not one from before it", () => {
  const row = (id: string, date: string, o: object = {}): Row => ({ id, date, startTime: "09:00", intention: "Write", status: "planned", ...o });
  const open = row("a", "2026-12-23"), later = row("c", "2026-12-30"), hours = [open, later, row("b", "2026-12-29", { intention: " write " }), row("d", "2026-12-28", { status: "completed" }), row("e", "2027-01-04")];
  expect(plannedThere(hours, open, "2026-12-27")?.id).toBe("b");
  expect(plannedThere([open, row("e", "2027-01-04")], open, "2026-12-27")).toBeUndefined();
  // In the same week, one that was before it does not count.
  expect(plannedThere(hours, later, "2026-12-27")).toBeUndefined();
});
