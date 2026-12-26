// Regular care of a shared thing: when it is due again, whose it is, and what is said of it.
import { expect, it } from "vitest";
import { type Care, careDone, careDue, careKey, careOf, careProblem, careText, comesText, dueText, lastText, nextCare } from "../src/care";
import { broken, entryProblem, type Entry, type Item, leftOver, type Me, morningOf, needsMe, type Row, rowsOf, rowText, search } from "../src/equipment";
import { comingWidget } from "../src/glances";
import { sharedList, teamComing } from "../src/teamGlance";

const DAY = "2026-12-24";
const asha: Me = { id: "u1", name: "Asha", manages: false }, ben: Me = { id: "u2", name: "Ben", manages: false };
const by = ({ id, name }: Me) => ({ id, name });
const purifier: Item = { kind: "item", name: "Air purifier", owner: by(asha) };
const care = (on: string, more: Partial<Care> = {}): Care => ({ kind: "care", ...by(asha), what: "Clean the filter", every: "3m", on, ...more });
let seq = 0;
const at = (id: string, value: Entry["value"], who = "u1"): Entry => ({ id, value, seq: ++seq, by: who, at: seq });
const first = (entries: Entry[], me = asha) => rowsOf(entries, me.id, DAY)[0] as Row;

it("takes only what the app writes", () => {
  expect([careKey("i:1"), entryProblem("r:1", care(DAY)), entryProblem("r:1", care(DAY, { done: true }))]).toEqual(["r:1", null, null]);
  const c = care(DAY), bad: [string, unknown][] = [["r:", c], ["r:1~2", c], ["r:1", { ...c, every: "2d" }], ["r:1", { ...c, every: "toString" }], ["r:1", { ...c, on: "soon" }], ["r:1", { ...c, what: "" }], ["r:1", { ...c, what: "x".repeat(81) }], ["r:1", { ...c, done: false }], ["r:1", { ...c, more: 1 }], ["r:1", purifier], ["i:1", c]];
  for (const [id, v] of bad) expect(entryProblem(id, v), JSON.stringify([id, v])).not.toBeNull();
});
it("counts by the calendar, over a short month and the end of a year", () => {
  expect([nextCare(care("2026-11-30")), nextCare(care("2026-01-31", { every: "1m" })), nextCare(care("2026-12-24", { every: "1w" })), nextCare(care("2026-12-24", { every: "2w" })), nextCare(care("2026-07-01", { every: "6m" })), nextCare(care("2024-02-29", { every: "12m" }))])
    .toEqual(["2027-02-28", "2026-02-28", "2026-12-31", "2027-01-07", "2027-01-01", "2025-02-28"]);
  expect([careDue(care("2026-09-24"), DAY), careDue(care("2026-09-25"), DAY), careDue(undefined, DAY)]).toEqual([true, false, false]);
});
it("says what, when and by whom, and names nobody when nobody said so", () => {
  const c = care("2026-09-03");
  expect([careText(c), dueText(c, DAY), dueText(care("2026-09-24"), DAY), dueText(care(DAY), DAY)]).toEqual(["Clean the filter, every 3 months", "Due since 3 Dec", "Due today", "Next by 24 Mar"]);
  expect([lastText(c, asha, DAY), lastText(careDone(c, ben, DAY), asha, DAY), lastText(careDone(c, ben, DAY), ben, DAY)]).toEqual(["Last done 3 Sep.", "Last done today, by Ben.", "Last done today, by you."]);
  expect([comesText(care(DAY), purifier, asha, DAY), comesText(c, purifier, ben, DAY), comesText(care("2027-01-01"), purifier, ben, DAY)]).toEqual(["It comes up for you on 24 Mar.", "It comes up for Asha at once.", ""]);
});
it("keeps who did it while the day stays, and refuses what can not be", () => {
  const was = careDone(care("2026-09-03"), ben, "2026-12-01"), told = { what: "Wash the filter", every: "1m" as const, on: "2026-12-01" };
  expect([careOf(told, asha, was), careOf({ ...told, on: "2026-12-02" }, asha, was)]).toEqual([
    { kind: "care", id: "u2", name: "Ben", what: "Wash the filter", every: "1m", on: "2026-12-01", done: true }, { kind: "care", id: "u1", name: "Asha", what: "Wash the filter", every: "1m", on: "2026-12-02" },
  ]);
  expect(careProblem(told, DAY)).toBe("");
  for (const x of [{ what: " " }, { what: "x".repeat(81) }, { on: "" }, { on: "2026-12-25" }]) expect(careProblem({ ...told, ...x }, DAY), JSON.stringify(x)).toMatch(/\.$/);
});
it("comes up for whoever looks after it, once it is due and while it works", () => {
  const due = [at("i:1", purifier), at("r:1", care("2026-09-03"))];
  expect([needsMe(first(due), asha, DAY), needsMe(first(due), ben, DAY)]).toEqual(["care", null]);
  expect(needsMe(first([at("i:1", purifier), at("r:1", care(DAY))]), asha, DAY)).toBeNull();
  expect(needsMe(first([at("i:1", broken(purifier, asha, "", DAY)), at("r:1", care("2026-09-03"))]), asha, DAY)).toBe("fault");
  expect(rowText(first(due), ben, DAY)).toBe("Free · regular care is due");
  expect([search([first(due)], "filter").length, search([first(due)], "battery").length]).toEqual([1, 0]);
});
it("is said on the one morning it is due, to whoever looks after it", () => {
  const all = [at("i:1", purifier), at("r:1", care("2026-09-24")), at("r:2", care("2026-09-24"))], on = (day: string, me = "u1") => morningOf(all, me, day).care;
  expect([on("2026-12-23"), on(DAY), on("2026-12-25"), on(DAY, "u2")]).toEqual([0, 1, 0, 0]);
});
it("goes with the thing, cleared by whoever wrote it last", () => {
  const mine = at("r:1", care(DAY));
  expect([leftOver([at("i:1", purifier), mine], "u1", DAY), leftOver([mine], "u1", DAY), leftOver([mine], "u2", DAY)]).toEqual([[], [mine], []]);
});
it("is told where Belongings is not open", () => {
  const copy = (me: string, on: string, more: Partial<Item> = {}) => ({ me, name: "Studio", day: DAY, entries: [at("i:1", { ...purifier, ...more }), at("r:1", careDone(care(on), ben, on))] });
  const lines = (c: ReturnType<typeof copy>) => teamComing(c, DAY).map((w) => w.subtitle);
  expect([lines(copy("u1", "2026-09-28")), lines(copy("u1", "2026-09-03")), lines(copy("u1", DAY)), lines(copy("u2", "2026-09-28"))]).toEqual([["Clean the filter. Next by 28 Dec"], ["Clean the filter. Due since 3 Dec"], [], []]);
  // One line for a thing: what comes first.
  const held = (back: string) => copy("u1", "2026-09-28", { holder: { ...by(asha), since: "2026-12-01", back } });
  expect([lines(held("2026-12-26")), lines(held("2026-12-30"))]).toEqual([["Due back 26 Dec"], ["Clean the filter. Next by 28 Dec"]]);
  expect(sharedList(copy("u1", "2026-09-28"), "purifier", DAY).things[0]?.regularCare).toEqual({ what: "Clean the filter", every: "every 3 months", lastDone: "2026-09-28", lastDoneBy: "Ben", dueOn: "2026-12-28" });
});
it("someone with nothing of their own is not told that nothing is written down, where the team shares things", () => {
  const copy = { me: "u2", name: "Studio", day: DAY, entries: [at("i:1", purifier)] };
  expect([comingWidget([], 0, DAY, copy).empty?.text, comingWidget([], 0, DAY, { ...copy, entries: [] }).empty?.text]).toEqual(["Nothing the team shares waits for you.", "Nothing written down yet. Open Belongings to add the first thing."]);
});
