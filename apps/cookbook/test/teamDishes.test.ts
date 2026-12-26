// The rules of the dishes a team keeps together, without a page or a room.
import { describe, expect, it } from "vitest";
import type { Dinner } from "../src/dinners";
import type { DishRow } from "../src/dish";
import { lostWishes, readTeamDishes, teamDishKey, teamDishProblem, type TeamEntry, teamRow, type TeamValue, toPlan, wishKey, wishText } from "../src/teamDishes";

const TODAY = "2026-12-24", asha = { id: "asha", name: "Asha" };
const at = (day: string): number => new Date(`${day}T12:00:00`).getTime();
const entry = (id: string, value: unknown, by = "asha", day = TODAY): TeamEntry => ({ id, value: value as TeamValue, by, at: at(day) });
const dal = { name: "Dal", serves: 4, ingredients: ["200 g lentils"], steps: ["Cook."] }, shared = (more = {}) => ({ ...dal, who: asha, own: "d_1", ...more });
const planned = (date: string, from = "a1"): Dinner => ({ id: date, date, at: 1, name: "Dal", from, cooks: [], eats: { yes: [], no: [] }, brings: [], thanks: [] });
const row = (entries: TeamEntry[], dinners: Dinner[] = [], me = "ben") => { const [d] = readTeamDishes(entries); if (!d) throw new Error("No dish."); return teamRow(d, dinners, me, TODAY); };

describe("what is let into the room", () => {
  it("takes a dish and a wish, and refuses what is neither", () => {
    expect(teamDishProblem(teamDishKey("a1"), shared())).toBeNull();
    expect(teamDishProblem(wishKey("a1", "u:ben@x"), { name: "Ben" })).toBeNull();
    expect(teamDishProblem("x:a1", shared())).toBe("id");
    expect(teamDishProblem("w:a1", { name: "Ben" })).toBe("id");
    expect(teamDishProblem(`${teamDishKey("a1")}:ben`, shared())).toBe("id");
    expect(teamDishProblem(teamDishKey("a1"), null)).toBe("value");
    expect(teamDishProblem(teamDishKey("a1"), dal)).toBe("who");
    expect(teamDishProblem(teamDishKey("a1"), shared({ who: { id: 5, name: "Asha" } }))).toBe("who");
    expect(teamDishProblem(teamDishKey("a1"), shared({ own: undefined }))).toBe("own");
    expect(teamDishProblem(teamDishKey("a1"), shared({ name: " " }))).toBe("name");
    expect(teamDishProblem(teamDishKey("a1"), shared({ steps: ["x".repeat(2001)] }))).toBe("steps");
    expect(teamDishProblem(wishKey("a1", "ben"), { name: 5 })).toBe("name");
  });
});

describe("when it was last planned", () => {
  const dish = entry(teamDishKey("a1"), shared()), lately = (...days: Dinner[]): string => row([dish], days).lately;
  it("is the last day that is over, also under the same name from someone's own cookbook", () => {
    expect(lately()).toBe("");
    expect(lately(planned("2026-12-19"), planned("2026-12-23"), planned("2026-12-12"))).toBe("Last planned yesterday");
    expect(lately({ ...planned("2026-12-19"), from: "d_9", name: "dal " })).toBe("Last planned Saturday 19 December");
    expect(lately({ ...planned("2026-12-19", "a2"), name: "Soup" })).toBe("");
  });
  it("is not said of a dish that is coming", () => {
    expect(lately(planned("2026-12-19"), planned(TODAY))).toBe("");
    expect(lately(planned("2026-12-19"), { ...planned("2026-12-26"), from: undefined })).toBe("");
  });
});

describe("who would like it", () => {
  const dish = entry(teamDishKey("a1"), shared());
  it("counts only a person's own word", () => {
    expect(row([entry(wishKey("a1", "ben"), { name: "Ben" }, "asha"), entry(wishKey("a1", "asha"), { name: "Asha\u202E" }, "asha"), dish])).toMatchObject({ wishes: [asha], wished: false, wishText: "Asha would like this" });
  });
  it("is met by a dinner of that dish on that day or later, and can be said again after it", () => {
    const wish = (day: string): TeamEntry => entry(wishKey("a1", "ben"), { name: "Ben" }, "ben", day);
    expect(row([dish, wish(TODAY)], [planned("2026-12-20")])).toMatchObject({ wished: true, planned: "" });
    expect(row([dish, wish(TODAY)], [planned("2026-12-25")])).toMatchObject({ wished: false, wishText: "", planned: "tomorrow" });
    expect(row([dish, wish("2026-12-20")], [planned("2026-12-22")])).toMatchObject({ wished: false, planned: "" });
    expect(row([dish, wish(TODAY)], [planned("2026-12-25", "a2")]).wished).toBe(true);
  });
  it("lapses after four weeks", () => {
    expect(["2026-11-26", "2026-11-27"].map((day) => row([dish, entry(wishKey("a1", "ben"), { name: "Ben" }, "ben", day)]).wished)).toEqual([false, true]);
  });
  it("says so in words", () => {
    const p = (name: string) => ({ id: name.toLowerCase(), name });
    expect([[], ["Ben"], ["Asha"], ["Asha", "Ben"], ["Asha", "Vic", "Ben"], ["Asha", "Vic", "Kim", "Ben"]].map((l) => wishText(l.map(p), "ben"))).toEqual(["", "You would like this", "Asha would like this", "You and Asha would like this", "You, Asha and Vic would like this", "You, Asha and 2 others would like this"]);
  });
});

it("shows a web page only when it can be one", () => {
  expect(readTeamDishes([entry(teamDishKey("a1"), shared({ source: "javascript:alert(1)" }))])[0]?.dish).toEqual(dal);
});
it("offers what someone would like first for the shared week, and a dish of the same name once", () => {
  const rice = row([entry(teamDishKey("a1"), shared({ name: "Rice" }))]), wished = row([entry(teamDishKey("a2"), shared()), entry(wishKey("a2", "ben"), { name: "Ben" }, "ben")]);
  const own = (name: string): DishRow => ({ id: `d_${name}`, name, serves: 4, minutes: null, tags: [], items: [] });
  expect(toPlan([own("dal"), own("Soup")], [rice, wished]).map((d) => d.id)).toEqual(["a2", "a1", "d_Soup"]);
});
it("clears only wishes for dishes that are gone", () => {
  expect(lostWishes(["d:a1", "w:a1:ben", "w:a2:ben"].map((id) => ({ id })))).toEqual([{ op: "del", id: "w:a2:ben" }]);
});
