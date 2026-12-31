// Recall (Labs): the spaced schedule of a PDF's excerpts (src/study/recall.ts).
import { describe, expect, it } from "vitest";
import { addExcerpt, type NewExcerpt, type Study } from "../src/study/model";
import {
  AGAIN_MS, EASE, backWords, dueCount, dueNow, nextDue, nextWords, prune, rate, readRecall, recallKey, strength, waitWords, writeRecall, type Recall,
} from "../src/study/recall";
import { recallCue, recallMarks, recallOn } from "../src/study/useRecall";
import type { ScrollerStudy } from "../src/view/PageScroller";

const must = <T>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("expected a value"); return v; };
const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const n = (page: number, y: number): NewExcerpt => ({ page, quote: `p${page} y${y}`, rects: [{ x: 0.1, y, w: 0.5, h: 0.02 }], rot: 0, chapter: "" });
const ids = ["xaaaaaaaaaa", "xbbbbbbbbbb", "xcccccccccc"] as const;
const study: Study = [n(5, 0.5), n(2, 0.1), n(5, 0.2)].reduce<Study>((s, e, i) => addExcerpt(s, e, must(ids[i]), i), { excerpts: [] });

describe("recall", () => {
  it("keys by workspace and path", () => {
    expect(recallKey("w", "/a b.pdf")).toBe("mini.reader.recall.v1:w:%2Fa%20b.pdf");
  });

  it("learns a new excerpt: Again in minutes, Good tomorrow, then further each time", () => {
    expect(rate(undefined, 1, NOW).due).toBe(NOW + AGAIN_MS);
    const one = rate(undefined, 3, NOW);
    expect(one).toMatchObject({ ivl: 1, reps: 1, ease: EASE.start });
    const two = rate(one, 3, NOW + DAY);
    expect(two.ivl).toBe(3);
    const three = rate(two, 3, NOW + 4 * DAY);
    expect(three.ivl).toBeCloseTo(7.5);
    expect(rate(three, 4, NOW).ivl).toBeGreaterThan(rate(three, 3, NOW).ivl);
    expect(rate(three, 2, NOW).ivl).toBeLessThan(rate(three, 3, NOW).ivl);
  });

  it("counts a lapse when a learnt excerpt is forgotten, and eases down but never below the floor", () => {
    let m = rate(rate(undefined, 3, NOW), 3, NOW);
    m = rate(m, 1, NOW);
    expect(m).toMatchObject({ reps: 0, lapses: 1, ivl: 0 });
    for (let i = 0; i < 20; i++) m = rate(m, 1, NOW);
    expect(m.ease).toBe(EASE.min);
  });

  it("puts due excerpts first, most overdue first, then new ones in reading order", () => {
    const r: Recall = { [ids[0]]: { ...rate(undefined, 3, NOW - 5 * DAY) }, [ids[2]]: { ...rate(undefined, 3, NOW - 2 * DAY) } };
    const fresh = { [ids[1]]: rate(undefined, 3, NOW) };
    expect(dueNow(study, r, NOW).map((e) => e.id)).toEqual([ids[0], ids[2], ids[1]]);
    expect(dueNow(study, {}, NOW).map((e) => e.page)).toEqual([2, 5, 5]);
    expect(dueNow(study, {}, NOW).map((e) => e.id)).toEqual([ids[1], ids[2], ids[0]]);
    expect(dueCount(study, { ...r, ...fresh }, NOW)).toBe(2);
    expect(dueNow(study, {}, NOW, 1)).toHaveLength(1);
  });

  it("says how each passage is held, and when the next comes back", () => {
    // Read at nine in the morning, so it is back at midnight, fifteen hours on.
    const NOW = new Date(2027, 0, 15, 9).getTime(), HOUR = DAY / 24, m = rate(undefined, 3, NOW);
    expect(strength(undefined, NOW)).toBe("new");
    expect(strength(m, NOW + 2 * HOUR)).toBe("held");
    expect(strength(m, NOW + 8 * HOUR)).toBe("fading");
    expect(strength(m, NOW + 15 * HOUR)).toBe("due");
    expect(nextDue(study, { [ids[0]]: m }, NOW)).toBe(NOW + 15 * HOUR);
    expect(nextDue(study, {}, NOW)).toBeNull();
  });

  it("says a wait of days by the calendar, as the button that was pressed says it", () => {
    const eve = new Date(2026, 11, 31, 21).getTime();
    expect(backWords(new Date(2027, 0, 1).getTime() + 3 * 3_600_000, eve)).toBe("tomorrow");
    expect(backWords(new Date(2027, 0, 3).getTime(), eve)).toBe("in 3 days");
    expect(backWords(eve + AGAIN_MS, eve)).toBe("in 10 min");
    expect(backWords(new Date(2027, 0, 1, 0, 5).getTime(), new Date(2026, 11, 31, 23, 55).getTime())).toBe("in 10 min");
  });
  it("what comes back in a day is there from that morning, over the year's end and a change of the clocks too", () => {
    for (const [zone, evening, morning] of [["Asia/Kolkata", "2026-12-31T21:00+05:30", "2027-01-01T07:00+05:30"], ["America/New_York", "2027-03-13T21:00-05:00", "2027-03-14T07:00-04:00"]] as const) {
      const was = process.env.TZ;
      process.env.TZ = zone;
      try {
        const at = Date.parse(evening), r: Recall = { [ids[0]]: rate(undefined, 3, at), [ids[1]]: rate(undefined, 1, at), [ids[2]]: rate(undefined, 4, at) };
        expect(dueNow(study, r, at + 5 * 60_000), zone).toEqual([]);
        expect(dueNow(study, r, Date.parse(morning)).map((e) => e.id), zone).toEqual([ids[1], ids[0]]);
      } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
    }
    // Late at night: not a few minutes later, as the next day begins.
    const late = new Date(2027, 0, 15, 23, 50).getTime(), r: Recall = { [ids[0]]: rate(undefined, 3, late) };
    expect(nextDue(study, r, late)).toBe(late + 6 * 3_600_000);
  });

  it("words each wait plainly", () => {
    expect(waitWords(AGAIN_MS)).toBe("10 min");
    expect(waitWords(3 * 3_600_000)).toBe("3 h");
    expect(waitWords(DAY)).toBe("1 day");
    expect(waitWords(4 * DAY)).toBe("4 days");
    expect(waitWords(21 * DAY)).toBe("3 wk");
    expect(waitWords(90 * DAY)).toBe("3 mo");
    expect(nextWords(undefined, NOW)).toEqual({ 1: "10 min", 2: "1 day", 3: "1 day", 4: "4 days" });
  });

  it("reads back what it writes, drops what it cannot read, and forgets removed excerpts", () => {
    const r: Recall = { [ids[0]]: rate(undefined, 3, NOW) };
    expect(readRecall(writeRecall(r))).toEqual(r);
    expect(readRecall({ v: 1, cards: { [ids[0]]: [1, 2, 9, 0, 0, 1], bad: [1, 1, 2, 0, 0, 1], [ids[1]]: "x" } })).toEqual({});
    expect(readRecall(null)).toEqual({});
    expect(prune(r, { excerpts: [] })).toEqual({});
    expect(prune(r, study)).toBe(r);
  });

  it("covers the passage being recalled without naming it, and marks how well the others are held", () => {
    const base: ScrollerStudy = {
      marks: ids.map((id, i) => ({ id, page: 1, rects: [], hue: "amber" as const, focused: false, label: `quote ${i}` })),
      onPick: () => undefined,
    };
    const held: Recall = { [ids[0]]: rate(rate(undefined, 3, NOW), 3, NOW + DAY) };
    expect(recallMarks(base, held, NOW, ids[1], false)).toBe(base);
    expect(recallMarks(null, held, NOW, ids[1], true)).toBeNull();
    const out = must(recallMarks(base, held, NOW, ids[1], true)).marks;
    expect(out[1]?.covered).toBe(true);
    expect(out[1]?.label).not.toContain("quote");
    expect(out[2]?.strength).toBe("new");
    expect(out[2]?.label).toContain("not reviewed yet");
    expect(out[0]?.covered).toBeUndefined();
  });

  it("cues with your own words first, then the chapter, then the page; and is on only when switched on", () => {
    const e = must(study.excerpts[0]);
    expect(recallCue({ ...e, note: "why it matters\nmore" })).toBe("why it matters");
    expect(recallCue({ ...e, note: "", chapter: "Two" })).toBe(`Two · page ${e.page}`);
    expect(recallCue({ ...e, note: "", chapter: "" })).toBe(`Page ${e.page}`);
    expect(recallOn({ labsRecall: true })).toBe(true);
    expect(recallOn({ labsRecall: "yes" })).toBe(false);
    expect(recallOn(null)).toBe(false);
  });
});
