import { describe, expect, it } from "vitest";
import {
  ANSWER_MAX, ASK_MAX, MINE_MAX, OPEN_MAX, ROOM_MAX, answerId, answersProblem, askId, boxesOf, closeChoices, closedWords, closesAt, newAnswer, newAsk, noRoomFor, outcomeWords, overOf, picksOf, questionsNow, questionsProblem, sameWords,
  type Question,
} from "../src/core/questions";
import { endOfDay } from "../src/core/notices";
import type { RoomEntry } from "../src/core/teamLinks";

const NOW = new Date(2026, 0, 14, 10, 30).getTime(), HOUR = 3_600_000, DAY = 24 * HOUR;
let seq = 1;
const ask = (key: string, o: object = {}, by = "asha", at = NOW - HOUR): RoomEntry =>
  ({ id: askId(key, by), value: { ask: "Lunch?", answers: ["Thai", "Pizza", "Soup"], many: false, name: "Asha", until: endOfDay(NOW, 1), rev: 1, ...o }, by, at, seq: seq++ });
const answer = (key: string, by: string, picks: number[], o: object = {}, at = NOW - HOUR / 2): RoomEntry => ({ id: answerId(key, by), value: { to: "asha", rev: 1, picks, name: by, ...o }, by, at, seq: seq++ });
const one = (rows: RoomEntry[], now = NOW): Question => { const q = questionsNow(rows, now)[0]; if (!q) throw new Error("no question"); return q; };
const counts = (q: Question) => q.answers.map((a) => a.who.map((w) => w.by).join());

describe("what counts", () => {
  it("one answer for each person, by who the Portal says wrote it", () => {
    const q = one([ask("a"), answer("a", "ben", [0]), answer("a", "cy", [0]), answer("a", "dee", [2]), { ...answer("a", "eve", [1]), by: "mallory" }, { ...ask("b"), by: "mallory" }]);
    expect(counts(q)).toEqual(["ben,cy", "", "dee"]);
    expect(q.people).toBe(3);
    expect(picksOf(q, "dee")).toEqual([2]);
    expect(picksOf(q, undefined)).toEqual([]);
    expect(questionsNow([{ ...ask("b"), by: "mallory" }], NOW)).toEqual([]);
  });
  it("several answers only where several may be chosen, and people are counted once", () => {
    const rows = [answer("a", "ben", [0, 2]), answer("a", "cy", [0])];
    const q = one([ask("a", { many: true }), ...rows]);
    expect([q.people, counts(q)]).toEqual([2, ["ben,cy", "", "ben"]]);
    const single = one([ask("a"), ...rows]);
    expect([single.people, single.lost]).toEqual([1, [{ by: "ben", why: "changed" }]]);
  });
  it("an answer after the end, one still on its way at the end, and one for other words do not count, and its person can be told", () => {
    const until = NOW - HOUR, rows = [ask("a", { until }, "asha", NOW - 5 * HOUR), answer("a", "ben", [0], {}, until), answer("a", "cy", [1], {}, until + 1), { ...answer("a", "dee", [1], {}, until - 1), pending: true }];
    const q = one(rows);
    expect([q.closed, q.early, counts(q)]).toEqual([true, false, ["ben", "", ""]]);
    expect(q.lost).toEqual([{ by: "cy", why: "late" }, { by: "dee", why: "late" }]);
    expect(one([ask("a", { rev: 2 }), answer("a", "ben", [0])]).lost).toEqual([{ by: "ben", why: "changed" }]);
    expect(one([ask("a", { answers: ["A", "B"] }), answer("a", "ben", [4])]).people).toBe(0);
  });
  it("closed early, it ended when the Portal took that, whatever the asker's clock said", () => {
    const q = one([ask("a", { closed: true }, "asha", NOW - HOUR), answer("a", "ben", [0], {}, NOW - 2 * HOUR), answer("a", "cy", [1], {}, NOW - 1)]);
    expect([q.closed, q.early, q.ended, q.people]).toEqual([true, true, NOW - HOUR, 1]);
  });
  it("open ones first, the first to close on top, then the last outcomes; an outcome stays for three days after its day", () => {
    const over = (k: string, days: number) => ask(k, { until: endOfDay(NOW, -days) }, "asha", NOW - 8 * DAY);
    const rows = [over("x", 1), over("y", 2), over("z", 4), ask("late", { until: endOfDay(NOW, 5) }), ask("soon", { until: NOW + HOUR })];
    expect(questionsNow(rows, NOW).map((q) => q.key)).toEqual(["soon", "late", "x", "y"]);
    const friday = [ask("f", { until: new Date(2026, 0, 17).getTime() })]; // the end of Friday
    expect(questionsNow(friday, new Date(2026, 0, 19, 23, 59).getTime())).toHaveLength(1); // Monday
    expect(questionsNow(friday, new Date(2026, 0, 20).getTime())).toHaveLength(0);
  });
  it("one that would stay for ever is left out, and only a few show", () => {
    expect(questionsNow([ask("a", { until: NOW + 60 * DAY })], NOW)).toEqual([]);
    expect(questionsNow(Array.from({ length: 12 }, (_, i) => ask(`k${i}`)), NOW)).toHaveLength(6);
  });
  it("refuses values that are no question or no answer", () => {
    const good = ask("a").value as Record<string, unknown>, id = askId("a", "asha");
    expect(questionsProblem(id, good)).toBeNull();
    for (const bad of [{ ask: " " }, { answers: ["One"] }, { answers: Array(7).fill("x") }, { answers: ["One", ""] }, { answers: "ab" }, { until: "soon" }, { rev: 0 }, { many: 1 }]) expect(questionsProblem(id, { ...good, ...bad })).not.toBeNull();
    expect(questionsProblem("other.a.asha", good)).not.toBeNull();
    const a = answerId("a", "ben");
    expect(questionsProblem(a, { to: "asha", rev: 1, picks: [0, 5], name: "" })).toBeNull();
    for (const picks of [[], [0, 0], [6], [-1], [0.5], "0", undefined]) expect(questionsProblem(a, { to: "asha", rev: 1, picks, name: "" })).not.toBeNull();
    expect(questionsProblem(a, { rev: 1, picks: [0] })).not.toBeNull();
  });
  it("words are cleaned and cut", () => {
    const v = newAsk({ ask: `  Where\nfor \u202elunch ${"x".repeat(300)}`, answers: ["a".repeat(99), " b "], many: false, until: 1, rev: 1 }, "Ben");
    expect([v.ask.startsWith("Where for lunch"), [...v.ask].length, v.answers[0]?.length, v.answers[1]]).toEqual([true, ASK_MAX, ANSWER_MAX, "b"]);
    expect(newAnswer({ by: "asha", rev: 3 }, [2, 0], "Ben")).toEqual({ to: "asha", rev: 3, picks: [0, 2], name: "Ben" });
  });
});

describe("how it ended", () => {
  const q = (...picks: number[][]) => one([ask("a", { many: true }), ...picks.map((p, i) => answer("a", `p${i}`, p))]);
  it("says it in words", () => {
    expect(outcomeWords(q([0], [0], [0], [0], [1], [2]))).toBe("Thai, 4 of 6");
    expect(outcomeWords(q([0], [1]))).toBe("A tie between Thai and Pizza, 1 of 2 each");
    expect(outcomeWords(q([0, 1, 2]))).toBe("A tie between Thai, Pizza and Soup, 1 of 1 each");
    expect(outcomeWords(q())).toBe("Nobody answered");
  });
  it("one that ran to the end of a day closed on that day", () => {
    expect(closedWords(one([ask("a", { until: endOfDay(NOW, -1) }, "asha", NOW - 2 * DAY)]), NOW)).toBe("yesterday");
    expect(closedWords(one([ask("a", { until: NOW - HOUR }, "asha", NOW - 2 * DAY)]), NOW)).toMatch(/^today at 9:30/);
  });
});

describe("room", () => {
  it("a few open at once, fewer from one person, and none while the old ones fill the room", () => {
    const mine = Array.from({ length: MINE_MAX }, (_, i) => ask(`m${i}`, {}, "me")), others = Array.from({ length: OPEN_MAX }, (_, i) => ask(`o${i}`));
    expect(noRoomFor(questionsNow(mine, NOW), "me")).toContain("You have 2 questions open.");
    expect(noRoomFor(questionsNow(mine, NOW), "ben")).toBeNull();
    expect(noRoomFor(questionsNow(others, NOW), "me")).toContain("3 questions are open already");
    expect(noRoomFor(questionsNow([ask("a", { closed: true }, "me"), ask("b", { closed: true }, "me")], NOW), "me")).toBeNull();
    expect(noRoomFor([], "me", ROOM_MAX)).toContain("once the older questions are cleared");
  });
  it("clears one's own first and others' a day later, never an open question or its answers", () => {
    const ended = (days: number) => ({ until: NOW - days * DAY }), gone = (rows: RoomEntry[], me: string) => overOf(rows, me, NOW).map((e) => e.id);
    const rows = [
      ask("open", { until: NOW + 20 * DAY }, "asha", NOW - 10 * DAY), answer("open", "ben", [0], {}, NOW - 10 * DAY),
      ask("new", ended(4)), answer("new", "ben", [0], {}, NOW - 5 * DAY),
      ask("mid", ended(5)), answer("mid", "ben", [0], {}, NOW - 6 * DAY),
      ask("old", ended(6)), answer("old", "ben", [0], {}, NOW - 7 * DAY),
      answer("lost", "ben", [0], {}, NOW - 1.5 * DAY), answer("lost", "cy", [0], {}, NOW - 1.5 * DAY), answer("lost", "dee", [0], {}, NOW - 3 * DAY),
    ];
    expect(gone(rows, "ben")).toEqual(["answer.mid.ben", "ask.old.asha", "answer.old.ben", "answer.lost.ben", "answer.lost.dee"]);
    expect(gone(rows, "asha")).toEqual(["ask.mid.asha", "ask.old.asha", "answer.old.ben", "answer.lost.dee"]);
    expect(gone([{ ...answer("open", "x", [0], {}, NOW - 3 * DAY), by: "mallory" }], "ben")).toEqual(["answer.open.x"]);
  });
});

describe("until when", () => {
  it("an hour, the end of a day, or a day and a time", () => {
    expect(closesAt("hour", "", "", NOW)).toBe(NOW + HOUR);
    expect(closesAt("tomorrow", "", "", NOW)).toBe(new Date(2026, 0, 16).getTime());
    expect(closesAt("day", "2026-01-16", "", NOW)).toBe(new Date(2026, 0, 17).getTime());
    expect(closesAt("day", "2026-01-14", "11:45", NOW)).toBe(new Date(2026, 0, 14, 11, 45).getTime());
    for (const [day, time] of [["2026-01-14", "10:30"], ["2026-01-13", ""], ["2026-03-01", ""], ["", "11:00"], ["2026-01-16", "noon"]] as const) expect(closesAt("day", day, time, NOW)).toBeNull();
    expect(closeChoices(NOW).map((c) => c.value)).toEqual(["hour", "today", "tomorrow", "week", "day"]);
  });
  it("comes back out of the boxes as it went in", () => {
    for (const at of [endOfDay(NOW, 1), new Date(2026, 0, 16, 9, 5).getTime()]) { const b = boxesOf(at); expect(closesAt("day", b.day, b.time, NOW)).toBe(at); }
  });
  it("says what is wrong with the answers, and with which one", () => {
    expect(answersProblem(["Thai", "", " "])).toEqual({ at: 1, why: "Give at least two answers to choose from." });
    expect(answersProblem(["Thai", "Pizza", " thai "])).toEqual({ at: 2, why: "This answer is there already." });
    expect(answersProblem(["Thai", "x".repeat(61)])?.at).toBe(1);
    expect(answersProblem(["Thai", "", "Pizza"])).toBeNull();
    expect(sameWords(one([ask("a")]), { ask: " Lunch? ", answers: ["Thai", "Pizza", "Soup"], many: false })).toBe(true);
    expect(sameWords(one([ask("a")]), { ask: "Lunch?", answers: ["Thai", "Pizza"], many: false })).toBe(false);
  });
});
