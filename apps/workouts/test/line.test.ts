import { describe, expect, it } from "vitest";
import type { Exercise } from "../src/exercises";
import { exampleIn, LINE_MAX, readLine } from "../src/line";
import { setsText } from "../src/sets";

const KG = { weight: "kg", distance: "km" } as const, TODAY = "2026-12-23";
/** What the line is understood as, the way the panel under it says it; a new exercise has a star. */
function say(text: string, own: Exercise[] = [], units: Parameters<typeof readLine>[2] = KG): string {
  const r = readLine(text, own, units, TODAY);
  if (!r.ok) return `? ${r.help}`;
  return [...r.items.map((i) => `${i.exercise.name}${i.exercise.id ? "" : "*"}: ${setsText(i.exercise.kind, i.sets)}`), ...(r.note ? [`note ${r.note}`] : []), ...(r.date === TODAY ? [] : [r.date])].join(" | ");
}
const all = (cases: Record<string, string>): void => expect(Object.fromEntries(Object.keys(cases).map((t) => [t, say(t)]))).toEqual(cases);

describe("the line", () => {
  it("reads a weight in the thousands with its comma", () => all({
    "deadlift 1,000 lb x 1": "Deadlift: 1000 lb × 1",
    "leg press 1,250 lbs 3x8": "Leg press: 1250 lb × 8, 8, 8",
    "bench press 62,5 kg 3x8": "Bench press: 62.5 kg × 8, 8, 8",
    "ran 1,609 km in 7 min": "Run: 1.609 km in 7 min",
  }));
  it("reads distance and time", () => all({
    "ran 5 km in 28 min yesterday": "Run: 5 km in 28 min | 2026-12-22",
    "ran 5k in 28": "Run: 5 km in 28 min",
    "ran 5 km in 28m": "Run: 5 km in 28 min",
    "ran 5 km, 28 min": "Run: 5 km in 28 min",
    "30 min 5 km run": "Run: 5 km in 30 min",
    "I ran 5,5 km in 28:30": "Run: 5.5 km in 28 min 30 s",
    "ran 5 km in 28 min and 30 s": "Run: 5 km in 28 min 30 s",
    "run 15 km in 1:30": "Run: 15 km in 1 h 30 min",
    "walked 1h05": "Walk: 1 h 5 min",
    "cycled 45 min": "Cycle: 45 min",
    "run 5 miles in 45 min": "Run: 5 mi in 45 min",
    "swim 1500 m in 32:10": "Swim: 1500 m in 32 min 10 s",
    "ran 400 m in 1:20, 400 m in 1:25": "Run: 400 m in 1 min 20 s, 400 m in 1 min 25 s",
    "row 2 km in 8 min": "Rowing machine: 2 km in 8 min",
    "3 december ran 5 km": "Run: 5 km | 2026-12-03",
  }));
  it("reads warm-ups, before or after their numbers", () => {
    all({
      "squat w 40x5, 60x5, 100x5": "Squat: warm-up 40 kg × 5 · 60 kg × 5 · 100 kg × 5",
      "squat w 40x5, w 60x3, 100x5": "Squat: warm-up 40 kg × 5 · warm-up 60 kg × 3 · 100 kg × 5",
      "squat, w 40x5, 100 kg 3x5": "Squat: warm-up 40 kg × 5 · 100 kg × 5, 5, 5",
      "squat w40x5, 100 kg 3x5": "Squat: warm-up 40 kg × 5 · 100 kg × 5, 5, 5",
      "bench press warm-up 40 kg 2x10, 60 kg 3x8": "Bench press: warm-up 40 kg × 10, 10 · 60 kg × 8, 8, 8",
      "Bench warm up 40 kg x 10 then 60 kg 3x8": "Bench press: warm-up 40 kg × 10 · 60 kg × 8, 8, 8",
      "bench 60 kg 3x8 warm-up 40 kg x 10": "Bench press: 60 kg × 8, 8, 8 · warm-up 40 kg × 10",
      "squat 40x5 warm-up, 100 kg 3x5": "Squat: warm-up 40 kg × 5 · 100 kg × 5, 5, 5",
      "squat 2 warm-up sets of 5 at 40 kg, 100 kg 3x5": "Squat: warm-up 40 kg × 5, 5 · 100 kg × 5, 5, 5",
      "warm-up 10 min run, 5 km in 28 min": "Run: warm-up 10 min · 5 km in 28 min",
      "run 2 km warm-up, 28 min": "Run: warm-up 2 km · 28 min",
    });
    // An exercise by that name stays one, as before.
    all({
      "warm-up 10 min": "Warm-up*: 10 min",
      "warm-up 10 min, squat 100 kg 3x5": "Warm-up*: 10 min | Squat: 100 kg × 5, 5, 5",
      "squat 100 kg 3x5, warm-up 10 min": "Squat: 100 kg × 5, 5, 5 | Warm-up*: 10 min",
      "w 40x5": "? Say what the warm-up was for, like squat w 40x5.",
    });
    expect(say("squat 100 kg 3x5, warm-up 3x10", [{ id: "x", name: "Warm up", kind: "reps" }])).toBe("Squat: 100 kg × 5, 5, 5 | Warm up: 10, 10, 10 reps");
  });
  it("reads weights, sets and reps in the ways people write them", () => all({
    "bench press 60 kg 3x8": "Bench press: 60 kg × 8, 8, 8",
    "bench 60 3x8": "Bench press: 60 kg × 8, 8, 8",
    "bench 3x8 at 60": "Bench press: 60 kg × 8, 8, 8",
    "bench 3x8@62,5": "Bench press: 62.5 kg × 8, 8, 8",
    "bench 60x8, 8, 7": "Bench press: 60 kg × 8, 8, 7",
    "bench 60kg 8/8/7": "Bench press: 60 kg × 8, 8, 7",
    "bench 60 kg x 8 x 3": "Bench press: 60 kg × 8, 8, 8",
    "bench 60x8x3": "Bench press: 60 kg × 8, 8, 8",
    "bench 3x8x60": "Bench press: 60 kg × 8, 8, 8",
    "bench 60 kg, 3x8": "Bench press: 60 kg × 8, 8, 8",
    "bench 60 kg 3 sets of 8": "Bench press: 60 kg × 8, 8, 8",
    "bench 60 kg 3 sets 8 reps": "Bench press: 60 kg × 8, 8, 8",
    "bench 60 8": "Bench press: 60 kg × 8",
    "bench 135 lb x 8": "Bench press: 135 lb × 8",
    "squat 100x5, 100x5, 90x8": "Squat: 100 kg × 5, 5 · 90 kg × 8",
    "squat 10 10 10": "Squat: 10, 10, 10 reps",
    "row 50 3x10": "Row: 50 kg × 10, 10, 10",
    "cable crunch 30 kg 12, 10, 10": "Cable crunch*: 30 kg × 12, 10, 10",
    "clean and jerk 60 3x3": "Clean and jerk*: 60 kg × 3, 3, 3",
  }));
  it("gives each set its own weight and reps, however they are strung together", () => all({
    "bench 60kg x10 80kg x5": "Bench press: 60 kg × 10 · 80 kg × 5",
    "bench 60x10 80x5 90x3": "Bench press: 60 kg × 10 · 80 kg × 5 · 90 kg × 3",
    "squat 60 kg 8 reps 80 kg 5 reps": "Squat: 60 kg × 8 · 80 kg × 5",
    "squat 8 reps 60 kg 5 reps 80 kg": "Squat: 60 kg × 8 · 80 kg × 5",
    "bench 60kg 3x8 80kg 2x5": "Bench press: 60 kg × 8, 8, 8 · 80 kg × 5, 5",
    "bench 20x5x5": "Bench press: 20 kg × 5, 5, 5, 5, 5",
    "bench 60kgx8": "Bench press: 60 kg × 8",
    "bench 60kgx8x3": "Bench press: 60 kg × 8, 8, 8",
    "bench 100kg 3 x 8,8,6": "Bench press: 100 kg × 8, 8, 6",
    "bench 100kg 3x8/8/6": "Bench press: 100 kg × 8, 8, 6",
    "bench 100 kg 5-5-5": "Bench press: 100 kg × 5, 5, 5",
    "bench 3x8, 60 kg": "Bench press: 60 kg × 8, 8, 8",
    "bench 100x5 3x8": "Bench press: 100 kg × 5, 8, 8, 8",
    // After a comma as without one: nobody goes from 100 kg to 3. Small weights that go down in steps stay weights.
    "bench 100x5, 3x8": "Bench press: 100 kg × 5, 8, 8, 8",
    "bench 100x5, 3x8, 90x6, 2x5": "Bench press: 100 kg × 5, 8, 8, 8 · 90 kg × 6, 5, 5",
    "curl 14x10, 12x10, 10x10, 6x12": "Biceps curl: 14 kg × 10 · 12 kg × 10 · 10 kg × 10 · 6 kg × 12",
    "curl 20x10, 7.5x12, 5x15": "Biceps curl: 20 kg × 10 · 7.5 kg × 12 · 5 kg × 15",
    "bench 3x8, 10-12 reps": "Bench press: 8, 8, 8, 10 reps",
    "bench 100 kg 2x8, 6": "Bench press: 100 kg × 8, 8, 6",
  }));
  it("knows which number is the sets, wherever the word stands", () => all({
    "squat 100kg 5 x 3 sets": "Squat: 100 kg × 5, 5, 5",
    "squat 60 kg 8 reps 3 sets": "Squat: 60 kg × 8, 8, 8",
    "squat 3 sets 60 kg 8 reps": "Squat: 60 kg × 8, 8, 8",
    "squat 3 sets at 60 kg for 8": "Squat: 60 kg × 8, 8, 8",
    "squat 60 kg x 3 sets x 8": "Squat: 60 kg × 8, 8, 8",
    "squat 60 kg x 8 reps x 3 sets": "Squat: 60 kg × 8, 8, 8",
    "squat 3 sets 60 kg": "? Say how many reps each set had, like 3 sets of 8.",
  }));
  it("keeps how hard it was as a note, not as one more set", () => all({
    "deadlift 140kg 3x3 RPE 8": "Deadlift: 140 kg × 3, 3, 3 | note RPE 8",
    "deadlift 140x3 @ rpe 8.5, felt good": "Deadlift: 140 kg × 3 | note Felt good, RPE 8.5",
    "squat 100 kg 5x5 @8 rpe and bench 60 3x8 rir 2": "Squat: 100 kg × 5, 5, 5, 5, 5 | Bench press: 60 kg × 8, 8, 8 | note RPE 8, RIR 2",
  }));
  it("reads metres in the thousands, and minutes and seconds in one word", () => all({
    "swam 1,500 m in 32 min": "Swim: 1500 m in 32 min",
    "ran 5.000 metres in 25:10": "Run: 5000 m in 25 min 10 s",
    "leg press 1.000 kg x 2": "Leg press: 1000 kg × 2",
    "plank 1m30s": "Plank: 1 min 30 s",
    "run 50m 10s": "Run: 50 m in 10 s",
  }));
  it("reads reps and times", () => all({
    "pull-ups 10, 8, 8": "Pull-ups: 10, 8, 8 reps",
    "pullups 3x8": "Pull-ups: 8, 8, 8 reps",
    "push ups 15x3": "Push-ups: 15, 15, 15 reps",
    "pull-ups 12, 10 yesterday": "Pull-ups: 12, 10 reps | 2026-12-22",
    "pull-ups 12, 10 on monday": "Pull-ups: 12, 10 reps | 2026-12-21",
    "did 3 sets of 8 push ups": "Push-ups: 8, 8, 8 reps",
    "plank 1:30": "Plank: 1 min 30 s",
    // A unit after a clock time belongs to it, and says which half of it is the minutes.
    "ran 5 km in 28:30 min": "Run: 5 km in 28 min 30 s",
    "rowed 2 km in 8:30 minutes and plank 1:30 min": "Rowing machine: 2 km in 8 min 30 s | Plank: 1 min 30 s",
    "yoga 1:30 h": "Yoga: 1 h 30 min",
    "walk 5 km in 1:05 hours": "Walk: 5 km in 1 h 5 min",
    "ran 21 km in 1:45:30 h": "Run: 21 km in 1 h 45 min 30 s",
    "plank 3x45 s": "Plank: 45 s, 45 s, 45 s",
    "plank 45s x 3": "Plank: 45 s, 45 s, 45 s",
    "yoga 40m": "Yoga: 40 min",
    "sun salutations 10 min": "Sun salutations*: 10 min",
  }));
  it("reads a time in words", () => all({
    "went swimming for half an hour": "Swim: 30 min",
    "walked an hour": "Walk: 1 h",
    "yoga for an hour and a half": "Yoga: 1 h 30 min",
    "cycled an hour and 10 min": "Cycle: 1 h 10 min",
    "rowed for a quarter of an hour": "Rowing machine: 15 min",
    "ran 8 km in three quarters of an hour": "Run: 8 km in 45 min",
  }));
  it("gives its examples in the person's own units", () => {
    const LB = { weight: "lb", distance: "mi" } as const;
    expect(say("leg day", [], LB)).toBe("? Add how much, like bench press 135 lb 3x8 or ran 3 miles in 28 min.");
    expect(say(exampleIn(LB), [], LB)).toBe("Run: 3 mi in 28 min");
  });
  it("takes several exercises, and keeps other words as a note", () => all({
    "ran 5 km in 28 min and bench 60 3x8 on monday": "Run: 5 km in 28 min | Bench press: 60 kg × 8, 8, 8 | 2026-12-21",
    "squat 3x8, bench 60 3x8, plank 1 min 30": "Squat: 8, 8, 8 reps | Bench press: 60 kg × 8, 8, 8 | Plank: 1 min 30 s",
    "ran 5 km in the park in 28 min": "Run: 5 km in 28 min | note Park",
    "ran 5 km in 28 min, felt good": "Run: 5 km in 28 min | note Felt good",
  }));
  it("says what to type where a reading could be wrong", () => all({
    "": "? Type what you did, like ran 5 km in 28 min.",
    "ran 5 km in 28 min 31 feb": "? There is no such day. Write one like 3 December.",
    "ran 5 km in 28 min feb 30": "? There is no such day. Write one like 3 December.",
    "leg day": "? Add how much, like bench press 60 kg 3x8 or ran 5 km in 28 min.",
    P90X: "? Add how much, like bench press 60 kg 3x8 or ran 5 km in 28 min.",
    "=SUM(1)": "? Add how much, like bench press 60 kg 3x8 or ran 5 km in 28 min.",
    "60 kg 3x8": "? Say what it was, like ran 5 km in 28 min.",
    "bench 60": "? Say how many reps, like 60 kg 3x8.",
    "bench 60 kg": "? Say how many reps, like 60 kg 3x8.",
    "plank 90": "? Say what 90 is, like 90 min or 90 s.",
    "ran 5": "? Say what 5 is, like 5 km or 5 min.",
    "ran 12m": "? Write 12 min for minutes, or 12 metres.",
    "ran 5 km at 5:30/km": "? Write the whole time and not the pace, like ran 5 km in 28 min.",
    "ran 5 km tomorrow": "? That day is still to come. This line is for what you have done.",
    "ran 5 km 2027-01-01": "? That day is still to come. This line is for what you have done.",
    "bench 8.5 reps": "? Reps are whole numbers, like 60 kg 3x8.",
    "bench 9999 kg 3x8": "? One of the numbers is too small or too large to keep.",
    "bench 60 kg 900x8": "? Up to 60 sets of an exercise fit in one line.",
    "pull-ups 10 kg 3x5": "? For Pull-ups you write down reps, not a weight. Write weighted pull-ups for that.",
  }));
  it("uses the person's own units and exercises", () => {
    expect(say("bench 135 3x5", [], { weight: "lb", distance: "mi" })).toBe("Bench press: 135 lb × 5, 5, 5");
    const own: Exercise[] = [{ id: "x_1", name: "Cable crunch", kind: "weight" }, { id: "run", name: "Morning run", kind: "distance" }];
    expect(say("cable crunches 30 kg 3x10", own)).toBe("Cable crunch: 30 kg × 10, 10, 10");
    expect(say("ran 5 km", own)).toBe("Morning run: 5 km");
  });
  it("takes a weight that was added, and not as a part of the name", () => {
    expect(say("weighted dips +10 kg 3x5")).toBe("Weighted dips: 10 kg × 5, 5, 5");
    expect(say("weighted dips +10kg x 5, +20kg x 3")).toBe("Weighted dips: 10 kg × 5 · 20 kg × 3");
    expect(say("dips 3x10 +20kg")).toBe("? For Dips you write down reps, not a weight. Write weighted dips for that.");
    expect(say("bench 60 kg 3x5 + squat 100 kg 3x5")).toBe("Bench press: 60 kg × 5, 5, 5 | Squat: 100 kg × 5, 5, 5");
  });
  it("says that a year has no 29 February", () => expect(say("ran 5 km 29 feb")).toBe("? There is no such day. Write one like 3 December."));
  it("never breaks on odd text", () => {
    for (const t of ["x", "3x", "x3", "@@@ 5", "5 5 5 5 5", "1:2:3", "::", "🏋️ 60 kg 3x8", "a".repeat(5000), "9".repeat(400), "bench 1e9 3x8", "bench\n60 3x8\nrow 50 3x8", ", , ,", "and and 5 and"]) expect(typeof say(t.slice(0, LINE_MAX)), t.slice(0, 20)).toBe("string");
    expect(say("bench 60 3x8\nrow 50 3x8")).toBe("Bench press: 60 kg × 8, 8, 8 | Row: 50 kg × 8, 8, 8");
  });
});
