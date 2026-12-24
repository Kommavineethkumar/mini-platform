import { describe, expect, it } from "vitest";
import { DAYS_MAX, TEXT_MAX, byWords, dayValue, endOfDay, foldKey, newNotice, noRoomFor, noticeId, noticesNow, noticesProblem, overOf, seenId, untilChoices, untilOf, untilWords } from "../src/core/notices";
import type { RoomEntry } from "../src/core/teamLinks";

let seq = 0;
const NOW = new Date(2026, 0, 14, 10, 30).getTime(), HOUR = 3_600_000;
const entry = (id: string, value: unknown, by: string, at = NOW - HOUR, o: Partial<RoomEntry> = {}): RoomEntry => ({ id, value, by, at, seq: ++seq, ...o });
const up = (key: string, o: object = {}, by = "asha", at = NOW - HOUR) => entry(noticeId(key, by), { text: `Notice ${key}`, name: "Asha", until: endOfDay(NOW), rev: 1, ...o }, by, at);
const got = (key: string, by: string, o: object = {}, at = NOW - HOUR) => entry(seenId(key, by), { to: "asha", rev: 1, name: by, ...o }, by, at);
const one = (rows: RoomEntry[], now = NOW) => { const [n] = noticesNow(rows, now); if (!n) throw new Error("none"); return n; };

describe("a notice", () => {
  it("is plain words, the latest first, and says who from `by`, never from the value", () => {
    const list = noticesNow([up("a", { by: "vic", text: " Office\n closed\u202e on Friday " }), up("b", {}, "usr.ben", NOW - 5)], NOW);
    expect(list.map((n) => [n.key, n.by, n.text])).toEqual([["b", "usr.ben", "Notice b"], ["a", "asha", "Office closed on Friday"]]);
    expect(newNotice({ text: "x".repeat(900), until: 1, rev: 1 }, "Asha").text).toHaveLength(TEXT_MAX);
  });
  it("written over or put up under someone else's name is nobody's", () => {
    expect(noticesNow([entry(noticeId("a", "asha"), up("a").value, "mallory"), up("b")], NOW).map((n) => n.key)).toEqual(["b"]);
    expect(one([up("a"), entry(seenId("a", "ben"), got("a", "ben").value, "mallory")]).seen).toEqual([]);
  });
  it("cannot hold bad data, a bad address or a day too far", () => {
    for (const o of [{ text: " " }, { text: 4 }, { until: "x" }, { until: Number.NaN }, { rev: 0 }, { rev: 1.5 }, { rev: undefined }, { url: "javascript:alert(1)" }, { url: "https://a:b@example.com" }, { url: 7 }]) {
      expect(noticesProblem("notice.a.asha", up("a", o).value), JSON.stringify(o)).not.toBeNull();
      expect(noticesNow([up("a", o)], NOW)).toEqual([]);
    }
    for (const id of ["notice.a", "notice..asha", "other.a.asha", "link.a", "notice.a b.asha"]) expect(noticesProblem(id, up("a").value)).toBe("not a notice");
    expect(noticesProblem("seen.a.ben", { rev: 1 })).toBe("for nobody");
    expect(noticesNow([up("a", { until: NOW + 90 * 24 * HOUR })], NOW)).toEqual([]);
    expect(noticesNow([up("a", { until: endOfDay(NOW, DAYS_MAX) }, "asha", NOW)], NOW)).toHaveLength(1);
    expect(one([up("a", { url: "https://example.com/x" })]).url).toBe("https://example.com/x");
  });
  it("is gone at the moment its day ends", () => {
    expect(noticesNow([up("a")], endOfDay(NOW) - 1)).toHaveLength(1);
    expect(noticesNow([up("a")], endOfDay(NOW))).toEqual([]);
  });
  it("Got it counts for its writer and its wording only", () => {
    const rows = [up("a", { rev: 2 }), got("a", "ben", { rev: 1 }), got("a", "cy", { rev: 2 }, NOW - 5), got("a", "dee", { rev: 2 }, NOW - 9), got("a", "eve", { rev: 2, to: "ben" }), got("a", "asha", { rev: 2 })];
    expect(one(rows).seen.map((s) => s.by)).toEqual(["dee", "cy"]);
    expect(foldKey(one(rows))).not.toBe(foldKey(one([up("a")])));
  });
  it("two from one person and three in a workspace are enough", () => {
    const list = noticesNow([up("a"), up("b")], NOW);
    expect(noRoomFor(list, "asha")).toBe("You have 2 notices up. Take one down to put up another.");
    expect(noRoomFor(list, "ben")).toBeNull();
    expect(noRoomFor(noticesNow([up("a"), up("b"), up("c", {}, "ben")], NOW), "cy")).toContain("3 notices are up already.");
  });
});

it("clears only this person's own entries that nothing needs", () => {
  const old = NOW - 30 * HOUR;
  const rows = [
    up("over", { until: NOW - 1 }, "asha", old), up("bens", { until: NOW - 1 }, "ben", old), up("on"),
    got("gone", "asha", { to: "ben" }, old), got("gone2", "asha", { to: "ben" }), got("on", "ben", {}, old), got("bens", "asha", { to: "ben" }, old),
  ];
  expect(overOf(rows, "asha", NOW).map((e) => e.id)).toEqual(["notice.over.asha", "seen.gone.asha", "seen.bens.asha"]);
  expect(overOf(rows, "ben", NOW).map((e) => e.id)).toEqual(["notice.bens.ben"]);
});

describe("until when", () => {
  it("each choice ends at a midnight of the writer's calendar", () => {
    expect(untilOf("today", "", NOW)).toBe(new Date(2026, 0, 15).getTime());
    expect(untilOf("tomorrow", "", NOW)).toBe(new Date(2026, 0, 16).getTime());
    expect(untilOf("week", "", NOW)).toBe(new Date(2026, 0, 22).getTime());
    expect(untilOf("day", "2026-02-01", NOW)).toBe(new Date(2026, 1, 2).getTime());
    expect(untilOf("day", dayValue(NOW), NOW)).toBe(endOfDay(NOW));
    expect(untilOf("day", "2026-02-13", NOW)).toBe(endOfDay(NOW, DAYS_MAX));
    for (const no of ["", "2026-01-13", "2026-02-14", "2026-02-30", "soon"]) expect(untilOf("day", no, NOW), no).toBeNull();
    expect(untilChoices(NOW).map((c) => c.value)).toEqual(["today", "tomorrow", "week", "day"]);
    expect(untilChoices(NOW)[1]?.label).toMatch(/^Tomorrow, .*15/);
  });
  it("is said in the reader's day, with the time when the writer's midnight is not theirs", () => {
    expect(untilWords(endOfDay(NOW), NOW)).toBe("Shown until the end of today.");
    expect(untilWords(endOfDay(NOW, 1), NOW)).toBe("Shown until the end of tomorrow.");
    expect(untilWords(endOfDay(NOW, 2), NOW)).toBe("Shown until the end of Friday.");
    expect(untilWords(endOfDay(NOW, 7), NOW)).toMatch(/end of (21 January|January 21)\.$/);
    expect(untilWords(new Date(2026, 0, 16, 13, 30).getTime(), NOW)).toMatch(/^Shown until Friday at 1:30.PM\.$/);
  });
  it("says who and when, and that it was changed", () => {
    expect(byWords(one([up("a")]), "ben", NOW)).toMatchObject({ who: "Asha", did: expect.stringMatching(/^put this up today at 9:30/) });
    expect(byWords(one([up("a", { rev: 2, name: "" })]), "ben", NOW)).toMatchObject({ who: "A teammate", did: expect.stringMatching(/^changed this today/) });
    expect(byWords(one([up("a")]), "asha", NOW).who).toBe("You");
  });
});
