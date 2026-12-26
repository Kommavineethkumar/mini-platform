// How long a command usually takes and what is said of it, and the rules of a planned command (runtime/usual.ts, runtime/plan.ts).
import { describe, expect, it } from "vitest";
import { between, exactly, keyOf, leftWords, paceWords, readBook, usualOf, usualWords, withRun, worthSaying, type Book, type Usual } from "../src/runtime/usual";
import {
  canPlan, dayOf, dayWords, eventInput, folderWords, instant, lengthWords, listed, plannedWords, readOnSchedule, readPlans, readTimes, refusal, roundedUp, takenOff, timeOf, withPlan, type Plan,
} from "../src/runtime/plan";

const S = 1000, MIN = 60 * S, empty: Book = { salt: "s", runs: [] };
const learned = (...secs: number[]): Usual | null => usualOf(secs.reduce((b, s) => withRun(b, "k", s * S), empty), "k");
const steady = (ms: number): Usual => ({ ms, low: ms, high: ms, runs: 5, varies: false });

describe("what is learned", () => {
  it("is the middle of the last eight runs, and nothing before the second", () => {
    expect(learned(60)).toBeNull();
    expect(learned(60, 70)).toMatchObject({ ms: 65 * S, runs: 2, varies: false });
    expect(learned(60, 90, 61)).toMatchObject({ ms: 61 * S });
    expect(learned(500, 1, 2, 60, 61, 62, 63, 64, 65, 66, 67)).toMatchObject({ runs: 8, low: 60 * S, high: 67 * S }); // under 5 s is not kept
  });
  it("says when the runs differ too much for one time", () => {
    expect(learned(60, 180)).toMatchObject({ varies: false });
    expect(learned(60, 181)).toMatchObject({ varies: true });
  });
  it("is kept under a salted code that holds neither the command nor the folder, the newest 300", () => {
    const key = keyOf("salt", "npm run release", "/w/shop");
    expect(key).toMatch(/^[0-9a-f]{24}$/);
    expect(new Set([key, keyOf("other", "npm run release", "/w/shop"), keyOf("salt", "npm run release", "/w"), keyOf("salt", "npm test", "/w/shop")]).size).toBe(4);
    let book = empty;
    for (let i = 0; i < 310; i++) book = withRun(book, `k${i}`, 10 * S);
    expect(book.runs).toHaveLength(300);
    expect(book.runs[0]?.key).toBe("k309");
  });
  it("reads back only what can be right, and starts again without its salt", () => {
    expect(readBook({ salt: "a", runs: [{ key: "k", secs: [10, "x", -1, Number.NaN, 20] }, { key: 3 }, null, { key: "e", secs: [] }] }, () => "new")).toEqual({ salt: "a", runs: [{ key: "k", secs: [10, 20] }] });
    for (const raw of [undefined, "x", { runs: [{ key: "k", secs: [10] }] }, { salt: "a" }]) expect(readBook(raw, () => "new")).toEqual({ salt: "new", runs: [] });
  });
});

describe("the words", () => {
  it("count down in steps that do not flicker, and never below nothing", () => {
    const u = steady(250 * S), at = (left: number) => leftWords(250 * S - left * S, u).words;
    expect([250, 200, 91, 89, 56, 44, 14, 10, 9, 0, -1, -900].map(at)).toEqual([
      "about 4 min left", "about 3 min left", "about 2 min left", "about 1 min left", "about 1 min left", "about 40 s left", "about 10 s left", "about 10 s left",
      "less than 10 s left", "less than 10 s left", "longer than usual", "longer than usual",
    ]);
    expect(leftWords(125 * S, u).part).toBe(0.5);
    expect(leftWords(900 * S, u).part).toBe(1);
    expect(leftWords(0, steady(130 * MIN)).words).toBe("about 2 h 10 min left");
    expect(leftWords(0, steady(118 * MIN)).words).toBe("about 2 h left");
  });
  it("give a range and no line when the runs differ a lot, until the longest of them has gone by", () => {
    const u = learned(120, 300, 540);
    if (!u) throw new Error("no usual time");
    expect(leftWords(0, u)).toEqual({ words: "usually 2 to 9 min", part: null });
    expect(leftWords(539 * S, u).words).toBe("usually 2 to 9 min");
    expect(leftWords(541 * S, u).words).toBe("longer than usual");
    expect(usualWords(u)).toBe("Usually takes 2 to 9 min, from its last 3 runs");
    expect([between(20 * S, 50 * S), between(40 * S, 3 * MIN), between(50 * MIN, 190 * MIN)]).toEqual(["20 to 50 s", "40 s to 3 min", "50 min to 3 h 10 min"]);
  });
  it("say nothing of a command that is over in under 20 seconds", () => {
    expect(worthSaying(null)).toBe(false);
    expect(worthSaying(steady(19 * S))).toBe(false);
    expect(worthSaying(steady(20 * S))).toBe(true);
  });
  it("name the usual time exactly, and a run that was clearly faster or slower", () => {
    expect(usualWords(steady(250 * S))).toBe("Usually takes 4 min 10 s, from its last 5 runs");
    expect([40 * S, 4 * MIN, 65 * MIN, 60 * MIN].map(exactly)).toEqual(["40 s", "4 min", "1 h 5 min", "1 h"]);
    expect(paceWords(180 * S, steady(250 * S))).toBe("Faster than usual, which is 4 min 10 s");
    expect(paceWords(320 * S, steady(250 * S))).toBe("Slower than usual, which is 4 min 10 s");
    expect(paceWords(200 * S, steady(250 * S))).toBe(""); // under a quarter
    expect(paceWords(29 * S, steady(20 * S))).toBe(""); // under ten seconds
  });
});

describe("a planned command", () => {
  const now = new Date(2026, 11, 3, 14, 5).getTime(), at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
  const plan = (id: string, start = at(3, 16, 30)): Plan => ({ id, command: "npm run release", cwd: "/home/kim/shop", start, minutes: 5 });

  it("sends Schedule the command and the folder's name, never its path, for Terminal's own plan", () => {
    expect(eventInput(plan("p1"))).toEqual({
      title: "Run npm run release", date: "2026-12-03", time: "16:30", minutes: 5, notes: "In the folder shop.",
      about: { app: "dev.mini.terminal", task: "p1", title: "Run npm run release" },
    });
    const long = eventInput({ ...plan("p1"), command: `echo ${"a".repeat(300)}`, cwd: "" });
    expect(String(long.title)).toHaveLength(120);
    expect(long).not.toHaveProperty("notes");
  });
  it("refuses secrets, several lines and text that reads differently from what it is", () => {
    for (const c of ["deploy --token abc123", "curl -u me:hunter2 https://x.dev", "AWS_SECRET_ACCESS_KEY=abc ./go", "mysql -phunter2 db"]) expect(refusal(c)).toMatch(/password or a key/);
    expect(refusal("a\nb")).toMatch(/one line/);
    expect(refusal("echo \u202egnp.exe")).toMatch(/one line/);
    expect(refusal("a".repeat(1001))).toMatch(/too long/);
    for (const c of ["", "  ", "npm run release", "git push --tags"]) expect(refusal(c)).toBeNull();
  });
  it("is read back checked, one for each id, the newest 50", () => {
    expect(readPlans([plan("a"), { ...plan("b"), command: "x --token abc" }, { id: "c" }, null, { ...plan("d"), cwd: "a\u0007", version: "1" }])).toEqual([plan("a"), { ...plan("d"), cwd: "" }]);
    let all: Plan[] = [];
    for (let i = 0; i < 60; i++) all = withPlan(all, plan(`p${i}`));
    expect(all).toHaveLength(50);
    expect(withPlan(all, { ...plan("p59"), minutes: 30 })[0]?.minutes).toBe(30);
    expect(withPlan(all, plan("p59"))).toHaveLength(50);
  });
  it("reads Schedule's answers and nothing that is not one", () => {
    const act = ["schedule.time.open.v1", "schedule.event.create.v1", "schedule.event.undo.v1", "schedule.about.list.v1"].map((id) => ({ id }));
    expect(canPlan({ actions: act })).toBe(true);
    for (const x of [{ actions: act.slice(1) }, {}, null, "no"]) expect(canPlan(x)).toBe(false);
    expect(readTimes({ times: [{ start: "2026-12-03T14:30" }, { start: "2026-12-03T09:00" }, { start: "soon" }, 4], incomplete: true }, now)).toEqual({ times: [at(3, 14, 30)], incomplete: true });
    for (const x of [null, {}, { times: [], problem: "No" }]) expect(readTimes(x, now)).toBeNull();
    expect(instant("2026-02-30T10:00")).toBeNull();
    expect([dayOf(at(3, 9, 5)), timeOf(at(3, 9, 5))]).toEqual(["2026-12-03", "09:05"]);
  });
  it("is listed at the time Schedule has now, until the day after, and says when its event is gone", () => {
    const plans = [plan("moved"), plan("gone", at(4, 9)), plan("yesterday", at(2, 9)), plan("old", at(1, 9))];
    const on = readOnSchedule({ events: [{ task: "moved", start: "2026-12-05T10:00" }, { task: "moved", start: "2026-12-06T10:00" }] });
    const rows = listed(plans, on, now);
    expect(rows.map((p) => p.id)).toEqual(["yesterday", "gone", "moved"]);
    expect(rows[2]?.start).toBe(at(5, 10));
    expect(rows.map((p) => takenOff(p, on, now))).toEqual([false, true, false]);
    expect(takenOff(plan("gone"), null, now)).toBe(false); // Schedule did not answer: not known
    expect(takenOff(plan("gone"), readOnSchedule({ events: [], incomplete: true }), now)).toBe(false);
  });
  it("is said in plain words", () => {
    expect(plannedWords(at(3, 16, 30), now)).toBe("Planned for today, 4:30 PM");
    expect(plannedWords(at(4, 9), now)).toBe("Planned for tomorrow, 9:00 AM");
    expect(dayWords(at(7, 9), now)).toBe("Mon, Dec 7");
    expect([5, 60, 95].map(lengthWords)).toEqual(["5 min", "1 h", "1 h 35 min"]);
    expect([S, 250 * S, 5 * MIN, 22 * MIN, 9000 * MIN].map(roundedUp)).toEqual([5, 5, 5, 25, 600]);
    expect([folderWords("/home/kim/shop/"), folderWords("C:\\work\\shop"), folderWords("")]).toEqual(["shop", "shop", "Default folder"]);
  });
});
