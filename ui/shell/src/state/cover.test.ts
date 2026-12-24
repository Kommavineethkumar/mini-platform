// Somebody covers for a teammate who is away: who may be named, what is due meanwhile, and whose note counts.
import { describe, expect, it } from "vitest";
import { BACK_MAX, NOTE_MAX, backId, backValue, coverValue, dueBefore, dueWords, parseBack, parseCover } from "./cover";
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
