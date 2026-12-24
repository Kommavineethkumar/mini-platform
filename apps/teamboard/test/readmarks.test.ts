// How far a person has read, as kept on this device: what is new, whose words count, and how the record stays small.
import { describe, expect, it } from "vitest";
import { MARKS_CAP, byOthers, firstMarks, firstNew, fitMarks, forgetMarks, markRead, marksKey, newAmong, parseMarks, readOf } from "../src/readMarks";

const t = (id: string, commentCount: number, updatedAt = 1) => ({ id, commentCount, updatedAt });
const c = (id: string, by: string, from: string | null = null) => ({ id, author: { id: by, name: by }, from: from as never });

describe("how far somebody read", () => {
  it("calls nothing new the first time a board is seen, and what is written afterwards new", () => {
    const m = firstMarks([t("a", 3), t("b", 0)]);
    expect(m.read).toEqual({ a: 3 });
    expect([readOf(m, "a"), readOf(m, "b"), readOf(m, "made-later")]).toEqual([3, 0, 0]);
    expect(readOf(null, "a")).toBeUndefined();
  });
  it("leaves out what the person wrote, wherever it stands, and keeps their bot's words and a hidden author's", () => {
    const rows = [c("1", "ana"), c("2", "me"), c("3", "me", "bot:me/helper"), c("4", "ben"), { ...c("5", "x"), author: { id: null as unknown as string, name: "A bot" } }];
    expect(byOthers(rows, "acct/me")).toEqual([0, 2, 3, 4]);
    expect(newAmong(byOthers(rows, "me"), 1)).toBe(3);
    expect(firstNew(rows, "me", 1)).toBe("3");
    expect(firstNew(rows.slice(0, 2), "me", 1)).toBeNull();
  });
  it("never goes back, so the window that read further wins", () => {
    const m = markRead(firstMarks([t("a", 3)]), "a", 5);
    expect(readOf(m, "a")).toBe(5);
    expect(markRead(m, "a", 4)).toBe(m);
    expect(markRead(m, "a", Number.NaN)).toBe(m);
  });
  it("forgets tasks that are gone, and only them", () => {
    const m = firstMarks([t("a", 1), t("b", 2)]);
    expect(forgetMarks(m, ["a", "never"]).read).toEqual({ b: 2 });
    expect(forgetMarks(m, ["never"])).toBe(m);
  });
  it("is cut to the tasks that changed last, and then says nothing about the others", () => {
    const tasks = Array.from({ length: MARKS_CAP + 5 }, (_, i) => t(`t${i}`, 1, i));
    const m = firstMarks(tasks);
    expect(Object.keys(m.read)).toHaveLength(MARKS_CAP);
    expect(readOf(m, "t0")).toBeUndefined();
    expect(readOf(m, `t${MARKS_CAP + 4}`)).toBe(1);
    expect(readOf(markRead(m, "t0", 2), "t0")).toBe(2);
    expect(fitMarks(m, tasks)).toBe(m);
  });
  it("takes only what it wrote, and names are not mixed up with what every object has", () => {
    const m = firstMarks([t("a", 1)]);
    expect(parseMarks(JSON.parse(JSON.stringify(m)))).toEqual(m);
    expect(readOf(m, "constructor")).toBe(0);
    for (const bad of [undefined, null, 4, {}, { ...m, v: 2 }, { ...m, read: [1] }, { ...m, read: { a: -1 } }, { ...m, read: { a: "2" } }]) expect(parseMarks(bad)).toBeNull();
  });
  it("keeps people, organisations and boards apart", () => {
    expect(new Set([marksKey("acct/o1", "u1", "b1"), marksKey("o2", "u1", "b1"), marksKey("o1", "u2", "b1"), marksKey("o1", "u1", "b2")]).size).toBe(4);
    expect(marksKey("acct/o1", "u1", "b1")).toBe(marksKey("o1", "u1", "b1"));
  });
});
