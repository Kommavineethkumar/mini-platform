import { describe, expect, it } from "vitest";
import { withoutParts } from "../src/overtime/keep";
import { compare, countBefore, DAILY, dayOf, doubt, fitted, grown, grownWords, MOST_BYTES, movedDays, nearest, putDay, readDays, scaleOf, sentence, seriesOf, signed, sizeWords, thin, tickWords, TOPS, type Day } from "../src/overtime/model";

const MB = 1024 * 1024, DAY = 86_400_000, NOON = new Date(2026, 11, 26, 12).getTime(), clock = { now: NOON, firstDay: 1, locale: "en-GB" };
const kindOf = (name: string) => name.endsWith(".mp4") ? "video" : name.endsWith(".md") ? "document" : "other";
const f = (path: string, size: number, mtime = 0) => ({ path, size, mtime });
const day = (back: number, files: { path: string; size: number }[], partly = false): Day => dayOf(files, kindOf, NOON - back * DAY, partly);

describe("what is kept of a count", () => {
  it("sums by kind and by the folder at the top, the largest first", () => {
    const d = day(0, [f("Film/a.mp4", 5 * MB), f("Film/cut/b.mp4", MB), f("Notes/x.md", 10), f("loose.md", 4)]);
    expect(d).toMatchObject({ day: "2026-12-26", files: 4, size: 6 * MB + 14, kinds: [["video", 6 * MB, 2], ["document", 14, 2]], tops: [["Film", 6 * MB, 2], ["Notes", 10, 1]], loose: [4, 1], allBig: true });
    expect(d.big[0]).toEqual(["Film/a.mp4", 5 * MB]);
    expect(d.more).toBeUndefined();
  });
  it("keeps only so many folders and large files, and says that there were more", () => {
    const d = day(0, Array.from({ length: 60 }, (_, i) => f(`F${i}/a.md`, i + 1)));
    expect([d.tops.length, d.more, d.big.length, d.allBig]).toEqual([TOPS, true, 24, undefined]);
    expect(d.size).toBe(1830);
  });
  it("has one count a day; a count that did not reach everything never takes the place of a whole one", () => {
    const early = day(0, [f("a.md", 1)]), late = { ...day(0, [f("a.md", 2)]), at: NOON + 1000 }, part = { ...day(0, [f("a.md", 9)], true), at: NOON + 2000 };
    expect(putDay([early], late).map((d) => d.size)).toEqual([2]);
    expect(putDay([late], part).map((d) => d.size)).toEqual([2]);
    expect(putDay([part], late).map((d) => d.size)).toEqual([2]);
    expect(putDay([], part)[0]?.partly).toBe(true);
  });
  it("thins old days to one a week and drops what is older than two years", () => {
    const kept = thin(Array.from({ length: 900 }, (_, i) => day(899 - i, [f("a.md", i)])), NOON);
    expect(kept.at(-1)?.size).toBe(899);
    expect(kept.filter((d) => d.at >= NOON - DAILY * DAY)).toHaveLength(DAILY + 1);
    expect(kept.length).toBeLessThan(DAILY + 105);
    expect(kept.length).toBeGreaterThan(DAILY + 90);
    expect(kept[0]?.at).toBeGreaterThan(NOON - 740 * DAY);
    // Thinning again changes nothing, so a day does not go because of how often it was done.
    expect(thin(kept, NOON)).toEqual(kept);
  });
  it("stays far under what one value may hold", () => {
    const long = Array.from({ length: 40 }, (_, i) => f(`${"A long folder name ".repeat(4)}${i}/${"and a long file name ".repeat(5)}${i}.mp4`, i + MB));
    let days: Day[] = [];
    for (let i = 800; i >= 0; i--) days = putDay(days, day(i, long));
    expect(new TextEncoder().encode(JSON.stringify({ v: 1, days })).length).toBeLessThan(MOST_BYTES + 100);
    // Only the lists of files of the oldest days made way.
    expect([days.length > 140, days[0]?.big, days[0]?.tops.length, days.at(-1)?.big.length]).toEqual([true, [], TOPS, 24]);
    // Without its list, a day still tells by date what is new or larger.
    expect(grown([f("x.md", 9, NOON), f("y.md", 9, 1)], days[0] as Day).map((g) => [g.path, g.what])).toEqual([["x.md", "either"]]);
    expect(fitted(days, 40_000).at(-1)).toEqual(days.at(-1));
  });
  it("reads only what is whole", () => {
    const good = day(3, [f("a.md", 1)]);
    expect(readDays({ v: 1, days: [good, { day: "x" }, null, { ...good, size: -1 }] })).toEqual([good]);
    for (const wrong of [undefined, null, 3, {}, { days: "x" }]) expect(readDays(wrong)).toEqual([]);
  });
  it("follows a folder and a file that have another name now", () => {
    const kept = { v: 1, days: [day(3, [f("Film/a.mp4", 9), f("x.md", 1)])] };
    const moved = movedDays(kept, (p) => p === "Film" ? "Movies" : p.startsWith("Film/") ? `Movies/${p.slice(5)}` : p);
    expect(moved?.days[0]?.tops).toEqual([["Movies", 9, 1]]);
    expect(moved?.days[0]?.big[0]).toEqual(["Movies/a.mp4", 9]);
    expect(movedDays(kept, (p) => p)).toBeUndefined();
    // Into another folder: the folder at the top is gone, and its past stays its own.
    expect(movedDays(kept, (p) => p === "Film" ? "Old/Film" : p.startsWith("Film/") ? `Old/${p}` : p)?.days[0]?.tops).toEqual([["Film", 9, 1]]);
  });
  it("leaves out the parts of programs, as the start page's count does", () => {
    const files = [f("Site/package.json", 1), f("Site/node_modules/x/index.js", 900), f("Site/src/a.ts", 5)];
    expect(withoutParts(files, ["Site", "Site/node_modules", "Site/node_modules/x", "Site/src"]).map((x) => x.path)).toEqual(["Site/package.json", "Site/src/a.ts"]);
  });
});

describe("what changed", () => {
  const was = day(10, [f("Film/a.mp4", 5 * MB), f("Notes/x.md", 2 * MB), f("Old/y.md", 3 * MB)]);
  const now = day(0, [f("Film/a.mp4", 9 * MB), f("Notes/x.md", 2 * MB), f("New/z.md", MB)]);
  it("tells by folder and by kind, the one that grew most first", () => {
    const c = compare(was, now);
    expect(c.by).toBe(2 * MB);
    expect(c.folders.map((x) => [x.name, x.by / MB])).toEqual([["Film", 4], ["New", 1], ["Old", -3]]);
    expect(sentence(c, clock)).toEqual({ head: "2.0 MB more since 16 Dec", more: "Film grew most, by 4.0 MB. Of the kinds of file, Video grew most, by 4.0 MB. There are as many files as then." });
    expect(sentence(compare(was, was), clock)).toEqual({ head: "Your files take as much room as they did on 16 Dec", more: "Nothing grew. There are as many files as then." });
  });
  it("adds up a folder that took the name of one that is gone, and doubts a count that did not reach everything", () => {
    const twice: Day = { ...was, tops: [["Film", MB, 1], ["Film", 2 * MB, 1]] };
    expect(compare(twice, now).folders.find((x) => x.name === "Film")?.was).toBe(3 * MB);
    expect(doubt(compare(was, now), clock)).toBe("");
    expect(doubt(compare({ ...was, partly: true }, now), clock)).toBe("The count of 16 Dec did not reach everything, so this is only an estimate.");
  });
  it("says that a folder which was not among those kept is only known roughly", () => {
    const many = { ...was, more: true as const };
    expect(compare(many, now).folders.find((x) => x.name === "New")?.rough).toBe(true);
    expect(compare(was, now).folders.find((x) => x.name === "New")?.rough).toBeUndefined();
  });
  it("knows a file as new or larger when all of them were kept", () => {
    const g = grown([f("Film/a.mp4", 9 * MB), f("Notes/x.md", 2 * MB, NOON), f("New/z.md", MB, NOON)], was);
    expect(g.map((x) => [x.path, x.what, x.by / MB])).toEqual([["Film/a.mp4", "larger", 4], ["New/z.md", "new", 1]]);
    expect(g.map(grownWords)).toEqual(["4.0 MB larger", "New, 1.0 MB"]);
  });
  it("only says up to when the size of then is not known", () => {
    const some: Day = { ...was, allBig: undefined, big: [["Film/a.mp4", 5 * MB]] };
    const g = grown([f("Film/a.mp4", 5 * MB, NOON), f("b.md", 6 * MB, 1), f("c.md", MB, NOON - DAY), f("d.md", MB, NOON - 30 * DAY)], some);
    // b is larger than anything was then, though its date is old; d is small and was not touched since.
    expect(g.map((x) => [x.path, x.what])).toEqual([["b.md", "either"], ["c.md", "either"]]);
    expect(grownWords(g[1] as (typeof g)[0])).toBe("New or larger, up to 1.0 MB");
  });
});

describe("the chart", () => {
  it("begins at nothing, or near the line when little changed, in round steps", () => {
    const whole = scaleOf([0, 900 * MB, 3000 * MB]);
    expect([whole.from, whole.ticks.map((v) => tickWords(v, whole.ticks[1] as number))]).toEqual([0, ["0", "1 GB", "2 GB", "3 GB"]]);
    const near = scaleOf([1000 * MB, 1010 * MB]);
    expect(near.from).toBeGreaterThan(0);
    // No two steps read the same, however near the line is.
    for (const s of [whole, near, scaleOf([10_000_000, 10_120_000]), scaleOf([5000 * MB, 5001 * MB])]) expect(new Set(s.ticks.map((v) => tickWords(v, (s.ticks[1] as number) - (s.ticks[0] as number)))).size).toBe(s.ticks.length);
    for (const s of [whole, near, scaleOf([5]), scaleOf([0]), scaleOf([7 * MB, 7 * MB])]) { expect(s.ticks.length).toBeGreaterThan(1); expect(s.ticks.length).toBeLessThanOrEqual(7); expect(s.to).toBeGreaterThan(s.from); }
  });
  it("finds the nearest count, and the one of a week ago", () => {
    const days = [30, 9, 6, 0].map((b) => day(b, [f("a.mp4", 100 - b)]));
    expect(nearest(days, NOON - 7 * DAY)).toBe(2);
    expect(countBefore(days, NOON, 7)?.size).toBe(91);
    expect(countBefore(days, NOON, 90)?.size).toBe(70);
    expect(countBefore(days.map((d, i) => i === 1 ? { ...d, partly: true as const } : d), NOON, 7)?.size).toBe(70);
    expect(seriesOf(days, "video").map((p) => p.value)).toEqual([70, 91, 94, 100]);
    expect(seriesOf(days, "zip").every((p) => p.value === 0)).toBe(true);
  });
  it("says sizes with their way", () => {
    expect([signed(0), signed(2 * MB), signed(-3 * 1024 * MB), sizeWords(1536 * MB)]).toEqual(["No change", "+2.0 MB", "−3.0 GB", "1.5 GB"]);
  });
});
