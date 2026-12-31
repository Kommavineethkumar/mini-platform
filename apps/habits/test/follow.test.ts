// A habit that ticks itself: what it counts, once, from what Flashcards and Focus answer.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import cards from "../../flashcards/src/worker";
import workouts from "../../workouts/src/worker";
import manifest from "../manifest.json";
import { dateText, localDay } from "../src/days";
import { ASKS, type Followed, followedText, readDone } from "../src/follow";
import worker, { type Actions } from "../src/worker";
import { fakeSchedule } from "./schedule";

const SELF = { kind: "app" as const, appId: "dev.mini.habits" };
let host: ReturnType<typeof createTestHost>, restore: () => void, plan: ReturnType<typeof fakeSchedule>;
let blocks: { title: string; completedAt: string; focusedMin: number }[], decks: { date: string; decks: { id: string; name: string; answers: number }[] }[], down: boolean, trained: { date: string; name: string; exercises: { name: string }[] }[];
const day = (back = 0) => dateText(localDay() - back);
const at = (d: number, h: number) => host.clock.set(new Date(2026, 11, d, h));
const block = (title: string, focusedMin: number) => { blocks.unshift({ title, focusedMin, completedAt: new Date().toISOString() }); };
const answers = (name: string, n: number, back = 0) => { decks = [...decks.filter((d) => d.date !== day(back) || d.decks[0]?.name !== name), { date: day(back), decks: [{ id: name, name, answers: n }] }]; };

beforeEach(() => {
  blocks = []; decks = []; trained = []; down = false; plan = fakeSchedule();
  host = createTestHost({
    manifest, now: new Date(2026, 11, 24, 9), caps: plan.caps,
    actions: {
      [ASKS.flashcards.action]: () => { if (down) throw new Error("Flashcards is off."); return { days: decks }; },
      [ASKS.focus.action]: () => ({ digests: blocks }),
      [ASKS.workouts.action]: () => ({ workouts: trained }),
    },
  });
  restore = host.clock.install();
});
afterEach(() => restore());

const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"], x: object = {}) => host.run<Actions[K]["output"]>(worker, action, input, x);
const add = async (input: Actions["habits.add.v1"]["input"]) => (await run("habits.add.v1", input)).habit;
const follow = async () => (await run("habits.follow.v1", {})).ticked;
const now = async (id: string) => (await run("habits.list.v1", {})).habits.find((h) => h.id === id)?.today;

describe("a habit that ticks itself", () => {
  it("asks nobody when no habit does", async () => {
    await add({ name: "Read" });
    expect(await follow()).toEqual([]);
    expect(host.invoked).toEqual([]);
  });
  it("is ticked by cards answered or a block finished today, once", async () => {
    const spanish = await add({ name: "Spanish", ticksWith: { app: "flashcards" } }), write = await add({ name: "Write", ticksWith: { app: "focus" } });
    expect(spanish.ticksWith).toEqual({ app: "flashcards", text: "Ticks itself when you answer cards in Flashcards." });
    expect(await follow()).toEqual([]);
    answers("Verbs", 4); block("Chapter two", 25);
    expect(await follow()).toMatchObject([{ name: "Spanish", app: "flashcards", date: day(), was: 0, amount: 1, of: 1 }, { name: "Write", app: "focus", amount: 1 }]);
    expect([await now(spanish.id), await now(write.id)]).toMatchObject([{ state: "done" }, { state: "done" }]);
    expect(await follow()).toEqual([]);
  });
  it("goes by the name when it has one, whatever its capitals", async () => {
    const h = await add({ name: "Write", ticksWith: { app: "focus", name: " write " } });
    expect(h.ticksWith?.text).toBe("Ticks itself when you finish a focus block with “write” in its name.");
    block("Mail", 25); expect(await follow()).toEqual([]);
    block("Write the report", 25); expect(await follow()).toHaveLength(1);
  });
  it("is ticked by a workout written down, also for yesterday, and by its name or an exercise in it when it asks for one", async () => {
    at(23, 9); const gym = await add({ name: "Gym", ticksWith: { app: "workouts" } }), run2 = await add({ name: "Go for a run", ticksWith: { app: "workouts", name: "run" } });
    expect([gym.ticksWith?.text, run2.ticksWith?.text]).toEqual(["Ticks itself when you write down a workout.", "Ticks itself when you write down a workout with “run” in it."]);
    at(24, 9); trained = [{ date: day(1), name: "Push day", exercises: [{ name: "Bench press" }] }];
    expect(await follow()).toMatchObject([{ name: "Gym", app: "workouts", date: day(1), amount: 1 }]);
    trained.unshift({ date: day(), name: "", exercises: [{ name: "Run" }] });
    expect((await follow()).map((t) => [t.name, t.date])).toEqual([["Gym", day()], ["Go for a run", day()]]);
    expect(await follow()).toEqual([]);
  });
  it("counts the minutes or the answers for an amount, and never takes away what the person entered", async () => {
    const h = await add({ name: "Read", amount: 30, unit: "minutes", ticksWith: { app: "focus" } });
    block("Read", 20); expect(await follow()).toMatchObject([{ was: 0, amount: 20, of: 30, unit: "minutes" }]);
    await run("habits.tick.v1", { id: h.id, amount: 45 });
    block("Read", 15); expect(await follow()).toEqual([]);
    expect(await now(h.id)).toMatchObject({ amount: 45 });
  });
  it("ticks the others when the year of one cannot be read, and that one once it can be", async () => {
    const draw = await add({ name: "Draw", ticksWith: { app: "focus" } }), write = await add({ name: "Write", ticksWith: { app: "focus" } });
    host.kv.set(`ticks:${draw.id}:2026`, { v: 9, marks: [] });
    block("Chapter two", 25);
    expect(await follow()).toMatchObject([{ name: "Write" }]);
    expect(await now(write.id)).toMatchObject({ state: "done" });
    host.kv.set(`ticks:${draw.id}:2026`, { v: 1, days: {}, skipped: [] });
    expect(await follow()).toMatchObject([{ name: "Draw" }]);
  });
  it("stays as the person left it when they take the tick back, until they do more", async () => {
    const h = await add({ name: "Spanish", ticksWith: { app: "flashcards" } });
    answers("Verbs", 4); await follow();
    await run("habits.tick.v1", { id: h.id, done: false });
    expect(await follow()).toEqual([]);
    expect(await now(h.id)).toMatchObject({ state: "open" });
    answers("Verbs", 5); expect(await follow()).toHaveLength(1);
  });
  it("keeps a tick that was taken back off, also when its app did not answer while another one did", async () => {
    const spanish = await add({ name: "Spanish", ticksWith: { app: "flashcards" } });
    await add({ name: "Write", ticksWith: { app: "focus" } });
    answers("Verbs", 4); await follow();
    await run("habits.tick.v1", { id: spanish.id, done: false });
    down = true; block("Chapter two", 25); expect(await follow()).toMatchObject([{ name: "Write" }]);
    down = false; expect(await follow()).toEqual([]);
    expect(await now(spanish.id)).toMatchObject({ state: "open" });
  });
  it("puts right the days Habits was not opened, but none before it was set, and none that is paused", async () => {
    answers("Verbs", 9); at(26, 9);
    const h = await add({ name: "Spanish", from: "2026-12-01", ticksWith: { app: "flashcards" } }), p = await add({ name: "Paused", ticksWith: { app: "flashcards" } });
    answers("Verbs", 3); await run("habits.update.v1", { id: p.id, paused: true });
    at(28, 8);
    expect(await follow()).toMatchObject([{ id: h.id, date: "2026-12-26" }]);
    expect((await run("habits.list.v1", {})).habits[0]?.recent.map((d) => d.state)).toEqual(["notdone", "notdone", "notdone", "notdone", "done", "notdone", "open"]);
  });
  it("can be set, changed and ended on a habit there is, and keeps the day it was set when nothing changed", async () => {
    const h = await add({ name: "Spanish" });
    expect((await run("habits.update.v1", { id: h.id, ticksWith: { app: "flashcards", name: "verbs" } })).habit.ticksWith?.name).toBe("verbs");
    at(25, 9); await run("habits.update.v1", { id: h.id, name: "Spanish verbs", ticksWith: { app: "flashcards", name: "verbs" } });
    answers("Verbs", 2, 1); expect(await follow()).toMatchObject([{ name: "Spanish verbs", date: "2026-12-24" }]);
    expect((await run("habits.update.v1", { id: h.id, ticksWith: { app: "none" } })).habit.ticksWith).toBeUndefined();
    answers("Verbs", 2); expect(await follow()).toEqual([]);
    await expect(run("habits.update.v1", { id: h.id, ticksWith: { app: "mail" as never } })).rejects.toThrow("A habit can tick itself with flashcards, focus or workouts.");
  });
  it("is as it was when the other app is off, and counts later what it missed", async () => {
    await add({ name: "Spanish", ticksWith: { app: "flashcards" } });
    answers("Verbs", 4); down = true;
    expect(await follow()).toEqual([]);
    down = false; expect(await follow()).toHaveLength(1);
  });
  it("is looked at before the evening reminder, so nobody is told of a habit that is done", async () => {
    await add({ name: "Spanish", ticksWith: { app: "flashcards" } });
    answers("Verbs", 4); at(24, 21); answers("Verbs", 4);
    expect(await run("habits.remind.v1", {}, { actor: SELF, settings: { remind: true, remindAt: "20:00" } })).toEqual({ sent: false });
    expect(plan.told).toEqual([]);
  });
  it("two windows that look at once count it once", async () => {
    await add({ name: "Read", amount: 30, ticksWith: { app: "focus" } }); block("Read", 20);
    expect((await Promise.all([follow(), follow()])).flat()).toHaveLength(1);
  });
});

describe("what the other apps answer", () => {
  it("is what Flashcards really says after a review", async () => {
    const other = createTestHost({ now: new Date(2026, 11, 24, 9) });
    const { deck } = await other.run<{ deck: { id: string } }>(cards, "flashcards.cards.add.v1", { deck: "Spanish", cards: [{ front: "a", back: "b" }] });
    const { cards: ready } = await other.run<{ cards: { card: { id: string; plan: { reps: number } } }[] }>(cards, "flashcards.review.list.v1", {});
    const item = ready[0]?.card;
    await other.run(cards, "flashcards.review.answer.v1", { deck: deck.id, card: item?.id, answer: "good", reps: item?.plan.reps });
    expect(readDone("flashcards", await other.run(cards, ASKS.flashcards.action, {}))).toEqual([{ day: localDay(), name: "Spanish", n: 1 }]);
  });
  it("is what Workouts really says after one is written down", async () => {
    const other = createTestHost({ now: new Date(2026, 11, 24, 9) });
    await other.run(workouts, "workouts.log.v1", { text: "ran 5 km in 28 min yesterday" });
    expect(readDone("workouts", await other.run(workouts, ASKS.workouts.action, ASKS.workouts.input))).toEqual([{ day: localDay() - 1, name: "\nRun", n: 1 }]);
  });
  it("can be anything without harm, and a very short block still counts", () => {
    for (const odd of [undefined, null, "x", {}, { days: [null, { date: "x", decks: [{ answers: 3 }] }, { date: day(), decks: "x" }], digests: [null, { completedAt: "x" }], workouts: [null, { date: "x" }] }]) expect([readDone("flashcards", odd), readDone("focus", odd), readDone("workouts", odd)]).toEqual([[], [], []]);
    expect(readDone("focus", { digests: [{ title: "Quick", completedAt: new Date().toISOString(), focusedMin: 0 }] })).toMatchObject([{ n: 1 }]);
  });
});

describe("the line that says it", () => {
  const one = (x: Partial<Followed> = {}): Followed => ({ id: "h1", name: "Spanish", app: "flashcards", date: "2026-12-24", was: 0, amount: 1, of: 1, unit: "", ...x });
  const say = (...l: Followed[]) => followedText(l, "2026-12-24", () => "Tuesday 22 December");
  it("names the habit, where it came from, and the day when it was not today", () => {
    expect(say(one())).toBe("Spanish ticked, from Flashcards.");
    expect(say(one({ name: "Read", app: "focus", amount: 20, of: 30, unit: "minutes" }))).toBe("Read: 20 of 30 minutes, from Focus.");
    expect(say(one({ date: "2026-12-22" }))).toBe("Spanish ticked for Tuesday 22 December, from Flashcards.");
    expect(say(one(), one({ date: "2026-12-22" }))).toBe("Spanish ticked on 2 days, from Flashcards.");
    expect(say(one(), one({ id: "h2", app: "focus" }))).toBe("2 habits ticked, from Flashcards and Focus.");
    expect(say(one(), one({ id: "h2", app: "focus" }), one({ id: "h3", app: "workouts" }))).toBe("3 habits ticked, from Flashcards, Focus and Workouts.");
    expect(say()).toBe("");
  });
});
