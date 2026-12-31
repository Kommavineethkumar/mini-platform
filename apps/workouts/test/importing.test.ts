// Files as other workout apps write them, made up here from memory of each one's export, read by the real worker.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { readFile } from "../src/fromFile";
import worker, { type Actions } from "../src/worker";
import { mismatch } from "./schema";

let host: TestHost, restore: () => void;
const start = (kv: Record<string, unknown> = { setup: { v: 1, weight: "kg", distance: "km", rest: 0 } }): void => { host = createTestHost({ manifest, now: new Date(2026, 11, 23, 10), kv }); restore = host.clock.install(); };
beforeEach(() => start());
afterEach(() => restore());
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const refusal = (action: keyof Actions & string, input: unknown): Promise<string> => host.run(worker, action, input as never).then(() => "it went through", (e: Error) => e.message);
/** Every workout, newest first: its day, name, exercises and note on one line. */
const here = async (): Promise<string[]> => (await run("workouts.recent.v1", { limit: 200 })).workouts.map((w) => [w.date, w.name, w.exercises.map((e) => `${e.name} ${e.text}`).join("; "), w.note].filter(Boolean).join(" | "));

const STRONG = `Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE
2026-12-01 18:05:10,"Push day",1h 5m,"Bench Press (Barbell)",W,40,10,0,0,"","Felt good",
2026-12-01 18:05:10,"Push day",1h 5m,"Bench Press (Barbell)",1,60.5,8,0,0,"slow","Felt good",8
2026-12-01 18:05:10,"Push day",1h 5m,"Bench Press (Barbell)",Rest Timer,0,0,0,120,"","Felt good",
2026-12-01 18:05:10,"Push day",1h 5m,"Pull Up",1,0,9,0,0,"","Felt good",
2026-12-01 18:05:10,"Push day",1h 5m,"Running",1,0,0,5.2,1680,"","Felt good",
2026-12-03 07:00:00,"Morning",20m,"Plank",1,0,0,0,90,"","",
2026-12-03 07:00:00,"Morning",20m,"Squat (Barbell)",1,100,0,0,0,"","",
2027-01-03 07:00:00,"Morning",20m,"Plank",1,0,0,0,90,"","",
`;
const HEVY = `"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_lbs","reps","distance_miles","duration_seconds","rpe"
"Legs","4 Dec 2026, 18:10","4 Dec 2026, 19:00","","Squat (Barbell)",,"",0,"warmup",135,5,,,
"Legs","4 Dec 2026, 18:10","4 Dec 2026, 19:00","","Squat (Barbell)",,"",1,"normal",225,5,,,9
"Legs","4 Dec 2026, 18:10","4 Dec 2026, 19:00","","Farmers Walk",,"",0,"normal",70,,0.1,,
"Run","5 Dec 2026, 7:10 AM","5 Dec 2026, 7:40 AM","","Treadmill",,"",0,"normal",,,3.1,1800,
`;

describe("files of other apps", () => {
  it("Strong: sets, notes and times, what stays behind, and exercises that are here under a shorter name", async () => {
    const p = await run("workouts.import.preview.v1", { text: STRONG });
    expect(p).toMatchObject({ adds: 2, from: "Strong", asksWeight: true, asksDistance: true, leftOut: 2, message: "2 workouts to add, from 1 December to 3 December, 5 sets in all." });
    expect(p.leftReasons).toEqual(["1 row is of a day still to come.", "1 row has no reps, time or distance."]);
    expect(p.notes).toEqual(["4 new exercises: Bench press, Pull-ups, Run, Plank.", "1 warm-up set comes along as one, and does not count for a best.", "What does not come along: how hard a set was (RPE) and the rest between sets."]);
    const r = await run("workouts.import.v1", { text: STRONG, name: "strong.csv" });
    expect(r.message).toBe("Added 2 workouts from strong.csv.");
    expect(await here()).toEqual(["2026-12-03 | Morning | Plank 1 min 30 s", "2026-12-01 | Push day | Bench press warm-up 40 kg × 10 · 60.5 kg × 8; Pull-ups 9 reps; Run 5.2 km in 28 min | Felt good\nBench Press (Barbell): slow"]);
    expect(await run("workouts.import.preview.v1", { text: STRONG })).toMatchObject({ adds: 0, message: "Nothing to add." });
    expect((await run("workouts.import.v1", { text: STRONG })).message).toBe("Nothing was added. 2 workouts were here already.");
  });
  it("Hevy: pounds and miles stay exact, a carry keeps its way and loses its weight", async () => {
    const p = await run("workouts.import.preview.v1", { text: HEVY });
    expect(p).toMatchObject({ adds: 2, from: "Hevy", asksWeight: false, asksDistance: false, leftOut: 0 });
    expect(p.notes).toContain("1 set loses a number that its exercise has no place for here.");
    await run("workouts.import.v1", { text: HEVY });
    await run("workouts.setup.set.v1", { weightUnit: "lb", distanceUnit: "mi" });
    expect(await here()).toEqual(["2026-12-05 | Run | Run 3.1 mi in 30 min", "2026-12-04 | Legs | Squat warm-up 135 lb × 5 · 225 lb × 5; Farmers Walk 0.1 mi"]);
  });
  it("a table made by hand: each cell may say its own unit, and body weight is no weight", async () => {
    const text = "\ufeffDate;Exercise;Weight;Reps;Distance;Time\r\n1/12/2026;Bench press;60 kg;8;;\r\n1/12/2026;Bench press;135 lbs;5;;\r\n1/12/2026;Push-ups;BW;20;;\r\n13/12/2026;Run;;;3,1 mi;28 min\r\n13/12/2026;Row;heavy;8;;\r\n";
    expect(await run("workouts.import.preview.v1", { text })).toMatchObject({ adds: 2, asksWeight: false, asksDistance: false, leftOut: 1 });
    await run("workouts.import.v1", { text });
    const { workouts } = await run("workouts.recent.v1", {});
    expect(workouts.map((w) => w.exercises.map((e) => [e.name, e.sets]))).toEqual([
      [["Run", [{ distance: 3.1, distanceUnit: "mi", seconds: 1680 }]]],
      [["Bench press", [{ weight: 60, weightUnit: "kg", reps: 8 }, { weight: 135, weightUnit: "lb", reps: 5 }]], ["Push-ups", [{ reps: 20 }]]],
    ]);
  });
  it("FitNotes: a day is a workout, also when two exercises take turns", async () => {
    const text = "Date,Exercise,Category,Weight (kgs),Reps,Distance,Distance Unit,Time,Comment\n2026-12-02,Flat Barbell Bench Press,Chest,60.0,5,,,,\n2026-12-02,Lat Pulldown,Back,45.0,10,,,,easy\n2026-12-02,Flat Barbell Bench Press,Chest,60.0,4,,,,\n2026-12-02,Cycling,Cardio,,,20,km,0:45:00,\n";
    expect(await run("workouts.import.preview.v1", { text })).toMatchObject({ from: "FitNotes", adds: 1, asksWeight: false, asksDistance: false });
    await run("workouts.import.v1", { text });
    expect(await here()).toEqual(["2026-12-02 | Flat Barbell Bench Press 60 kg × 5, 4; Lat pulldown 45 kg × 10; Cycle 20 km in 45 min | Lat Pulldown: easy"]);
  });
  it("asks for the unit and the order of a date when the file does not say", async () => {
    const text = "Date,Exercise,Weight,Reps\n03/04/2026,Squat,100,5\n";
    expect(await run("workouts.import.preview.v1", { text })).toMatchObject({ dayFirst: true, dayExample: { text: "03/04/2026", date: "2026-04-03" }, asksWeight: true, weightUnit: "kg" });
    await run("workouts.import.v1", { text, dayFirst: false, weightUnit: "lb" });
    await run("workouts.setup.set.v1", { weightUnit: "lb" });
    expect(await here()).toEqual(["2026-03-04 | Squat 100 lb × 5"]);
  });
});

describe("what is here already", () => {
  it("brings back warm-ups as warm-ups, and knows a workout that came before they were told apart", async () => {
    await run("workouts.log.v1", { text: "squat w 40x5, 100 kg 3x5" });
    await run("workouts.log.v1", { text: "ran 5 km in 28 min" });
    const all = await here(), { csv } = await run("workouts.export.v1", {});
    expect(csv.split("\r\n")[0]).toMatch(/,Workout number,Set type$/);
    restore(); start();
    await run("workouts.import.v1", { text: csv });
    expect(await here()).toEqual(all);
    expect(all[1]).toContain("Squat warm-up 40 kg × 5 · 100 kg × 5, 5, 5");
    // The same workout, written down when a warm-up was a set like any other.
    restore(); start();
    await run("workouts.log.v1", { text: "squat 40x5, 100 kg 3x5" });
    expect((await run("workouts.import.preview.v1", { text: csv })).adds).toBe(1);
  });
  it("brings back everything this app saved, as it was", async () => {
    for (const text of ["squat 100x5x5", "ran 5 km in 28 min", "planked 90s", "bench 135 lb x 8, bench 145 lb x 6"]) await run("workouts.log.v1", { text });
    await run("workouts.log.v1", { date: "2026-12-01", name: "=Legs, heavy", note: "two\nlines", exercises: [{ name: "@Odd", sets: [{ reps: 5 }] }, { name: "Squat", sets: [{ weight: 62.5, reps: 5 }] }, { name: "@Odd", sets: [{ reps: 6 }] }] });
    const all = await here(), { csv } = await run("workouts.export.v1", {});
    expect((await run("workouts.import.preview.v1", { text: csv })).adds).toBe(0);
    restore();
    start();
    expect((await run("workouts.import.v1", { text: csv })).added).toBe(5);
    expect((await here()).sort()).toEqual(all.sort());
  });
  it("keeps the order of two workouts of one day, a weight of 0 and a name that begins with an apostrophe", async () => {
    for (const text of ["squat 60 kg x 5", "squat 70 kg x 5"]) await run("workouts.log.v1", { text });
    await run("workouts.log.v1", { name: "'=Late", exercises: [{ name: "Squat", sets: [{ weight: 0, reps: 5 }, { weight: 80, reps: 1 }] }] });
    const all = await here(), { csv } = await run("workouts.export.v1", {});
    expect(all).toEqual(["2026-12-23 | '=Late | Squat 0 kg × 5 · 80 kg × 1", "2026-12-23 | Squat 70 kg × 5", "2026-12-23 | Squat 60 kg × 5"]);
    restore();
    start();
    await run("workouts.import.v1", { text: csv });
    expect(await here()).toEqual(all);
    expect((await run("workouts.last.v1", { exercises: ["squat"] })).last[0]?.sets).toEqual([{ weight: 0, weightUnit: "kg", reps: 5 }, { weight: 80, weightUnit: "kg", reps: 1 }]);
  });
  it("takes the comma in 1,000 lb for thousands, and the one in 62,5 for a decimal", async () => {
    await run("workouts.setup.set.v1", { weightUnit: "lb" });
    await run("workouts.import.v1", { text: 'Date,Exercise,Weight (lb),Reps\n2026-12-01,Leg press,"1,000",5\n2026-12-01,Leg press,"1,012.5",5\n2026-12-01,Leg press,"62,5",5\n' });
    expect(await here()).toEqual(["2026-12-01 | Leg press 1000 lb × 5 · 1012.5 lb × 5 · 62.5 lb × 5"]);
  });
  it("leaves alone what was changed when the import is taken back, and knows it again", async () => {
    await run("workouts.log.v1", { text: "squat 80x5" });
    const r = await run("workouts.import.v1", { text: STRONG, name: "strong.csv" });
    const [w] = (await run("workouts.recent.v1", {})).workouts.filter((x) => x.name === "Morning");
    await run("workouts.update.v1", { id: w?.id ?? "", exercises: [{ name: "Plank", sets: [{ seconds: 100 }] }] });
    expect((await run("workouts.import.preview.v1", { text: STRONG })).adds).toBe(0);
    expect((await run("workouts.import.last.v1", {})).last).toMatchObject({ id: r.id, name: "strong.csv", count: 2 });
    expect((await run("workouts.import.undo.v1", { id: r.id })).message).toBe("Took back 1 workout from strong.csv. 1 you changed or deleted since stays as it is.");
    expect((await run("workouts.exercise.list.v1", {})).exercises.map((e) => e.name).sort()).toEqual(["Plank", "Squat"]);
    expect(await refusal("workouts.import.undo.v1", { id: r.id })).toBe("That import can no longer be taken back.");
    expect((await run("workouts.import.last.v1", {})).last).toBeUndefined();
  });
  it("gives an exercise another name when its numbers do not fit the one of that name", async () => {
    await run("workouts.log.v1", { text: "10 pull-ups" });
    await run("workouts.import.v1", { text: "Date,Exercise,Weight (kg),Reps\n2026-12-01,Pull Up,10,5\n2026-12-01,Pull Up,0,8\n" });
    expect((await here())[1]).toBe("2026-12-01 | Pull Up with weight 10 kg × 5 · 8 reps");
  });
  it("adds years of workouts in steps", async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => { const d = new Date(Date.UTC(2020, 0, 1 + i * 2)).toISOString().slice(0, 10); return [1, 2, 3, 4].map((s) => `${d} 18:00:00,Day,1h,"Bench Press (Barbell)",${s},${60 + (i % 9)},${s + 4},0,0,,,`).join("\n"); }).join("\n");
    const text = `${STRONG.split("\n")[0]}\n${rows}\n`, r = await run("workouts.import.v1", { text, name: "years.csv" });
    expect(r.added).toBe(1200);
    expect((await run("workouts.exercise.history.v1", { name: "Bench press" })).count).toBe(1200);
    expect((await run("workouts.import.undo.v1", { id: r.id })).removed).toBe(1200);
    expect([...host.kv.keys()].filter((k) => k.startsWith("month:"))).toEqual([]);
  }, 30_000);
});

describe("trouble", () => {
  it("says what is wrong, and adds nothing", async () => {
    expect(await refusal("workouts.import.v1", { text: "a,b\n1,2" })).toContain("No columns for a date and an exercise");
    expect(await refusal("workouts.import.v1", {})).toBe("text must be the content of the file.");
    expect(await refusal("workouts.import.v1", { text: "Date,Exercise\n" })).toBe("There are no workouts in this file.");
    expect(await refusal("workouts.import.v1", { text: "PK\u0000" })).toContain("can’t be read");
    expect(await refusal("workouts.import.v1", { text: `Date,Exercise,Reps\n${"2026-12-01,a,1\n".repeat(60_001)}` })).toContain("60001 rows");
    const many = Array.from({ length: 401 }, (_, i) => `2026-12-01,Move ${i},5`).join("\n");
    expect(await refusal("workouts.import.v1", { text: `Date,Exercise,Reps\n${many}` })).toBe("it went through");
  });
  it("takes odd rows for what they are", () => {
    const f = readFile("Date,Exercise,Weight,Reps\n2026-12-01,__proto__,-5,5\n2026-12-01,<b>x</b>,1e9,5\nsoon,Squat,1,1\n2026-12-01,,1,1\n2026-12-01,constructor,1,1\n", "2026-12-23", { weight: "kg", distance: "km" });
    if ("help" in f) throw new Error(f.help);
    expect(f.left.map((l) => [l.text, l.reason])).toEqual([["__proto__", "numbers"], ["<b>x</b>", "numbers"], ["soon", "date"], ["", "name"]]);
    expect(f.workouts[0]?.items.map((i) => i.name)).toEqual(["constructor"]);
  });
});
