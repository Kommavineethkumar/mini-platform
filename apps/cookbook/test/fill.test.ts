import { describe, expect, it } from "vitest";
import type { Dinner } from "../src/dinners";
import { another, canFill, emptyDays, fill, ideasFor } from "../src/fill";
import type { Eater } from "../src/notEaten";
import { teamRow, type TeamDish } from "../src/teamDishes";

const TODAY = "2026-12-24", asha = { id: "asha", name: "Asha" }, cara = { id: "cara", name: "Cara" };
const dish = (id: string, name: string, more: Partial<TeamDish> = {}, ingredients = ["1 onion"]): TeamDish => ({ id, own: id, who: asha, wishes: [], dish: { name, serves: 4, ingredients, steps: [] }, ...more });
const dinner = (id: string, date: string, more: Partial<Dinner> = {}): Dinner => ({ id, date, at: 1, name: id, cooks: [], eats: { yes: [], no: [] }, brings: [], thanks: [], ...more });
const ideas = (dishes: TeamDish[], dinners: Dinner[] = [], eaters: Eater[] = []) => ideasFor(dishes.map((d) => teamRow(d, dinners, "me", TODAY)), dinners, eaters, TODAY);
const wish = (p: typeof asha) => ({ ...p, day: "2026-12-23" });

describe("what is suggested for an empty day", () => {
  it("puts first what most people would like, then what was not planned for the longest time", () => {
    const list = ideas(
      [dish("a", "Soup"), dish("b", "Dal"), dish("c", "Pasta", { wishes: [wish(asha)] }), dish("d", "Curry", { wishes: [wish(asha), wish(cara)] }), dish("e", "Pie")],
      [dinner("Soup", "2026-12-22", { from: "a" }), dinner("Dal", "2026-11-12", { from: "b" })],
    ).ideas;
    expect(list.map((i) => `${i.name}: ${i.why}`)).toEqual(["Curry: Asha and Cara would like this", "Pasta: Asha would like this", "Pie: Not planned yet", "Dal: Last planned Thursday 12 November", "Soup: Last planned Tuesday 22 December"]);
  });
  it("leaves out what is planned from today on, also when it came from someone's own cookbook", () => {
    const dishes = [dish("a", "Soup"), dish("b", "Dal"), dish("c", "Pie")], dinners = [dinner("x", TODAY, { from: "a" }), dinner("dal", "2027-01-09")];
    expect(ideas(dishes, dinners).ideas.map((i) => i.name)).toEqual(["Pie"]);
    const rows = dishes.slice(0, 2).map((d) => teamRow(d, dinners, "me", TODAY));
    expect(canFill(rows, dinners, TODAY)).toBe(false); expect(canFill(rows, [], TODAY)).toBe(true); expect(canFill([], [], TODAY)).toBe(false);
  });
  it("leaves out what someone does not eat, however many would like it, and counts it", () => {
    const r = ideas([dish("a", "Satay", { wishes: [wish(asha)] }, ["100 g peanuts"]), dish("b", "Dal")], [], [{ ...cara, words: ["nuts"] }]);
    expect(r.ideas.map((i) => i.name)).toEqual(["Dal"]); expect(r.apart).toBe(1);
  });
  it("says how long a dish takes", () => {
    expect(ideas([dish("a", "Soup", { dish: { name: "Soup", serves: 2, minutes: 25, ingredients: [], steps: [] } })]).ideas).toMatchObject([{ serves: 2, why: "Not planned yet · 25 minutes" }]);
  });
});

describe("which day gets which dish", () => {
  const list = ideas([dish("a", "A"), dish("b", "B"), dish("c", "C"), dish("d", "D")]).ideas, days = ["2026-12-24", "2026-12-26"];
  const shown = (chosen: Record<string, string> = {}, on = days): string[] => fill(on, list, chosen).map((f) => `${f.date.slice(8)} ${f.idea.name}`);
  it("gives each day another dish, and keeps what was chosen", () => {
    expect(shown()).toEqual(["24 A", "26 B"]);
    expect(shown({ "2026-12-26": "a" })).toEqual(["24 B", "26 A"]);
    expect(shown({ "2026-12-24": "gone" })).toEqual(["24 A", "26 B"]);
  });
  it("leaves the last days empty when there are not enough dishes", () => {
    expect(shown({}, ["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28"])).toEqual(["24 A", "25 B", "26 C", "27 D"]);
    expect(fill(days, [], {})).toEqual([]);
  });
  it("goes on to the next dish that no day has, and round again", () => {
    expect(another(list, "a", new Set(["a", "b"]))).toBe("c"); expect(another(list, "d", new Set(["d", "a"]))).toBe("b");
    expect(another(list, "a", new Set(["a", "b", "c", "d"]))).toBeUndefined();
  });
  it("counts only days from today on that have nothing", () => {
    const day = (date: string, n = 0) => ({ date, meals: Array.from({ length: n }) }) as never;
    expect(emptyDays({ days: [day("2026-12-23"), day("2026-12-24"), day("2026-12-25", 1), day("2026-12-26")] }, TODAY)).toEqual(["2026-12-24", "2026-12-26"]);
  });
});
