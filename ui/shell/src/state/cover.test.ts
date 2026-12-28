// Somebody covers for a teammate who is away: who may be named, what is due meanwhile, and whose note counts.
import { describe, expect, it } from "vitest";
import { BACK_MAX, NOTE_MAX, LEFT_MAX, backId, backValue, cameCounts, cameOfTasks, coverValue, dueBefore, dueWords, leftId, leftValue, parseBack, parseCover, parseLeft, parseYes, standsOf, yesId, yesValue } from "./cover";
import { dayStart, monday, parseStatus, statusEntryId, statusSays, statusValue, statusWords } from "./teamStatusLogic";

/** Thursday 24 December 2026, 14:00 here. */
const now = new Date(2026, 11, 24, 14).getTime();

describe("who covers", () => {
  it("is somebody else with a name, and the note keeps its lines", () => {
    expect(parseCover({ id: "u_ben", name: " Ben\n", note: "Call Ana.\r\n\r\n\r\nShe  waits." }, "u_asha")).toEqual({ id: "u_ben", name: "Ben", note: "Call Ana.\n\nShe waits." });
    expect(parseCover({ id: "u_ben", name: "Ben", note: " " }, "u_asha")).toEqual({ id: "u_ben", name: "Ben" });
    for (const v of [null, "u_ben", {}, { id: "u_ben" }, { id: "u ben", name: "Ben" }, { id: "u_asha", name: "Asha" }, { id: "u_ben", name: "\u200b" }]) expect(parseCover(v, "u_asha")).toBeUndefined();
    expect([...(parseCover({ id: "u_ben", name: "x".repeat(99), note: "y".repeat(9999) }, "u_asha")?.note ?? "")]).toHaveLength(NOTE_MAX);
  });
  it("travels in the status, and a status without one stays as it was", () => {
    const said = { text: "Away", at: 5, ...monday(now), cover: { id: "u_ben", name: "Ben", note: "Call Ana" } };
    const e = { id: statusEntryId("u_asha"), by: "u_asha", seq: 3, value: statusValue(said) };
    expect(parseStatus(e, now)).toEqual({ ...said, id: e.id, who: "u_asha", seq: 3 });
    expect(parseStatus({ ...e, value: { ...statusValue(said), cover: { id: "u_asha", name: "Me" } } }, now)).not.toHaveProperty("cover");
    expect(coverValue({ id: "u_ben", name: "Ben" })).toEqual({ id: "u_ben", name: "Ben" });
  });
  it("is said wherever the status is", () => {
    const s = { text: "Away", until: dayStart("2026-12-28") as number, day: "2026-12-28", cover: { name: "Ben" } };
    expect(statusWords(s, now)).toBe("Away, until Monday. Ben covers");
    expect(statusSays("Asha", s, now)).toBe("Asha says: Away, until Monday. Ben covers");
  });
});

describe("what cannot wait", () => {
  const task = (id: string, due: unknown, over: object = {}) => ({ id, title: id, due, done: false, scope: { workspace: { id: "ws", name: "Design" }, project: null }, ...over });
  it("is open, in this workspace or its projects, and due before the day they are back", () => {
    const got = dueBefore({ tasks: [
      task("back on the day", "2026-12-28"), task("sunday", "2026-12-27"), task("late", "2026-12-20", { scope: { workspace: { id: "ws" }, project: { id: "p", name: "Launch" } } }),
      task("done", "2026-12-20", { done: true }), task("no day", null), task("odd day", "soon"), task("elsewhere", "2026-12-20", { scope: { workspace: { id: "other" }, project: null } }), task("", "2026-12-20"), null, "x",
    ] }, "ws", "2026-12-28");
    expect(got).toEqual([{ id: "late", title: "late", due: "2026-12-20", project: { id: "p", name: "Launch" } }, { id: "sunday", title: "sunday", due: "2026-12-27", project: null }]);
    for (const raw of [null, {}, { tasks: "x" }]) expect(dueBefore(raw, "ws", "2026-12-28")).toEqual([]);
    expect([dueWords(1), dueWords(3)]).toEqual(["1 task of yours is due before you are back", "3 tasks of yours are due before you are back"]);
  });
});

describe("for when they are back", () => {
  const entry = (over: object = {}) => ({ id: backId("u_asha", "u_ben"), by: "u_ben", seq: 4, at: 9, value: backValue("Ana called.\n\nShe is fine", "Ben"), ...over });
  it("counts only when the one who covered wrote it", () => {
    expect(parseBack(entry())).toEqual({ id: "back-u_asha~u_ben", seq: 4, at: 9, to: "u_asha", by: { id: "u_ben", name: "Ben" }, words: "Ana called.\n\nShe is fine" });
    for (const e of [entry({ by: "u_cal" }), entry({ id: backId("u_ben", "u_ben") }), entry({ id: "over-u_asha~u_ben" }), entry({ value: backValue(" ", "Ben") }), entry({ value: { v: 2, words: "x" } }), entry({ value: null })]) expect(parseBack(e)).toBeNull();
    expect([...(parseBack(entry({ value: backValue("z".repeat(9999), "Ben") }))?.words ?? "")]).toHaveLength(BACK_MAX);
  });
});

describe("what was left, and what came of it", () => {
  const ben = { id: "u_ben", name: "Ben" }, left = (over: object = {}) => ({ id: leftId("u_asha"), by: "u_asha", seq: 4, at: 9, value: leftValue("2026-12-28", ben, ["t1", "t2", "t1"]), ...over });
  it("keeps ids alone, and counts only when the person who was away wrote it", () => {
    expect(parseLeft(left())).toEqual({ id: "gone-tasks~u_asha", seq: 4, at: 9, day: "2026-12-28", cover: ben, tasks: ["t1", "t2"] });
    for (const value of [null, "x", { v: 2 }, { v: 1, day: "soon", cover: ben }]) expect(parseLeft(left({ value }))).toBeNull();
    // Nobody to cover, or nobody who can: only that it was said.
    for (const value of [leftValue("2026-12-28", null, ["t1"]), { v: 1, day: "2026-12-28", cover: "Ben", tasks: ["t1"] }, { v: 1, day: "2026-12-28", cover: { id: "u_asha", name: "Me" }, tasks: ["t1"] }]) expect(parseLeft(left({ value }))).toMatchObject({ day: "2026-12-28", cover: null, tasks: [] });
    for (const e of [left({ by: "u_ben" }), left({ id: "gone-tasks~u_ben" }), left({ id: "back-u_asha~u_asha" })]) expect(parseLeft(e)).toBeNull();
    expect(parseLeft(left({ value: { v: 1, day: "2026-12-28", cover: ben, tasks: [5, "", "a b", "t9", ...Array.from({ length: 300 }, (_, n) => `n${n}`)] } }))?.tasks).toHaveLength(LEFT_MAX);
    expect(parseLeft(left({ value: { v: 1, day: "2026-12-28", cover: ben, tasks: "t1" } }))?.tasks).toEqual([]);
  });
  it("takes a yes only from whoever covers", () => {
    const yes = (over: object = {}) => ({ id: yesId("u_asha", "u_ben"), by: "u_ben", seq: 5, at: 9, value: yesValue("2026-12-28", ["t1"]), ...over });
    expect(parseYes(yes())).toEqual({ to: "u_asha", by: "u_ben", day: "2026-12-28", seq: 5, tasks: ["t1"] });
    for (const e of [yes({ by: "u_asha" }), yes({ id: yesId("u_ben", "u_ben") }), yes({ value: { v: 1 } }), yes({ value: 1 }), yes({ id: "yes-u_ben" })]) expect(parseYes(e)).toBeNull();
  });
  it("counts what is done, what is with somebody else and what is still theirs", () => {
    const at = (id: string, assignee: string | null, done = false, label = "") => standsOf({ task: { id, title: `Task ${id}`, assignee, assigneeLabel: label }, standing: { done } });
    const all = [at("1", "user:u_asha", true), at("2", "user:u_ben", true), at("3", "user:u_ben"), at("4", "user:u_asha")].flatMap((t) => t ?? []);
    expect(cameCounts(cameOfTasks(all, "u_asha", ben, "board"))).toBe("2 done, 1 with Ben now, 1 still yours");
    expect(cameCounts(cameOfTasks([...all, ...[at("5", "user:u_cy", false, "Cy"), at("6", null)].flatMap((t) => t ?? [])], "u_asha", ben, "board"))).toBe("2 done, 3 with others now, 1 still yours");
    expect([standsOf(null), standsOf({ task: { id: 4, title: "x" } }), standsOf({ task: { id: "x", title: " " } }), cameCounts([])]).toEqual([null, null, null, ""]);
  });
});
