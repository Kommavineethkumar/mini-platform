// The rules of the shared week, without a page or a room.
import { describe, expect, it } from "vitest";
import { cookKey, cooksText, type Dinner, dinnerKey, DINNERS_MAX, dinnerProblem, type DinnersEntry, dinnersOut, type DinnersValue, DISH_BYTES, dishKey, lostOps, neededOf, planOps, readDinners, removeOps, roomFor, shoppedKey, toShare } from "../src/dinners";
import type { Dish } from "../src/dish";

const TODAY = "2026-12-24";
let at = 0;
const entry = (id: string, value: unknown, by = "asha"): DinnersEntry => ({ id, value: value as DinnersValue, by, at: ++at });
const dinner = (name: string, more = {}) => ({ name, date: TODAY, at: 1, ...more });
const dal = { name: "Dal", serves: 4, ingredients: ["200 g lentils"], steps: ["Cook."] };
const own: Dish = { v: 1, id: "d_1", ...dal, minutes: 30, notes: "Mum's way", source: "https://example.com/dal", tags: ["quick"], at: 1 };

describe("what is let into the room", () => {
  it("takes a dinner, its dish, who cooks and what was shopped, and refuses what is none of them", () => {
    expect(dinnerProblem(dinnerKey("a1"), dinner("Dal", { serves: 4, minutes: 30 }))).toBeNull();
    expect(dinnerProblem(dishKey("a1"), dal)).toBeNull();
    expect(dinnerProblem(cookKey("a1", "u:ben@x"), { name: "Ben" })).toBeNull();
    expect(dinnerProblem(shoppedKey("a1"), { serves: 4 })).toBeNull();
    expect(dinnerProblem("x:a1", dinner("Dal"))).toBe("id");
    expect(dinnerProblem("c:a1", { name: "Ben" })).toBe("id");
    expect(dinnerProblem(`${dinnerKey("a1")}:ben`, dinner("Dal"))).toBe("id");
    expect(dinnerProblem(dinnerKey("a1"), null)).toBe("value");
    expect(dinnerProblem(dinnerKey("a1"), dinner(" "))).toBe("name");
    expect(dinnerProblem(dinnerKey("a1"), dinner("Dal", { date: "2026-02-30" }))).toBe("date");
    expect(dinnerProblem(dinnerKey("a1"), dinner("Dal", { serves: 0 }))).toBe("serves");
    expect(dinnerProblem(dinnerKey("a1"), dinner("Dal", { at: "x" }))).toBe("at");
    expect(dinnerProblem(dishKey("a1"), { ...dal, ingredients: [5] })).toBe("ingredients");
    expect(dinnerProblem(dishKey("a1"), { ...dal, steps: ["x".repeat(2001)] })).toBe("steps");
    expect(dinnerProblem(shoppedKey("a1"), { serves: 0.5 })).toBe("serves");
  });
});

describe("reading it", () => {
  it("counts only a person's own word that they cook", () => {
    const [d] = readDinners([entry(cookKey("a1", "ben"), { name: "Ben" }, "asha"), entry(cookKey("a1", "asha"), { name: "Asha\u202E" }, "asha"), entry(dinnerKey("a1"), dinner("Dal"))]);
    expect(d?.cooks).toEqual([{ id: "asha", name: "Asha" }]);
  });
  it("shows a web page only when it can be one", () => {
    const [d] = readDinners([entry(dinnerKey("a1"), dinner("Dal")), entry(dishKey("a1"), { ...dal, source: "javascript:alert(1)" })]);
    expect(d?.dish).toEqual(dal);
  });
  it("says who cooks", () => {
    const p = (name: string) => ({ id: name.toLowerCase(), name });
    expect([[], ["Ben"], ["Asha"], ["Asha", "Ben"], ["Asha", "Vic", "Ben"], ["Asha", "Vic", "Kim", "Ben"]].map((l) => cooksText(l.map(p), "ben"))).toEqual(["", "You cook", "Asha cooks", "You and Asha cook", "You, Asha and Vic cook", "You, Asha and 2 others cook"]);
  });
  it("lays the dinners out over seven days, in order, and leaves out the others", () => {
    const list = readDinners([entry(dinnerKey("a2"), dinner("Rice", { at: 2 })), entry(dinnerKey("a1"), dinner("Dal", { serves: 4 })), entry(dishKey("a1"), dal), entry(cookKey("a1", "ben"), { name: "Ben" }, "ben"), entry(shoppedKey("a1"), { serves: 4 }), entry(dinnerKey("a3"), dinner("Late", { date: "2026-12-31" }))]);
    const week = dinnersOut(list, TODAY, "ben", TODAY);
    expect(week.days).toHaveLength(7);
    expect(week.days.flatMap((d) => d.meals)).toMatchObject([{ name: "Dal", dish: "a1", servings: 4, shoppedFor: 4, cooks: { text: "You cook", mine: true } }, { name: "Rice", dish: null, servings: null, shoppedFor: null, cooks: { text: "", mine: false } }]);
  });
  it("knows what still has to go on the list", () => {
    const d = (more: Partial<Dinner>): Dinner => ({ id: "a1", ...dinner("Dal"), serves: 4, dish: dal, cooks: [], ...more });
    expect([d({}), d({ shopped: 4 }), d({ shopped: 2 }), d({ dish: undefined }), d({ dish: { ...dal, ingredients: [] } })].map((x) => neededOf(x, TODAY).state)).toEqual(["new", "there", "changed", "nothing", "nothing"]);
  });
});

describe("what is written", () => {
  it("shares a dish without its notes and tags", () => {
    expect(toShare(own)).toEqual({ ...dal, minutes: 30, source: "https://example.com/dal" });
  });
  it("leaves the steps of a very long dish out and says so, and refuses one that is too long even then", () => {
    const steps = Array.from({ length: 12 }, () => "x".repeat(2000));
    expect(toShare({ ...own, steps })).toMatchObject({ steps: [], short: true, ingredients: dal.ingredients });
    expect(toShare({ ...own, ingredients: Array.from({ length: 100 }, () => "x".repeat(DISH_BYTES / 90)) })).toBeNull();
  });
  it("writes the dinner and its dish apart", () => {
    expect(planOps("a1", { date: TODAY, at: 1, name: "Dal", serves: 2, dish: { ...dal, minutes: 30 } })).toEqual([{ op: "set", id: "d:a1", value: dinner("Dal", { serves: 2, minutes: 30 }) }, { op: "set", id: "r:a1", value: { ...dal, minutes: 30 } }]);
    expect(planOps("a1", { date: TODAY, at: 1, name: "Leftovers" })).toEqual([{ op: "set", id: "d:a1", value: dinner("Leftovers") }]);
  });
  it("keeps who cooks when a dinner is taken off, so Undo brings that back, and clears it later", () => {
    const all = ["d:a1", "r:a1", "c:a1:ben", "s:a1", "d:a2"].map((id) => ({ id }));
    expect(removeOps(all, new Set(["a1"])).map((o) => o.id)).toEqual(["d:a1", "r:a1"]);
    expect(lostOps(all.filter((e) => e.id !== "d:a1" && e.id !== "r:a1")).map((o) => o.id)).toEqual(["c:a1:ben", "s:a1"]);
  });
  it("makes room by letting go of the oldest dinners, never of the last four weeks", () => {
    const many = (n: number, date: (i: number) => string): Dinner[] => Array.from({ length: n }, (_, i) => ({ id: `a${i}`, ...dinner("Dal"), date: date(i), cooks: [] }));
    expect(roomFor(many(5, () => "2026-01-01"), 1, TODAY)?.size).toBe(0);
    const full = many(DINNERS_MAX, (i) => (i === 7 ? "2026-01-01" : i === 9 ? "2026-02-01" : "2026-12-01"));
    expect([...(roomFor(full, 1, TODAY) ?? [])]).toEqual(["a7"]);
    expect([...(roomFor(full, 2, TODAY) ?? [])]).toEqual(["a7", "a9"]);
    expect(roomFor(full, 3, TODAY)).toBeNull();
  });
});
