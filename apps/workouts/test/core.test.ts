import { describe, expect, it } from "vitest";
import { cell, toCsv } from "../src/csv";
import { addDays, dayOf, dayTitle, isDay, makeDay, takeDay, weekOf, weekTitle } from "../src/days";
import { byName, COMMON, type Exercise, findExact, meantBy, nameKey, pickFrom, readExercises, STARTERS } from "../src/exercises";
import { bests, charts, type Entry } from "../src/history";
import { checkSet, clock, guessUnits, keepSet, misfit, readKept, readNumber, readTime, type SetVals, setsText, shownIn, timeWords, weightOf } from "../src/sets";
import { doneItems, filled, firstSets, keepUnderWay, keepWorkout, metresFor, offered, readMonth, readPlans, readUnderWay, someOf, targetText, titleOf, type UnderWay, type Workout } from "../src/workout";

const KG = { weight: "kg", distance: "km" } as const, LB = { weight: "lb", distance: "mi" } as const;
const kg = (weight: number, reps: number): SetVals => ({ weight, weightUnit: "kg", reps });

describe("days", () => {
  it("counts by calendar day over month ends, leap days and clock changes", () => {
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    let day = "2026-01-01", seen = 0;
    while (day.startsWith("2026")) { day = addDays(day, 1); seen++; }
    expect(seen).toBe(365);
    expect(isDay("2027-02-29")).toBe(false);
    expect(makeDay(2026, 4, 31)).toBeNull();
    expect(dayOf(new Date(2026, 2, 29, 0, 5))).toBe("2026-03-29");
  });
  it("puts Sunday at the end of the week that began on Monday", () => {
    expect(weekOf("2026-12-20", 1)).toBe("2026-12-14");
    expect(weekOf("2026-12-21", 1)).toBe("2026-12-21");
    expect(weekOf("1969-12-31", 1)).toBe("1969-12-29");
  });
  it("begins a week on the day the person's weeks begin", () => {
    expect([1, 6, 7].map((first) => weekOf("2026-12-24", first))).toEqual(["2026-12-21", "2026-12-19", "2026-12-20"]);
    expect([1, 6, 7].map((first) => weekOf("2026-12-20", first))).toEqual(["2026-12-14", "2026-12-19", "2026-12-20"]);
    expect(weekTitle("2026-12-20", "2026-12-24", 7)).toBe("This week");
    expect(weekTitle("2026-12-06", "2026-12-24", 7)).toBe("6 to 12 December");
  });
  it("names weeks by their days, across months and years", () => {
    const today = "2026-12-24";
    expect(weekTitle("2026-12-21", today, 1)).toBe("This week");
    expect(weekTitle("2026-12-14", today, 1)).toBe("Last week");
    expect(weekTitle("2026-12-07", today, 1)).toBe("7 to 13 December");
    expect(weekTitle("2026-11-30", today, 1)).toBe("30 November to 6 December");
    expect(weekTitle("2025-12-29", today, 1)).toBe("29 December 2025 to 4 January");
    expect(weekTitle("2025-12-01", today, 1)).toBe("1 to 7 December 2025");
    expect(dayTitle("2026-12-21", today)).toBe("Monday 21 December");
  });
  it("takes a day off a line, and leaves words that only look like one", () => {
    const today = "2026-12-23";
    const day = (t: string): string | undefined => takeDay(t, today)?.date;
    expect(day("ran 5 km yesterday")).toBe("2026-12-22");
    expect(day("ran 5 km on monday")).toBe("2026-12-21");
    expect(day("ran 5 km last wednesday")).toBe("2026-12-16");
    expect(day("ran 5 km thu")).toBe("2026-12-17");
    expect(day("last night ran 5 km")).toBe("2026-12-22");
    expect(day("3 december ran 5 km")).toBe("2026-12-03");
    expect(day("ran 5 km dec 3rd")).toBe("2026-12-03");
    expect(takeDay("ran 5 km 28 dec", "2027-01-02")?.date).toBe("2026-12-28");
    expect(day("ran 5 km 2026-12-01")).toBe("2026-12-01");
    for (const t of ["wall sit 45 s", "march 5 km", "sun salutations 10 min", "plank 1:30", "bench 60 3x8"]) expect(takeDay(t, today), t).toBeNull();
  });
});

describe("units", () => {
  it("gives every weight and distance back as it was typed, whatever the unit", () => {
    const wrong: string[] = [];
    for (let i = 0; i <= 40_000; i += 7) for (const weightUnit of ["kg", "lb"] as const) {
      const s = { weight: i / 100, weightUnit, reps: 5 }, kept = keepSet(s);
      if (!Number.isInteger(kept.w) || JSON.stringify(readKept(JSON.parse(JSON.stringify(kept)))) !== JSON.stringify(s)) wrong.push(`${s.weight} ${weightUnit}`);
    }
    for (let i = 1; i <= 50_000; i += 11) for (const distanceUnit of ["km", "mi", "m"] as const) {
      const s = { distance: i / 1000, distanceUnit }, kept = keepSet(s);
      if (!Number.isInteger(kept.d) || JSON.stringify(readKept(kept)) !== JSON.stringify(s)) wrong.push(`${s.distance} ${distanceUnit}`);
    }
    expect(wrong).toEqual([]);
  });
  it("shows another unit rounded, without touching what is kept", () => {
    const s = kg(60, 8);
    expect(shownIn(s, LB)).toEqual({ weight: 132.3, weightUnit: "lb", reps: 8 });
    expect(shownIn(s, KG)).toEqual(s);
    expect(shownIn({ distance: 5, distanceUnit: "km" }, LB).distance).toBe(3.11);
    expect(shownIn({ distance: 400, distanceUnit: "m" }, LB)).toEqual({ distance: 400, distanceUnit: "m" });
    expect(weightOf({ weight: 1, weightUnit: "kg" })).toBeGreaterThan(weightOf({ weight: 2.2, weightUnit: "lb" }));
  });
  it("begins with the units of the place the computer is in", () => {
    expect(guessUnits(["en-US"], "America/Chicago")).toEqual(LB);
    expect(guessUnits(["en-US"], "Asia/Kolkata")).toEqual(KG);
    expect(guessUnits(["en-GB"], "Europe/London")).toEqual({ weight: "kg", distance: "mi" });
    expect(guessUnits(["en-US"], "America/Sao_Paulo")).toEqual(KG);
    expect(guessUnits(["en-US"], "UTC")).toEqual(LB);
    expect(guessUnits([], undefined)).toEqual(KG);
  });
  it("leaves junk out and checks what comes from outside", () => {
    for (const junk of [null, 5, {}, { w: "60" }, { w: 60, wu: "stone" }, { r: 0 }, { r: 1.5 }, { t: -1 }, { d: Number.NaN, du: "km" }]) expect(readKept(junk)).toBeNull();
    expect(checkSet({ weight: 60, reps: 8 }, LB)).toEqual({ weight: 60, weightUnit: "lb", reps: 8 });
    expect(checkSet({ weight: -1 }, KG)).toBe("weight must be a number from 0 to 2000.");
    expect(checkSet({ reps: 2.5 }, KG)).toBe("reps must be a whole number above 0.");
    expect(checkSet({ distance: 1, distanceUnit: "ft" }, KG)).toBe("distanceUnit must be km, mi or m.");
    expect(checkSet("60x8", KG)).toContain("Each set needs numbers");
    expect(misfit("reps", kg(10, 5))).toBe("a weight");
    expect(misfit("weight", { reps: 5 })).toBeNull();
  });
});

describe("numbers and times as text", () => {
  it("reads what people type and writes it back plainly", () => {
    expect([readNumber("62,5"), readNumber(" 62.5 "), readNumber("62.5.1"), readNumber("x"), readNumber("")]).toEqual([62.5, 62.5, null, null, null]);
    expect([readTime("1:30", 1), readTime("90", 1), readTime("28", 60), readTime("1:02:30", 60), readTime("28 min", 1), readTime("1 h 5 min", 60), readTime("90 s", 60), readTime("1:75", 1), readTime("", 1)]).toEqual([90, 90, 1680, 3750, 1680, 3900, 90, null, null]);
    expect([clock(45), clock(1680), clock(3750)]).toEqual(["0:45", "28:00", "1:02:30"]);
    expect([timeWords(45), timeWords(90), timeWords(1680), timeWords(3720), timeWords(7200)]).toEqual(["45 s", "1 min 30 s", "28 min", "1 h 2 min", "2 h"]);
  });
  it("says the sets of an exercise on one line", () => {
    expect(setsText("weight", [kg(60, 8), kg(60, 8), kg(60, 7), kg(50, 10)], KG)).toBe("60 kg × 8, 8, 7 · 50 kg × 10");
    expect(setsText("weight", [{ reps: 12 }, { reps: 10 }], KG)).toBe("12, 10 reps");
    expect(setsText("reps", [{ reps: 1 }], KG)).toBe("1 rep");
    expect(setsText("distance", [{ distance: 5, distanceUnit: "km", seconds: 1680 }, { seconds: 600 }], KG)).toBe("5 km in 28 min, 10 min");
    expect(setsText("weight", [{ weight: 135, weightUnit: "lb", reps: 5 }])).toBe("135 lb × 5");
  });
});

describe("exercises", () => {
  const own: Exercise[] = [{ id: "x_1", name: "Incline dumbbell press", kind: "weight" }, { id: "bench-press", name: "Flat bench", kind: "weight" }];
  it("has names that are all different, and starters made of them", () => {
    expect(new Set(COMMON.map((c) => c.id)).size).toBe(COMMON.length);
    expect(new Set(COMMON.map((c) => nameKey(c.name))).size).toBe(COMMON.length);
    for (const s of STARTERS) for (const id of s.exercises) expect(COMMON.some((c) => c.id === id), id).toBe(true);
  });
  it("sees one name in its spellings", () => {
    for (const n of ["Push ups", "pushup", "PUSH-UPS", "push–ups"]) expect(findExact([], n)?.id, n).toBe("push-ups");
    expect(nameKey("Leg press")).toBe("legpress");
    expect(nameKey("Crunch")).toBe(nameKey("Crunches"));
  });
  it("takes the numbers into account where a word means two things", () => {
    expect(meantBy([], "row", (k) => k === "distance")?.name).toBe("Rowing machine");
    expect(meantBy([], "row", (k) => k === "weight")?.name).toBe("Row");
    expect(meantBy([], "ran", () => true)?.name).toBe("Run");
    expect(meantBy([], "zercher squat", () => true)).toBeNull();
  });
  it("prefers the person's own name for a common exercise", () => {
    expect(meantBy(own, "bench", () => true)?.name).toBe("Flat bench");
    expect(meantBy(own, "incline", () => true)?.name).toBe("Incline dumbbell press");
    expect(pickFrom(own, "").common.some((c) => c.id === "bench-press")).toBe(false);
  });
  it("finds by any word, the closest name first", () => {
    expect(pickFrom([], "squat").common.map((c) => c.name)).toEqual(["Squat", "Front squat", "Goblet squat"]);
    expect(pickFrom([], "curl").common[0]?.name).toBe("Biceps curl");
    expect(pickFrom([], "pullup").common[0]?.name).toBe("Pull-ups");
    expect(pickFrom([], "jog").common.map((c) => c.name)).toEqual(["Run"]);
    expect(pickFrom([], "zzz")).toEqual({ own: [], common: [], exact: false });
  });
  it("says which ones a name fits when it is several", () => {
    const two: Exercise[] = [{ id: "a", name: "Front squat", kind: "weight" }, { id: "b", name: "Goblet squat", kind: "weight" }];
    expect(byName(two, "squat")).toBe("“squat” fits 2 exercises: Front squat, Goblet squat. Say which one.");
    expect(byName(two, "front")).toEqual(two[0]);
    expect(byName(two, "swim")).toBe("There is no exercise called “swim” yet.");
    expect(readExercises({ items: [two[0], two[0], { id: "c" }, null, { id: "d", name: "X", kind: "?" }] })).toEqual([two[0]]);
    expect(readExercises("junk")).toEqual([]);
  });
});

describe("a workout under way", () => {
  const last = { date: "2026-12-16", sets: [kg(60, 8), kg(60, 7)] };
  it("offers last time's sets one by one, and goes on from the last one", () => {
    const item = { sets: [{ v: kg(62.5, 8) }, { v: {} }, { v: {} }] };
    expect(offered("weight", { sets: [{ v: {} }] }, 0, last)).toEqual(kg(60, 8));
    expect(offered("weight", { sets: [{ v: kg(60, 8) }, { v: {} }, { v: {} }] }, 1, last)).toEqual(kg(60, 7));
    expect(offered("weight", item, 2, last)).toEqual(kg(60, 7));
    expect(offered("weight", item, 1)).toEqual(kg(62.5, 8));
    expect(offered("weight", { sets: [{ v: {} }], target: { each: { reps: 8 } } }, 0)).toEqual({ reps: 8 });
    expect(offered("weight", { sets: [{ v: {} }] }, 0)).toBeNull();
  });
  it("goes on at a new weight in the sets that had one weight last time, and leaves sets of other weights alone", () => {
    const three = { date: "2026-12-16", sets: [kg(60, 8), kg(60, 7), kg(60, 6)] }, new_ = { sets: [{ v: kg(62.5, 8) }, { v: {} }, { v: {} }] };
    expect([1, 2].map((i) => offered("weight", new_, i, three))).toEqual([kg(62.5, 7), kg(62.5, 6)]);
    // Back to the old weight in the second set: the third follows the newest.
    expect(offered("weight", { sets: [{ v: kg(62.5, 8) }, { v: kg(60, 8) }, { v: {} }] }, 2, three)).toEqual(kg(60, 6));
    const up = { date: "2026-12-16", sets: [kg(40, 10), kg(60, 8), kg(80, 5)] };
    expect([1, 2].map((i) => offered("weight", new_, i, up))).toEqual([kg(60, 8), kg(80, 5)]);
  });
  it("offers what a set held before it was cleared, first of all", () => {
    expect(offered("weight", { sets: [{ v: {}, was: kg(70, 3) }] }, 0, last)).toEqual(kg(70, 3));
  });
  it("adds only what is missing", () => {
    expect(filled("weight", { weight: 65, weightUnit: "kg" }, kg(60, 8))).toEqual(kg(65, 8));
    expect(filled("weight", {}, null)).toEqual({});
    expect(filled("distance", { seconds: 600 }, { distance: 5, distanceUnit: "km", seconds: 1680 })).toEqual({ seconds: 600 });
  });
  it("has as many sets as planned, else as last time", () => {
    expect(firstSets("weight", { sets: 5 }, last)).toHaveLength(5);
    expect(firstSets("weight", undefined, last)).toHaveLength(2);
    expect(firstSets("weight")).toHaveLength(3);
    expect(firstSets("distance")).toEqual([{ v: {} }]);
  });
  it("keeps the sets that say something, and counts those only begun", () => {
    const items = [{ key: "a", ex: "b", sets: [{ v: kg(60, 8) }, { v: { weight: 60, weightUnit: "kg" as const } }, { v: {} }] }, { key: "c", ex: "gone", sets: [{ v: kg(1, 1) }] }, { key: "d", ex: "p", sets: [{ v: {} }] }];
    expect(doneItems(items, (ex) => (ex === "gone" ? undefined : ex === "b" ? "weight" : "reps"))).toEqual({ items: [{ ex: "b", sets: [kg(60, 8)] }], begun: 2 });
  });
  it("comes back from storage as it was", () => {
    const u: UnderWay = { id: "w_1", rev: 4, date: "2026-12-23", startedAt: 5, name: "Legs", note: "n", rest: { ends: 9, seconds: 60 }, items: [{ key: "a", ex: "squat", target: { sets: 3, each: { reps: 5 } }, sets: [{ v: { weight: 132.5, weightUnit: "lb", reps: 5 } }, { v: {}, was: kg(60, 5) }] }] };
    expect(readUnderWay(JSON.parse(JSON.stringify(keepUnderWay(u))))).toEqual(u);
    for (const junk of [null, "x", {}, { id: "a", date: "never" }]) expect(readUnderWay(junk)).toBeNull();
    expect(readUnderWay({ id: "a", date: "2026-12-23", items: [null, { ex: "" }, { ex: "run", sets: [null, { v: 5 }] }] })?.items).toEqual([{ key: "i2", ex: "run", sets: [{ v: {} }, { v: {} }] }]);
  });
  it("counts in metres in a pool, or where metres were written before", () => {
    expect(metresFor("swim", [])).toBe(true);
    expect(metresFor("swim", [{ distance: 1, distanceUnit: "km" }])).toBe(false);
    expect(metresFor("run", [{ seconds: 5 }, { distance: 400, distanceUnit: "m" }])).toBe(true);
  });
});

describe("what is kept", () => {
  it("leaves out a workout that cannot be read, and sorts the rest", () => {
    const w = (id: string, date: string, at: number): Workout => ({ id, date, at, name: "", note: "", items: [{ ex: "run", sets: [{ seconds: 60 }] }] });
    const kept = [keepWorkout(w("a", "2026-12-01", 1)), null, { id: "x" }, { ...keepWorkout(w("b", "2026-12-05", 1)), items: [{ ex: "run", s: [{}] }] }, keepWorkout(w("c", "2026-12-01", 2)), keepWorkout(w("d", "2026-11-30", 1))];
    expect(readMonth({ items: kept }, "2026-12").map((x) => x.id)).toEqual(["c", "a"]);
    expect(readMonth([], "2026-12")).toEqual([]);
    expect(readPlans({ items: [{ id: "p", name: "A", items: [{ ex: "run", sets: 0 }, 5] }, { id: "q" }] })).toEqual([{ id: "p", name: "A", items: [{ ex: "run" }] }]);
  });
  it("calls a workout by its name, or by what was in it", () => {
    expect(titleOf("Legs", ["Squat"])).toBe("Legs");
    expect(titleOf("", ["Run", "Run"])).toBe("Run");
    expect(titleOf("", [])).toBe("Workout");
    expect(someOf(["A", "B", "C", "D", "E"])).toBe("A, B, C and 2 more");
    expect(someOf(["A", "B", "C", "D"])).toBe("A, B, C, D");
    expect([targetText("weight", { sets: 3, each: { reps: 8 } }, KG), targetText("weight", { sets: 3 }, KG), targetText("reps", { each: { reps: 8 } }, KG), targetText("time", { sets: 2, each: { seconds: 45 } }, KG), targetText("distance", { each: { distance: 5, distanceUnit: "km" } }, KG), targetText("weight", undefined, KG)]).toEqual(["3 × 8", "3 sets", "8 reps", "2 × 45 s", "5 km", ""]);
  });
});

describe("an exercise over time", () => {
  const entry = (date: string, ...sets: SetVals[]): Entry => ({ workout: `w${date}`, date, sets });
  const run = (distance: number, minutes: number): SetVals => ({ distance, distanceUnit: "km", seconds: minutes * 60 });
  it("finds the best ever, and of two that are equal the first", () => {
    const list = [entry("2026-12-20", kg(60, 8), kg(62.5, 5)), entry("2026-12-10", kg(62.5, 6), kg(40, 20)), entry("2026-12-01", kg(62.5, 6))];
    expect(bests("squat", "weight", list, KG)).toEqual([{ label: "Heaviest", text: "62.5 kg × 6", date: "2026-12-01", workout: "w2026-12-01" }]);
    expect(bests("squat", "weight", [entry("2026-12-20", { reps: 12 })], KG)[0]).toMatchObject({ label: "Most reps", text: "12 reps" });
    expect(bests("x", "reps", [entry("2026-12-20", { reps: 8 }, { reps: 10 })], KG)[0]?.text).toBe("10 reps");
    expect(bests("x", "time", [], KG)).toEqual([]);
  });
  it("compares kilograms with pounds", () => {
    expect(bests("squat", "weight", [entry("2026-12-20", { weight: 135, weightUnit: "lb", reps: 5 }), entry("2026-12-10", kg(61, 5))], KG)[0]).toMatchObject({ text: "61.2 kg × 5", date: "2026-12-20" });
    // 220.5 lb is 16 grams more than 100 kg and reads the same, so the reps decide, in either unit.
    const both = [entry("2027-01-02", { weight: 220.5, weightUnit: "lb", reps: 1 }), entry("2026-12-30", kg(100, 5))];
    expect(bests("squat", "weight", both, KG)[0]).toMatchObject({ text: "100 kg × 5", date: "2026-12-30" });
    expect(bests("squat", "weight", both, { weight: "lb", distance: "mi" })[0]).toMatchObject({ text: "220.5 lb × 5", date: "2026-12-30" });
  });
  it("says how fast a run was per kilometre, a ride in an hour and a swim per 100 m", () => {
    const runs = [entry("2026-12-20", run(10, 55)), entry("2026-12-10", run(5, 25))];
    expect(bests("run", "distance", runs, KG)).toMatchObject([{ label: "Longest", text: "10 km in 55 min" }, { label: "Fastest", text: "5:00 per km", detail: "5 km in 25 min", date: "2026-12-10" }]);
    expect(bests("run", "distance", runs, LB)[1]?.text).toBe("8:03 per mi");
    expect(bests("cycle", "distance", [entry("2026-12-20", run(24, 60))], KG)[1]?.text).toBe("24 km/h");
    expect(bests("swim", "distance", [entry("2026-12-20", { distance: 1500, distanceUnit: "m", seconds: 1800 })], KG)[1]?.text).toBe("2:00 per 100 m");
    expect(bests("run", "distance", [entry("2026-12-20", { seconds: 1800 })], KG)).toMatchObject([{ label: "Longest", text: "30 min" }]);
  });
  it("draws the best set of each workout, oldest first, from two workouts on", () => {
    const list = [entry("2026-12-20", kg(60, 8), kg(65, 3)), entry("2026-12-10", kg(50, 5))];
    expect(charts("squat", "weight", list, KG).map((c) => [c.id, c.points.map((p) => p.value)])).toEqual([["weight", [50, 65]]]);
    expect(charts("squat", "weight", list.slice(1), KG)).toEqual([]);
    const runs = charts("run", "distance", [entry("2026-12-20", run(5, 25)), entry("2026-12-10", run(5, 30))], KG);
    expect(runs.map((c) => [c.id, !!c.lowOnTop, c.points.map((p) => p.value)])).toEqual([["pace", true, [360, 300]], ["distance", false, [5, 5]]]);
  });
  it("stays small with years of workouts, and keeps the best in it", () => {
    const list = Array.from({ length: 1500 }, (_, i) => entry(addDays("2026-12-20", -i), kg(i === 700 ? 200 : 60 + (i % 5), 5)));
    const [c] = charts("squat", "weight", list, KG);
    expect(c?.points.length).toBeLessThanOrEqual(90);
    expect(Math.max(...(c?.points ?? []).map((p) => p.value))).toBe(200);
  });
});

describe("the table", () => {
  it("has a row for each set, as typed, and no cell that runs as a formula", () => {
    const { csv, rows } = toCsv([{ id: "w", date: "2026-12-20", name: "=Legs, heavy", title: "", note: "a \"b\"", text: "", exercises: [{ id: "s", name: "Squat", kind: "weight", text: "", sets: [{ weight: 135, weightUnit: "lb", reps: 5 }, { reps: 6 }] }, { id: "r", name: "Run", kind: "distance", text: "", sets: [{ distance: 5, distanceUnit: "km", seconds: 1680 }] }] }]);
    expect(rows).toBe(3);
    expect(csv.split("\r\n")).toEqual(["Date,Workout,Exercise,Set,Weight,Weight unit,Reps,Distance,Distance unit,Time,Seconds,Note,Workout number", "2026-12-20,\"'=Legs, heavy\",Squat,1,135,lb,5,,,,,\"a \"\"b\"\"\",1", "2026-12-20,\"'=Legs, heavy\",Squat,2,,,6,,,,,,1", "2026-12-20,\"'=Legs, heavy\",Run,1,,,,5,km,28:00,1680,,1", ""]);
    expect([cell("+1"), cell("@x"), cell("-"), cell("plain")]).toEqual(["'+1", "'@x", "'-", "plain"]);
  });
});
