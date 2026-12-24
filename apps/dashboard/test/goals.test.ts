import { expect, it } from "vitest";
import {
  GOALS_MAX, LOG_MAX, OPEN_MAX, changedGoal, foldsAway, foldsFor, fromSharedKey, goalId, goalsNow, goalsProblem, leftToGo, byWords, movedWords, newGoal, newStep, newTold, nextNow, noRoomFor, nowId, overOf,
  reachedWords, sharedKey, stepId, stepsShown, sumId, toldId, tooFar, whereWords, type Goal, type GoalFields, type GoalsValue, type NowValue,
} from "../src/core/goals";
import { AMOUNT_MAX } from "../src/core/amounts";
import type { RoomEntry } from "../src/core/teamLinks";

const NOW = new Date(2026, 0, 14, 10, 30).getTime(), MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** A room as the Portal keeps it: it numbers what it takes, and a write over an entry must have read the last one. */
class Portal {
  seq = 0; now = NOW; rows = new Map<string, RoomEntry>();
  put(id: string, value: GoalsValue, by = "asha", at = this.now) { this.rows.set(id, { id, value, by, at, seq: ++this.seq }); return this; }
  goal(key: string, f: GoalFields, by = "asha") { return this.put(goalId(key), newGoal(f, by, this.now), by); }
  press(key: string, by: string, d = 1000, note?: string) { return this.put(stepId(key, `${by}${this.seq}`), newStep(d, by, note), by); }
  type(key: string, by: string, to: number, note?: string) {
    const g = this.one(key), t = `${by}${this.seq}`;
    this.put(toldId(key, t), newTold(to - g.total, by, note), by);
    return this.put(nowId(key), nextNow(this.all(), key, t, { off: (g.off ?? g.start) + to - g.total }), by);
  }
  all() { return [...this.rows.values()]; }
  one(key: string): Goal { const g = goalsNow(this.all()).find((x) => x.key === key); if (!g) throw new Error(`no ${key}`); return g; }
  /** Everybody's Dashboard at a minute tick: `clear` is false when one is closed between the two halves. */
  tidy(people: string[], clear = true) {
    for (const me of people) {
      for (const f of foldsFor(this.all(), me, this.now)) { if ((this.rows.get(f.id)?.seq ?? 0) !== f.ifSeq) throw new Error("not over the last one"); this.put(f.id, f.value, me); }
      if (clear) for (const e of overOf(this.all(), me, this.now)) this.rows.delete(e.id);
    }
  }
}
const shuffled = <T,>(a: T[], seed: number) => { const b = [...a]; let s = seed; for (let i = b.length - 1; i > 0; i--) { s = (s * 1103515245 + 12345) & 0x7fffffff; const j = s % (i + 1); [b[i], b[j]] = [b[j] as T, b[i] as T]; } return b; };

it("two people who press at once both count, in whatever order it arrives", () => {
  const p = new Portal().goal("a", { title: "Customers interviewed", target: 20_000, unit: "customers", at: 5_000 });
  for (let i = 0; i < 4; i++) p.press("a", "asha").press("a", "ben");
  expect(p.one("a").total).toBe(13_000);
  for (let s = 1; s < 20; s++) expect(goalsNow(shuffled(p.all(), s))[0]).toEqual(p.one("a"));
  expect(whereWords(p.one("a"), "en")).toBe("13 of 20 customers");
});

it("two people who type the same number mean the same number; presses after it count on top", () => {
  const p = new Portal().goal("a", { title: "A", target: 20_000 }).press("a", "ben").type("a", "asha", 15_000);
  expect(p.one("a").total).toBe(15_000);
  // Ben typed over what he read before hers: his entry never became the number, so it says nothing.
  p.put(toldId("a", "late"), newTold(14_000, "ben"), "ben").press("a", "ben");
  expect(p.one("a").total).toBe(16_000);
  expect(p.one("a").log.map((s) => [s.by, s.from, s.to])).toEqual([["ben", 15_000, 16_000], ["asha", 1_000, 15_000], ["ben", 0, 1_000]]);
  p.now += 11 * MIN;
  expect(overOf(p.all(), "ben", p.now).map((e) => e.id)).toEqual([toldId("a", "late")]);
});

it("older presses are added up by who made them, count once at every point between, and the room stays small", () => {
  const p = new Portal().goal("a", { title: "A", target: 5_000_000 });
  let sum = 0, most = 0;
  for (let day = 0; day < 120; day++) {
    p.now += DAY / 4;
    for (let i = 0; i < 9; i++) { const d = i % 4 === 3 ? -1000 : i % 3 === 0 ? 2500 : 1000; p.press("a", i % 2 ? "asha" : "ben", d); sum += d; }
    p.now += 11 * MIN;
    p.tidy(["asha", "ben"], day % 3 !== 0);
    expect(p.one("a").total).toBe(sum);
    most = Math.max(most, p.all().length);
  }
  expect(most).toBeLessThan(80);
  for (const e of p.all()) expect(JSON.stringify(e.value).length).toBeLessThan(30_000);
  const log = p.one("a").log;
  expect(log).toHaveLength(LOG_MAX);
  // One chain: each step begins where the one before it ended.
  expect(log[0]?.to).toBe(sum);
  for (let i = 1; i < log.length; i++) expect(log[i]?.to).toBe(log[i - 1]?.from);
});

it("a press that is sent once more after it was added up and cleared does not count twice", () => {
  const p = new Portal().goal("a", { title: "A", target: 100_000 });
  for (let i = 0; i < 30; i++) p.press("a", "asha");
  const before = p.all().filter((e) => e.id.startsWith("step."));
  p.now += HOUR; p.tidy(["asha"]);
  const gone = before.filter((e) => !p.rows.has(e.id));
  expect(gone).toHaveLength(10);
  for (const e of gone) p.put(e.id, e.value as GoalsValue, "asha", e.at);
  expect(p.one("a").total).toBe(30_000);
  p.tidy(["asha"]);
  expect(gone.every((e) => !p.rows.has(e.id)) && p.one("a").total === 30_000).toBe(true);
});

it("nobody can add up for somebody else, take their presses away or say they moved it", () => {
  const p = new Portal().goal("a", { title: "A", target: 100_000 }).press("a", "ben").press("a", "ben");
  const ids = p.all().filter((e) => e.id.startsWith("step.")).map((e) => e.id.split(".")[2] as string);
  p.put(sumId("a", "ben"), { n: -50_000, in: ids, upto: 99 }, "asha");
  p.put(sumId("a", "asha"), { n: 0, in: ids, upto: 0 }, "asha"); // her own sum, his presses: they still count
  expect(p.one("a").total).toBe(2_000);
  expect(p.one("a").log.every((s) => s.by === "ben")).toBe(true);
});

it("what is waiting to be sent counts already, and is the latest", () => {
  const p = new Portal().goal("a", { title: "A", target: 10_000 }).press("a", "ben");
  p.rows.set(stepId("a", "mine"), { id: stepId("a", "mine"), value: newStep(1000, "Asha"), by: "asha", at: NOW - HOUR, seq: 0, pending: true });
  expect(p.one("a").total).toBe(2_000);
  expect(p.one("a").log[0]).toMatchObject({ by: "asha", pending: true, from: 1000, to: 2000 });
  p.now += DAY;
  expect(overOf(p.all(), "asha", p.now).some((e) => e.pending)).toBe(false);
});

it("says truthfully when it is past its number or back again, up or down", () => {
  const p = new Portal().goal("a", { title: "A", target: 3_000, unit: "talks" }).press("a", "ben", 3000);
  const words = () => [whereWords(p.one("a"), "en"), reachedWords(p.one("a"), "en"), leftToGo(p.one("a"), "en"), p.one("a").share];
  expect(words()).toEqual(["3 of 3 talks", "Reached", "", 1]);
  p.press("a", "ben", 1500); expect(words()).toEqual(["4.5 of 3 talks", "Reached, and 1.5 past it", "", 1]);
  p.press("a", "ben", -6000); expect(words()).toEqual(["-1.5 of 3 talks", "", "4.5 to go", 0]);
  // Fewer is better when it started above.
  const q = new Portal().goal("b", { title: "Open bugs", target: 10_000, at: 50_000 });
  expect([q.one("b").down, q.one("b").reached, q.one("b").share]).toEqual([true, false, 0]);
  q.press("b", "ben", -20_000); expect(q.one("b").share).toBe(0.5);
  q.press("b", "ben", -21_000); expect([q.one("b").reached, reachedWords(q.one("b"), "en")]).toEqual([true, "Reached, and 1 past it"]);
  q.press("b", "ben", 5_000); expect(leftToGo(q.one("b"), "en")).toBe("4 to go");
});

it("a goal without a number is done or not, and keeps who said so", () => {
  const p = new Portal().goal("a", { title: "Signed" });
  expect(whereWords(p.one("a"))).toBe("Not done yet");
  const mark = (by: string, done: boolean) => { const t = `${by}${p.seq}`; p.put(toldId("a", t), newTold(0, by, undefined, done), by).put(nowId("a"), nextNow(p.all(), "a", t, { done }), by); };
  mark("Ben", true); mark("Asha", false); mark("Ben", true);
  expect([p.one("a").reached, stepsShown(p.one("a"), "Ben", NOW).map((s) => `${s.who}: ${s.what}`)]).toEqual([true, ["You: Marked done", "Asha: Marked not done", "You: Marked done"]]);
});

it("the names of typed numbers are kept for the last ones only, and the chain stops where it is no longer known", () => {
  const p = new Portal().goal("a", { title: "A", target: 1_000_000 }).press("a", "ben");
  for (let i = 1; i <= 30; i++) p.type("a", i % 2 ? "asha" : "ben", i * 7000);
  p.now += HOUR; p.tidy(["asha", "ben"]);
  const g = p.one("a");
  expect([g.total, g.log.length]).toEqual([210_000, LOG_MAX]);
  expect((p.rows.get(nowId("a"))?.value as NowValue | undefined)?.refs).toHaveLength(LOG_MAX);
  expect(p.all().filter((e) => e.id.startsWith("told."))).toHaveLength(LOG_MAX);
  expect(g.log.at(-1)).toMatchObject({ from: 70_000, to: 77_000 });
});

it("presses close together read as one step, unless a note, another person or time is between them", () => {
  const p = new Portal().goal("a", { title: "A", target: 100_000 });
  p.press("a", "asha").press("a", "asha").press("a", "ben").press("a", "asha", 1000, "The panel day"); p.now += HOUR; p.press("a", "asha");
  expect(stepsShown(p.one("a"), "ben", p.now, "en").map((s) => [s.who, s.what, s.note])).toEqual([["asha", "From 4 to 5", ""], ["asha", "From 3 to 4", "The panel day"], ["You", "From 2 to 3", ""], ["asha", "From 0 to 2", ""]]);
  expect(movedWords(p.one("a"), "asha", p.now)).toMatch(/^You, /);
  expect(movedWords(new Portal().goal("b", { title: "B" }).one("b"), "ben", NOW)).toMatch(/^Added by asha/);
});

it("a reached goal is in sight until its day is over, or for as long as it is kept", () => {
  const p = new Portal().goal("a", { title: "A", target: 1_000 }).press("a", "ben");
  const night = new Date(2026, 0, 14, 23, 59).getTime(), next = new Date(2026, 0, 15, 0, 1).getTime();
  expect([foldsAway(p.one("a"), night), foldsAway(p.one("a"), next), foldsAway({ ...p.one("a"), keep: true }, next), foldsAway({ ...p.one("a"), reached: false }, next)]).toEqual([false, true, false, false]);
  expect(foldsAway(p.one("a"), NOW - DAY)).toBe(false); // a clock that is behind
});

it("holds a few goals at a time", () => {
  const p = new Portal();
  for (let i = 0; i < OPEN_MAX; i++) p.goal(`g${i}`, { title: `G${i}`, target: 1000 });
  expect(noRoomFor(goalsNow(p.all()), 5)).toBe("The team has 5 goals on the way already. Reach one, or remove one, before you add another.");
  for (let i = 0; i < GOALS_MAX; i++) { p.goal(`g${i}`, { title: `G${i}`, target: 1000 }); p.press(`g${i}`, "ben"); }
  expect(noRoomFor(goalsNow(p.all()), 40)).toMatch(/^The team has 20 goals with the reached ones/);
  expect(noRoomFor([], 1500)).toMatch(/Try again tomorrow/);
  expect(noRoomFor([], 40)).toBeNull();
});

it("a removed goal is gone at once and cleared with everything of it a day later; what never had a goal goes too", () => {
  const p = new Portal().goal("a", { title: "A", target: 9_000 }).press("a", "ben").type("a", "asha", 5_000).press("x", "ben");
  const e = p.rows.get(goalId("a")) as RoomEntry;
  p.put(e.id, { ...(e.value as object), gone: true } as GoalsValue, "ben");
  expect(goalsNow(p.all())).toEqual([]);
  p.now += HOUR; expect(overOf(p.all(), "asha", p.now)).toEqual([]);
  p.now += DAY; p.tidy(["asha"]);
  expect(p.all()).toEqual([]);
});

it("what is no goal, step or number is left out and breaks nothing", () => {
  const p = new Portal().goal("a", { title: "A", target: 9_000 }).press("a", "ben");
  const bad: [string, unknown][] = [
    [goalId("b"), { title: "  ", born: 1, start: 0 }], [goalId("c"), { title: "C", born: 1, start: 0.5 }], [goalId("d"), { title: "D", born: 1, start: 0, target: "9" }], [goalId("e"), { title: "E", born: "x", start: 0 }],
    [goalId("f"), { title: "F", born: 1, start: 0, day: "2026-02-31" }], [goalId("g"), null], [stepId("a", "x1"), { d: Number.MAX_VALUE }], [stepId("a", "x2"), { d: "5" }], [stepId("a", "x3"), []],
    [nowId("a"), { off: 1, refs: "no" }], [sumId("a", "ben"), { n: 5, in: [3], upto: 1 }], [toldId("a", "y"), { d: 1.5 }], ["note.a", { d: 1 }], ["step.a", { d: 1000 }], ["goal.<b>", { title: "x", born: 1, start: 0 }],
  ];
  for (const [id, v] of bad) { expect([id, goalsProblem(id, v)]).toEqual([id, expect.any(String)]); p.put(id, v as GoalsValue, "ben"); }
  expect(goalsNow(p.all()).map((g) => [g.key, g.total])).toEqual([["a", 1000]]);
  // Words of any length and marks that hide are cut to one short line.
  p.goal("z", { title: "Z", target: 1000 }); (p.rows.get(goalId("z")) as RoomEntry).value = { title: `Long\n\u202e${"w".repeat(500)}`, name: "n".repeat(300), born: NOW, start: 0, target: 1000, unit: "u".repeat(90) };
  const z = p.one("z"); expect([z.title.length, z.unit.length, z.name.length, /[\n\u202e]/.test(z.title)]).toEqual([80, 20, 64, false]);
  expect(tooFar(AMOUNT_MAX) || !tooFar(AMOUNT_MAX + 1)).toBe(false);
});

it("changed words keep where it is and where it started; a first number starts where the person says", () => {
  const p = new Portal().goal("a", { title: "A", target: 9_000, at: 2_000 }).press("a", "ben");
  const was = p.rows.get(goalId("a"))?.value as ReturnType<typeof newGoal>;
  p.put(goalId("a"), changedGoal({ ...was, keep: true }, { title: "B", target: 12_000, unit: "x", day: "2026-01-31" }, "Ben"), "ben");
  expect(p.one("a")).toMatchObject({ title: "B", total: 3_000, start: 2_000, keep: true, did: "changed", day: "2026-01-31" });
  p.put(goalId("a"), changedGoal(p.rows.get(goalId("a"))?.value as typeof was, { title: "B" }, "Ben"), "ben");
  expect(p.one("a")).toMatchObject({ target: null, unit: "", reached: false });
  p.put(goalId("a"), changedGoal(p.rows.get(goalId("a"))?.value as typeof was, { title: "B", target: 12_000 }, "Ben"), "ben");
  expect(p.one("a").total).toBe(3_000);
});

it("the day in words, and the name teammates' Minis know it by", () => {
  const at = (day: string, reached = false) => byWords({ day, reached }, NOW);
  expect([at("2026-01-14"), at("2026-01-15"), byWords({ reached: false }, NOW)]).toEqual(["due today", "due tomorrow", ""]);
  expect(at("2026-01-31")).toMatch(/^by /); expect(at("2026-01-10")).toMatch(/^was due /); expect(at("2026-01-10", true)).toMatch(/^by /);
  expect([fromSharedKey(sharedKey("g1")), fromSharedKey("goal:<x>"), fromSharedKey("date:g1")]).toEqual(["g1", null, null]);
});
