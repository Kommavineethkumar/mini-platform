// The rules of the shared week, without a page or a room.
import { describe, expect, it } from "vitest";
import { mayThank, thanksKey, thanksLines, thanksText, haveKey, leftKey, leftOvers, bringKey, bringsText, cookingText, cookKey, cooksText, eaters, eatKey, eatsText, type Dinner, dinnerKey, DINNERS_MAX, dinnerProblem, type DinnersEntry, dinnersOut, type DinnersValue, DISH_BYTES, dishKey, lostOps, neededOf, planOps, readDinners, removeOps, roomFor, shoppedKey, tooFew, toShare } from "../src/dinners";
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
    expect(dinnerProblem(cookKey("a1", "ben"), { name: "Ben", ready: "19:30" })).toBeNull();
    expect(dinnerProblem(cookKey("a1", "ben"), { name: "Ben", ready: "at 7" })).toBe("ready");
    expect(dinnerProblem(shoppedKey("a1"), { serves: 4 })).toBeNull();
    expect(dinnerProblem(eatKey("a1", "u:ben@x"), { name: "Ben", date: TODAY, in: false })).toBeNull();
    expect(dinnerProblem(bringKey("a1", "ben"), { name: "Ben", date: TODAY, what: "Salad" })).toBeNull();
    expect(dinnerProblem(bringKey("a1", "ben"), { name: "Ben", date: TODAY, what: " " })).toBe("what");
    expect(dinnerProblem(bringKey("a1", "ben"), { name: "Ben", date: TODAY, what: "x".repeat(81) })).toBe("what");
    expect(dinnerProblem(bringKey("a1", "ben"), { name: "Ben", date: "soon", what: "Salad" })).toBe("date");
    expect(dinnerProblem(leftKey("a1"), { portions: 2, date: TODAY, said: "x" })).toBeNull();
    expect(dinnerProblem(leftKey("a1"), { portions: 1001, date: TODAY, said: "x" })).toBe("portions");
    expect(dinnerProblem(leftKey("a1"), { portions: 2, date: "soon", said: "x" })).toBe("date");
    expect(dinnerProblem(leftKey("a1"), { portions: 2, date: TODAY })).toBe("said");
    expect(dinnerProblem(haveKey("a1", "ben"), { name: "Ben", said: "x" })).toBeNull();
    expect(dinnerProblem(haveKey("a1", "ben"), { name: "Ben" })).toBe("said");
    expect(dinnerProblem(thanksKey("a1", "ben"), { name: "Ben", date: TODAY })).toBeNull();
    expect(dinnerProblem(thanksKey("a1", "ben"), { name: "Ben" })).toBe("date");
    expect(dinnerProblem("t:a1", { name: "Ben", date: TODAY })).toBe("id");
    expect(dinnerProblem("h:a1", { name: "Ben", said: "x" })).toBe("id");
    expect(dinnerProblem("l:a1:ben", { portions: 2, date: TODAY, said: "x" })).toBe("id");
    expect(dinnerProblem("b:a1", { name: "Ben", date: TODAY, what: "Salad" })).toBe("id");
    expect(dinnerProblem("e:a1", { name: "Ben", date: TODAY, in: true })).toBe("id");
    expect(dinnerProblem(eatKey("a1", "ben"), { name: 5, date: TODAY, in: true })).toBe("name");
    expect(dinnerProblem(eatKey("a1", "ben"), { name: "Ben", date: "soon", in: true })).toBe("date");
    expect(dinnerProblem(eatKey("a1", "ben"), { name: "Ben", date: TODAY, in: "yes" })).toBe("in");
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
  it("goes by the cook who last said when it is ready", () => {
    const [d] = readDinners([entry(dinnerKey("a1"), dinner("Dal")), entry(cookKey("a1", "asha"), { name: "Asha", ready: "19:00" }), entry(cookKey("a1", "ben"), { name: "Ben", ready: "19:30" }, "ben"), entry(cookKey("a1", "kim"), { name: "Kim" }, "kim"), entry(cookKey("a1", "vic"), { name: "Vic", ready: "21:00" })]);
    expect(d?.ready).toBe("19:30"); expect(d && cookingText(d, "ben")).toMatch(/^You, Asha and Kim cook, ready about 7:30\sPM$/);
    expect(cookingText({ cooks: [] }, "ben")).toBe("");
  });
  it("counts only a person's own word that they eat along, and only for the day they said it about", () => {
    const word = (name: string, yes: boolean, date = TODAY) => ({ name, date, in: yes });
    const [d] = readDinners([entry(dinnerKey("a1"), dinner("Dal")), entry(eatKey("a1", "asha"), word("Asha", true)), entry(eatKey("a1", "vic"), word("Vic", false), "vic"), entry(eatKey("a1", "ben"), word("Ben", true)), entry(eatKey("a1", "kim"), word("Kim", true, "2026-12-23"), "kim")]);
    expect(d?.eats).toEqual({ yes: [{ id: "asha", name: "Asha" }], no: [{ id: "vic", name: "Vic" }] });
  });
  it("reads what each brings, one's own word only and only for that day, and names three", () => {
    const what = (name: string, thing: string, date = TODAY) => ({ name, date, what: thing });
    const [d] = readDinners([entry(dinnerKey("a1"), dinner("Dal")), entry(bringKey("a1", "asha"), what("Asha", "salad")), entry(bringKey("a1", "ben"), what("Ben", "bread"), "ben"), entry(bringKey("a1", "vic"), what("Vic", "wine")), entry(bringKey("a1", "kim"), what("Kim", "fruit", "2026-12-23"), "kim")]);
    expect(d?.brings).toEqual([{ id: "asha", name: "Asha", what: "salad" }, { id: "ben", name: "Ben", what: "bread" }]);
    expect(d && bringsText(d, "ben")).toBe("You bring bread, Asha brings salad");
    const many = ["Asha", "Kim", "Vic", "Lou"].map((name) => ({ id: name, name, what: "bread" }));
    expect([0, 3, 4].map((n) => bringsText({ brings: many.slice(0, n) }, "ben"))).toEqual(["", "Asha brings bread, Kim brings bread, Vic brings bread", "Asha brings bread, Kim brings bread, 2 others bring something"]);
  });
  it("says what is left over for three days, by who has said now that they have some", () => {
    const left = (id: string, date: string, portions: number, had: [string, string][] = []) => [...had.map(([who, said]) => entry(haveKey(id, who.toLowerCase()), { name: who, said }, who.toLowerCase())), entry(leftKey(id), { portions, date, said: "now" }), entry(dinnerKey(id), dinner(`Dal ${id}`, { date }))];
    const all = readDinners([
      ...left("a", "2026-12-23", 3, [["Asha", "now"], ["Ben", "now"], ["Kim", "earlier"]]), ...left("b", TODAY, 1), ...left("c", "2026-12-21", 2), ...left("d", "2026-12-20", 2), ...left("e", "2026-12-25", 2), ...left("f", "2026-12-22", 1, [["Asha", "now"]]),
      entry(haveKey("b", "vic"), { name: "Vic", said: "now" }, "asha"), entry(dinnerKey("g"), dinner("Soup")), entry(leftKey("g"), { portions: 2, date: "2026-12-20", said: "now" }),
    ]);
    expect(leftOvers(all, "ben", TODAY).map((l) => l.text)).toEqual(["Dal b from today: 1 portion left over", "Dal a from yesterday: 1 portion left over, you and Asha have one each", "Dal c from Monday 21 December: 2 portions left over"]);
    expect(leftOvers(all, "asha", TODAY).map((l) => [l.id, l.free, l.mine])).toEqual([["b", 1, false], ["a", 1, true], ["f", 0, true], ["c", 2, false]]);
    expect(leftOvers(all, "asha", TODAY)[2]?.text).toBe("Dal f from Tuesday 22 December: you have what was left");
  });
  it("says how many each takes, and where to, once somebody takes more than one", () => {
    const has = (who: string, n?: number, to?: string) => entry(haveKey("a", who.toLowerCase()), { name: who, said: "now", ...(n ? { n } : {}), ...(to ? { to } : {}) }, who.toLowerCase());
    const line = (portions: number, me: string, ...had: DinnersEntry[]) => { const [l] = leftOvers(readDinners([entry(dinnerKey("a"), dinner("Dal")), entry(leftKey("a"), { portions, date: TODAY, said: "now" }), ...had]), me, TODAY); return l && [l.text, l.free, l.takes]; };
    expect(line(35, "ben", has("Priya", 20, "Night shelter"), has("Ben", 5))).toEqual(["Dal from today: 10 portions left over, you have 5, Priya has 20 for Night shelter", 10, { n: 5 }]);
    expect(line(20, "priya", has("Priya", 20, "Night shelter"))).toEqual(["Dal from today: nothing left over, you have 20 for Night shelter", 0, { n: 20, to: "Night shelter" }]);
    expect(line(35, "vic", has("Priya", 20), has("Ben"), has("Kim", 2), has("Lou", 3))).toEqual(["Dal from today: 9 portions left over, Priya has 20, Ben has 1, 2 others have 5", 9, undefined]);
    expect(line(20, "vic", has("Priya", 20))).toBeUndefined();
    const h = haveKey("a1", "ben"), v = { name: "Ben", said: "now" };
    expect([dinnerProblem(h, { ...v, n: 20, to: "Night shelter" }), dinnerProblem(h, { ...v, n: 0 }), dinnerProblem(h, { ...v, n: 1001 }), dinnerProblem(h, { ...v, to: 5 }), dinnerProblem(h, { ...v, to: "x".repeat(61) })]).toEqual([null, "n", "n", "to", "to"]);
  });
  it("tells whoever cooked who says thanks, and asks only who was in the day before", () => {
    const of = (id: string, date: string, ...thanks: [string, string, string?][]) => [entry(dinnerKey(id), dinner(`Dal ${id}`, { date })), entry(cookKey(id, "asha"), { name: "Asha" }), entry(eatKey(id, "ben"), { name: "Ben", date, in: true }, "ben"), ...thanks.map(([who, day, by]) => entry(thanksKey(id, who.toLowerCase()), { name: who, date: day }, by ?? who.toLowerCase()))];
    // Kim's was for another day, Vic's was written by someone else.
    const all = readDinners([...of("a", "2026-12-23", ["Kim", "2026-12-22"], ["Vic", "2026-12-23", "asha"]), ...of("b", TODAY, ["Ben", TODAY], ["Kim", TODAY]), ...of("c", "2026-12-21", ["Ben", "2026-12-21"], ["Kim", "2026-12-21"]), ...of("d", "2026-12-20", ["Kim", "2026-12-20"]), ...of("e", "2026-12-25")]);
    expect(thanksLines(all, "asha", TODAY).map((l) => [l.text, l.ask])).toEqual([["Ben and Kim thank you for Dal c from Monday 21 December", false]]);
    expect(thanksLines(all, "ben", TODAY).map((l) => [l.text, l.ask])).toEqual([["Asha cooked Dal a yesterday", true]]);
    expect(thanksLines(all, "kim", TODAY)).toEqual([]);
    expect(all.map((d) => mayThank(d, "ben", TODAY))).toEqual([true, true, true, false, false]); expect(all.some((d) => mayThank(d, "asha", TODAY))).toBe(false);
    expect(all[1] && [thanksText(all[1], "ben"), thanksText(all[1], "asha")]).toEqual(["You and Kim say thanks", "Ben and Kim say thanks"]);
  });
  it("says who eats along, and does not name whoever cooks again", () => {
    const p = (l: string) => l.split(" ").filter(Boolean).map((name) => ({ id: name.toLowerCase(), name }));
    const say = (yes: string, no = "", cooks = "") => eatsText({ cooks: p(cooks), eats: { yes: p(yes), no: p(no) } }, "ben");
    expect([say(""), say("Ben"), say("Asha"), say("Asha Ben", "Kim"), say("Asha", "Ben"), say("", "Kim Vic"), say("", "Ben"), say("Asha Kim", "", "Asha"), say("Asha Kim Vic Lou")]).toEqual(["", "You are in", "Asha is in", "You and Asha are in, Kim is not", "Asha is in, you are not", "Kim and Vic are not in", "You are not in", "Kim is in", "Asha, Kim and 2 others are in"]);
    const guests = { cooks: p("Asha"), eats: { yes: [{ id: "asha", name: "Asha", guests: 2 }, { id: "kim", name: "Kim", guests: 1 }], no: p("Vic") } };
    expect(eatsText(guests, "ben")).toBe("Kim is in, Vic is not, 3 guests come too"); expect(eaters(guests)).toBe(5);
    expect(eatsText({ cooks: p("Asha"), eats: { yes: [{ id: "asha", name: "Asha", guests: 1 }], no: [] } }, "ben")).toBe("1 guest comes too");
    expect(tooFew({ ...guests, serves: 4, date: "2026-12-24" }, "2026-12-24")).toBe("5 people are in, and it is for 4");
    expect(tooFew({ ...guests, serves: 5, date: "2026-12-24" }, "2026-12-24")).toBe(""); expect(tooFew({ ...guests, serves: 4, date: "2026-12-23" }, "2026-12-24")).toBe("");
    expect(eaters({ cooks: p("Asha"), eats: { yes: p("Asha Kim"), no: p("Vic") } })).toBe(2);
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
    const d = (more: Partial<Dinner>): Dinner => ({ id: "a1", ...dinner("Dal"), serves: 4, dish: dal, cooks: [], eats: { yes: [], no: [] }, brings: [], thanks: [], ...more });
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
    const all = ["d:a1", "r:a1", "c:a1:ben", "s:a1", "d:a2"].map((id) => entry(id, dinner("Dal")));
    expect(removeOps(all, new Set(["a1"])).map((o) => o.id)).toEqual(["d:a1", "r:a1"]);
    expect(lostOps(all.filter((e) => e.id !== "d:a1" && e.id !== "r:a1"), TODAY).map((o) => o.id)).toEqual(["c:a1:ben", "s:a1"]);
  });
  it("lets go of who ate along once that is more than a week ago, and of nothing else", () => {
    const of = (id: string, date: string) => [entry(dinnerKey(id), dinner("Dal", { date })), entry(cookKey(id, "ben"), { name: "Ben" }), entry(eatKey(id, "ben"), { name: "Ben", date, in: true }), entry(leftKey(id), { portions: 1, date, said: "x" }), entry(haveKey(id, "ben"), { name: "Ben", said: "x" }), entry(thanksKey(id, "ben"), { name: "Ben", date })];
    expect(lostOps([...of("a1", "2026-12-16"), ...of("a2", "2026-12-17"), ...of("a3", "2026-12-30")], TODAY).map((o) => o.id)).toEqual(["e:a1:ben", "l:a1", "h:a1:ben", "t:a1:ben"]);
  });
  it("makes room by letting go of the oldest dinners, never of the last four weeks", () => {
    const many = (n: number, date: (i: number) => string): Dinner[] => Array.from({ length: n }, (_, i) => ({ id: `a${i}`, ...dinner("Dal"), date: date(i), cooks: [], eats: { yes: [], no: [] }, brings: [], thanks: [] }));
    expect(roomFor(many(5, () => "2026-01-01"), 1, TODAY)?.size).toBe(0);
    const full = many(DINNERS_MAX, (i) => (i === 7 ? "2026-01-01" : i === 9 ? "2026-02-01" : "2026-12-01"));
    expect([...(roomFor(full, 1, TODAY) ?? [])]).toEqual(["a7"]);
    expect([...(roomFor(full, 2, TODAY) ?? [])]).toEqual(["a7", "a9"]);
    expect(roomFor(full, 3, TODAY)).toBeNull();
  });
});
