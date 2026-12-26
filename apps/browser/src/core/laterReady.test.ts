import { describe, expect, it } from "vitest";
import { WEEKDAYS } from "@mini/types/reminderDays";
import { choosePages, clockSays, isQuiet, mayOffer, mayTryAgain, minutesOf, OFFERED_REST_MS, packRows, packWords, PASSED_REST_MS, passTime, putPack, QUIET_AFTER, readReady, readyAt, seePack, skipPick, swapPick, tidyReady, undoPick, whyWords, withChoice, type LaterReady } from "./laterReady";
import { setLaterRead, type LaterItem, type LaterList } from "./readLater";

const DAY = 86_400_000, at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
// 24 December 2026 is a Thursday.
const NOW = at(24, 8);
const item = (id: string, daysAgo: number, more: Partial<LaterItem> = {}): LaterItem => ({ id, url: `https://${id}.example/story`, title: `Story ${id}`, addedAt: NOW - daysAgo * DAY, minutes: 8, copyAt: NOW - DAY, ...more });
const list = (...items: LaterItem[]): LaterList => ({ v: 1, items });
const plan = (more: Partial<LaterReady> = {}): LaterReady => ({ ...withChoice(null, { when: { at: "08:00", days: [...WEEKDAYS] }, day: "2026-12-24", count: 3, tell: true, model: false }), ...more });
const ids = (picks: readonly { id: string }[]) => picks.map((p) => p.id);

describe("which pages", () => {
  const all = [item("begun", 40, { place: { block: 3, into: 0, done: 0.5 } }), item("fresh", 1), item("tiny", 12, { minutes: 3 }), item("old1", 60), item("old2", 90), item("old3", 120)];
  it("chooses each for a reason of its own that can be told", () => {
    const picks = choosePages(all, 5, NOW);
    expect(picks.slice(0, 2)).toEqual([{ id: "begun", why: "started" }, { id: "fresh", why: "new" }]);
    expect(picks.map((p) => p.why)).toEqual(expect.arrayContaining(["short", "earlier"]));
    expect(new Set(ids(picks)).size).toBe(5);
    expect(choosePages(all, 3, NOW)).toEqual(choosePages(all, 3, NOW + 3_600_000)); // the same all day
  });
  it("brings the bottom of a long list up as well, another part of it each day", () => {
    const long = Array.from({ length: 500 }, (_, i) => item(`p${i}`, 10 + i)), seen = new Set<string>();
    for (let d = 0; d < 30; d++) for (const p of choosePages(long, 3, NOW + d * DAY)) seen.add(p.id);
    const places = [...seen].map((id) => Number(id.slice(1)));
    expect(Math.min(...places)).toBeLessThan(150);
    expect(Math.max(...places)).toBeGreaterThan(350);
  });
  it("has one page of a site and one long page, unless there is nothing else", () => {
    const same = [item("a", 1, { url: "https://news.example/1" }), item("b", 2, { url: "https://news.example/2" }), item("c", 3)];
    expect(ids(choosePages(same, 2, NOW)).sort()).toEqual(["a", "c"]);
    expect(choosePages(same, 3, NOW)).toHaveLength(3);
    const long = [item("l1", 1, { minutes: 40 }), item("l2", 2, { minutes: 55 }), item("s", 3)];
    expect(ids(choosePages(long, 2, NOW)).sort()).toEqual(["l1", "s"]);
  });
  it("offers nothing that was read, rests, or has no words and could not be read", () => {
    const s = plan({ rest: { rests: NOW + 1, over: NOW - 1 }, cannot: { shut: { why: "closed", until: NOW + DAY }, kept: { why: "gone", until: NOW + DAY } } });
    const l = list(item("read", 1, { readAt: NOW }), item("rests", 1), item("over", 1), item("shut", 1, { copyAt: undefined }), item("kept", 1), item("link", 1, { copyAt: undefined }));
    expect(ids(mayOffer(l, s, NOW))).toEqual(["over", "kept", "link"]);
    expect(ids(mayOffer(l, s, NOW, { words: true }))).toEqual(["over", "kept"]);
  });
  it("a swap is not a second page that was begun, nor of a site already there", () => {
    const beside = [all[0] as LaterItem], more = item("begun2", 30, { place: { block: 1, into: 0, done: 0.2 } });
    expect(choosePages([more], 1, NOW, beside)[0]?.why).toBe("earlier");
  });
});

describe("when", () => {
  it("fetches shortly before, is due at the time, and still counts later that day", () => {
    const s = plan();
    expect(clockSays(s, at(24, 6))).toEqual({ is: "wait", at: at(24, 7, 48) });
    expect(clockSays(s, at(24, 7, 50))).toEqual({ is: "load" });
    expect(clockSays(s, at(24, 8))).toEqual({ is: "due" });
    expect(clockSays(s, at(24, 21))).toEqual({ is: "due" });
  });
  it("is over the next day, once, however many days were missed", () => {
    const s = plan();
    // Saturday: Thursday's and Friday's are both over.
    expect(clockSays(s, at(26, 10))).toEqual({ is: "missed" });
    expect(passTime(s, at(26, 10)).day).toBe("2026-12-28");
    // Friday at 9: Thursday's was missed, Friday's counts.
    expect(clockSays(s, at(25, 9))).toEqual({ is: "due" });
  });
  it("a late evening list still comes after midnight, not the next morning", () => {
    const s = plan({ when: { at: "23:00" }, day: "2026-12-24" });
    expect(clockSays(s, at(25, 1))).toEqual({ is: "due" });
    expect(clockSays(s, at(25, 9))).toEqual({ is: "missed" });
  });
  it("tries again while the time still counts, and not past the next one", () => {
    expect(mayTryAgain(plan(), at(24, 9))).toBe(true);
    expect(mayTryAgain(plan(), at(24, 11, 5))).toBe(false);
  });
});

describe("the list that is ready", () => {
  const l = list(item("a", 1), item("b", 2), item("c", 30), item("d", 40)), picks = [{ id: "a", why: "new" as const }, { id: "b", why: "new" as const }];
  const ready = putPack(plan(), picks, NOW, false);
  it("comes with its next time, a notice to send, and a rest for its pages", () => {
    expect(ready).toMatchObject({ day: "2026-12-25", pack: { at: NOW, tell: true, picks }, rest: { a: NOW + OFFERED_REST_MS }, unopened: 0 });
    expect(readyAt(ready)).toBe(at(25, 8));
    expect(putPack(plan({ tell: false }), picks, NOW, false).pack?.tell).toBeUndefined();
  });
  it("asked for now, it is seen already and the next time stands", () => {
    const now = putPack(plan(), picks, NOW, true);
    expect(now.day).toBe("2026-12-24");
    expect(now.pack).toEqual({ at: NOW, picks, seen: true });
  });
  it("with nothing to offer nothing changes but the day", () => {
    expect(putPack(ready, [], at(25, 8), false)).toMatchObject({ day: "2026-12-28", pack: ready.pack, unopened: 0 });
  });
  it("goes quiet after three that nobody opened, and comes back as soon as one is", () => {
    let s = plan();
    const told: boolean[] = [], quiet: boolean[] = [];
    for (let i = 0; i < 5; i++) { quiet.push(isQuiet(s)); s = putPack(s, picks, NOW + i * DAY, false); told.push(!!s.pack?.tell); }
    expect(quiet).toEqual([false, false, false, true, true]);
    expect(told).toEqual([true, true, true, false, false]);
    expect(QUIET_AFTER).toBe(3);
    s = seePack(s);
    expect(isQuiet(s)).toBe(false);
    expect(putPack(s, picks, NOW + 9 * DAY, false).pack?.tell).toBe(true);
  });
  it("a page passed over leaves the list, rests longer, and stays on Read later; Undo brings it back in its place", () => {
    const s = skipPick(ready, "a", NOW);
    expect(ids(s.pack?.picks ?? [])).toEqual(["b"]);
    expect(s.rest.a).toBe(NOW + PASSED_REST_MS);
    const back = undoPick(s, ready);
    expect(ids(back.pack?.picks ?? [])).toEqual(["a", "b"]);
    expect(back.rest).toEqual(ready.rest);
  });
  it("a swap puts another page in the same place, and Undo lets that one go without a rest", () => {
    const s = swapPick(ready, "a", { id: "c", why: "earlier" }, NOW);
    expect(ids(s.pack?.picks ?? [])).toEqual(["c", "b"]);
    const back = undoPick(s, ready);
    expect(ids(back.pack?.picks ?? [])).toEqual(["a", "b"]);
    expect(back.rest.c).toBeUndefined();
    // A new list came meanwhile: that one stays.
    const other = putPack(s, [{ id: "d", why: "earlier" }], NOW + DAY, false);
    expect(undoPick(other, ready)).toBe(other);
  });
  it("shows only what is still to read, and looking takes the notice away", () => {
    expect(ids(packRows(ready, setLaterRead(l, "a", NOW)).map((r) => r.item))).toEqual(["b"]);
    const seen = seePack(ready);
    expect(seen.pack).toEqual({ at: NOW, picks, seen: true });
    expect(seePack(seen)).toBe(seen);
  });
  it("forgets rests that are over and rows that are gone", () => {
    const s = tidyReady(plan({ rest: { a: NOW + 1, b: NOW - 1, gone: NOW + 1 }, cannot: { c: { why: "failed", until: NOW - 1 }, d: { why: "gone", until: NOW + 1 } } }), l, NOW);
    expect(s.rest).toEqual({ a: NOW + 1 });
    expect(Object.keys(s.cannot)).toEqual(["d"]);
  });
});

describe("as it is kept", () => {
  it("reads back what it wrote, and nothing it does not know", () => {
    const s = putPack(plan({ model: true, cannot: { x: { why: "gone", until: 5 } } }), [{ id: "a", why: "new", about: "Its words." }], NOW, false);
    expect(readReady(JSON.parse(JSON.stringify(s)))).toEqual(s);
    for (const bad of [undefined, null, 5, [], { v: 2 }, { v: 1, when: { at: "25:00" }, day: "2026-12-24" }, { v: 1, when: { at: "08:00" }, day: "soon" }]) expect(readReady(bad)).toBeNull();
    expect(readReady({ v: 1, when: { at: "08:00" }, day: "2026-12-24", count: 900, pack: { at: 1, picks: [{ id: "a", why: "because" }, null, { id: "b", why: "new" }, { id: "b", why: "new" }] }, rest: { a: "x" } })).toMatchObject({ count: 3, tell: true, rest: {}, pack: { picks: [{ id: "b", why: "new" }] } });
  });
});

describe("in words", () => {
  it("says why, without counting how long an old page has waited", () => {
    expect(whyWords("started", { addedAt: 1 }, NOW)).toBe("You started this one");
    expect(whyWords("new", { addedAt: NOW - DAY }, NOW)).toBe("You saved it yesterday");
    expect(whyWords("earlier", { addedAt: at(-60, 9) }, NOW)).toMatch(/^From your list in \p{L}+$/u);
    expect(whyWords("earlier", { addedAt: NOW - 400 * DAY }, NOW)).toMatch(/2025$/);
    expect(whyWords("earlier", { addedAt: at(10, 9) }, NOW)).toBe("From earlier this month");
  });
  it("adds up the time, with what is left of a page that was begun, and guesses nothing", () => {
    expect(minutesOf([{ minutes: 10, place: { block: 1, into: 0, done: 0.5 } }, { minutes: 4 }])).toBe(9);
    expect(packWords([{ minutes: 10 }, { minutes: 4 }])).toBe("2 pages, about 14 min");
    expect(packWords([{ minutes: 70 }])).toBe("1 page, about 1 hr 10 min");
    expect(packWords([{ minutes: 10 }, {}])).toBe("2 pages");
  });
});
