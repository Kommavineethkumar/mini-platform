import { afterEach, describe, expect, it } from "vitest";
import type { Home } from "@mini/types/region";
import { awayTodayWords, awayWords, coverClash, current, draftOf, endedNow, freshDraft, groups, inWords, isNow, isOver, lengthWords, meets, parseRead, problemOf, sentence, spanWords, stripDays, stripRows, weekStart, withFrom, withPart, worthSaying, type Away, type Days } from "./timeAway";

const place = globalThis as { miniHome?: Home };
const at = (country: string, dates: string, first: number, off = [6, 7]) => { place.miniHome = { country, dates, numbers: dates, first, off }; };
afterEach(() => { delete place.miniHome; });
/** Saturday, December 26, 2026. */
const now = (h = 9) => new Date(2026, 11, 26, h);
const days = (from: string, until = from, o: Partial<Days> = {}): Days => ({ from, until, fromNoon: false, untilNoon: false, ...o });
const away = (id: string, userId: string, d: Days, o: Partial<Away> = {}): Away => ({ id, userId, name: userId, note: "", cover: null, ...d, ...o });
const ravi = { userId: "ravi", name: "Ravi" };

it("keeps only what is a real entry of what the Portal answered", () => {
  const good = { id: "a", userId: "mia", name: "Mia", from: "2026-12-28", until: "2027-01-03", cover: ravi, coverSeen: false };
  const read = parseRead({ away: [good, { ...good, until: "2026-12-01" }, { ...good, from: 5 }, null, { ...good, id: "" }], mayEnter: true });
  expect(read.away).toEqual([{ ...good, fromNoon: false, untilNoon: false, note: "" }]);
  expect([read.mayEnter, read.more, read.earlier, parseRead(null).away]).toEqual([true, false, [], []]);
});

describe("when", () => {
  it("counts half days by the reader's own clock", () => {
    const morning = days("2026-12-26", "2026-12-26", { untilNoon: true }), afternoon = days("2026-12-26", "2026-12-26", { fromNoon: true });
    expect([isNow(morning, now(9)), isNow(morning, now(12)), isOver(morning, now(12))]).toEqual([true, false, true]);
    expect([isNow(afternoon, now(9)), isOver(afternoon, now(9)), isNow(afternoon, now(13))]).toEqual([false, false, true]);
    expect([meets(morning, afternoon), meets(morning, days("2026-12-20", "2026-12-26")), meets(afternoon, days("2026-12-27"))]).toEqual([false, true, false]);
  });

  it("says the one that matters: now, then the day the work is due, then what begins within a week", () => {
    const list = [away("late", "mia", days("2027-02-01", "2027-02-05")), away("soon", "mia", days("2026-12-30")), away("now", "ben", days("2026-12-20", "2026-12-26")), away("over", "mia", days("2026-12-01"))];
    expect(worthSaying(list, "mia", now())?.id).toBe("soon");
    expect(worthSaying(list, "mia", now(), "2027-02-03")?.id).toBe("late");
    expect(worthSaying(list, "acct/ben", now())?.id).toBe("now");
    expect([worthSaying(list.slice(0, 1), "mia", now()), worthSaying(undefined, "mia", now())]).toEqual([undefined, undefined]);
    expect(current(list, now()).map((a) => a.id)).toEqual(["now", "soon", "late"]);
  });
});

describe("words", () => {
  it("writes the days in the reader's own order, with the year only when it could be mistaken", () => {
    at("US", "en-US", 7);
    expect(spanWords(days("2026-12-28", "2027-01-03"), now())).toBe("Dec 28 to Jan 3");
    expect(spanWords(days("2027-01-05", "2027-01-05", { untilNoon: true }), now())).toBe("Tue, Jan 5, morning");
    expect(spanWords(days("2026-12-28", "2027-01-03", { fromNoon: true, untilNoon: true }), now())).toBe("Dec 28 from midday to Jan 3 at midday");
    expect(spanWords(days("2027-11-30"), now())).toContain("2027");
    at("GB", "en-GB", 1);
    expect(spanWords(days("2026-12-28", "2027-01-03"), now())).toBe("28 Dec to 3 Jan");
  });

  it("says it from where the reader stands", () => {
    at("US", "en-US", 7);
    const say = (d: Days, h = 9) => awayWords(d, now(h));
    expect(say(days("2026-12-20", "2027-01-04"))).toBe("away until Mon, Jan 4");
    expect(say(days("2026-12-20", "2026-12-27"))).toBe("away until tomorrow");
    expect([say(days("2026-12-26")), say(days("2026-12-24", "2026-12-26"), 15)]).toEqual(["away today", "away today"]);
    expect(say(days("2026-12-26", "2026-12-26", { fromNoon: true }), 15)).toBe("away this afternoon");
    expect(say(days("2026-12-26", "2026-12-26", { fromNoon: true }))).toBe("away this afternoon");
    expect(say(days("2026-12-26", "2026-12-26", { untilNoon: true }))).toBe("away until midday");
    expect(say(days("2026-12-27"))).toBe("away tomorrow");
    expect(say(days("2026-12-27", "2027-01-03"))).toBe("away from tomorrow to Jan 3");
    expect(say(days("2026-12-28", "2027-01-03"))).toBe("away Dec 28 to Jan 3");
    expect(say(days("2027-01-04"))).toBe("away on Mon, Jan 4");
    const mia = away("a", "mia", days("2026-12-28", "2027-01-03"), { cover: ravi });
    expect(sentence(mia, "Mia", "me", now())).toBe("Mia is away Dec 28 to Jan 3. Ravi covers.");
    expect(sentence(mia, "Mia", "ravi", now())).toBe("Mia is away Dec 28 to Jan 3. You cover.");
    expect(sentence(mia, "Mia", "mia", now())).toBe("You are away Dec 28 to Jan 3. Ravi covers.");
  });

  it("counts days, and names the few who are away", () => {
    expect([days("2026-12-28", "2027-01-03"), days("2026-12-28"), days("2026-12-28", "2026-12-28", { fromNoon: true }), days("2026-12-28", "2026-12-30", { untilNoon: true })].map(lengthWords)).toEqual(["7 days", "1 day", "Half a day", "2 and a half days"]);
    expect(["2026-12-26", "2026-12-27", "2026-12-31", "2027-01-20", "2027-06-01"].map((d) => inWords(d, now()))).toEqual(["Today", "Tomorrow", "In 5 days", "In 4 weeks", "In 5 months"]);
    expect([[], ["Mia"], ["Mia", "Ben"], ["Mia", "Ben", "Cal"], ["Mia", "Ben", "Cal", "Dee"]].map(awayTodayWords)).toEqual(["Nobody is away today.", "Mia is away today.", "Mia and Ben are away today.", "Mia, Ben and Cal are away today.", "Mia, Ben and 2 more are away today."]);
  });
});

describe("the form", () => {
  const first = away("a", "me", days("2026-12-26", "2026-12-28")), mine = [first];
  it("begins on the first free day, keeps the length when the first day moves, and never leaves an empty day", () => {
    expect(freshDraft(mine, "2026-12-26")).toMatchObject({ from: "2026-12-29", until: "2026-12-29" });
    const d = { ...freshDraft([], "2026-12-26"), until: "2026-12-30" };
    expect(withFrom(d, "2027-01-04")).toMatchObject({ from: "2027-01-04", until: "2027-01-08" });
    expect(withFrom(d, "2026-12-28")).toMatchObject({ from: "2026-12-28", until: "2026-12-30" });
    expect(withFrom({ ...d, fromNoon: true, untilNoon: true }, "2026-12-30")).toMatchObject({ fromNoon: false, untilNoon: false });
    expect(withPart(d, "afternoon")).toMatchObject({ fromNoon: true, untilNoon: false });
  });
  it("says what is wrong beside its field", () => {
    const d = freshDraft([], "2026-12-29"), why = (o: object) => problemOf({ ...d, ...o }, mine, now())?.field ?? null;
    expect([why({}), why({ from: "" }), why({ until: "" }), why({ until: "2026-12-27" }), why({ from: "2026-12-01", until: "2026-12-02" }), why({ until: "2028-01-01" }), why({ from: "2026-12-27" }), why({ note: "x".repeat(281) })])
      .toEqual([null, "from", "until", "until", "until", "until", "from", "note"]);
    // An entry does not stand in its own way.
    expect(problemOf(draftOf(first), [], now())).toBeNull();
  });
  it("knows when whoever covers is away too, and what being back sooner leaves", () => {
    const list = [away("r", "ravi", days("2026-12-30", "2027-01-02"))];
    expect(coverClash({ ...days("2026-12-28", "2026-12-31"), cover: "ravi" }, list)?.id).toBe("r");
    expect(coverClash({ ...days("2026-12-28"), cover: "ravi" }, list)).toBeUndefined();
    expect([endedNow(away("a", "me", days("2026-12-20", "2027-01-02")), now()), endedNow(away("a", "me", days("2026-12-26")), now())]).toEqual(["2026-12-25", undefined]);
  });
});

describe("the team by weeks", () => {
  it("begins where the person's week does, and marks their days off and today", () => {
    at("US", "en-US", 7);
    expect([weekStart(now()), weekStart(now(), 1)]).toEqual(["2026-12-20", "2026-12-27"]);
    at("AE", "en-AE", 6, [5, 6]);
    expect(weekStart(now())).toBe("2026-12-26");
    const { days: d, months } = stripDays("2026-12-26", 14, now());
    expect(d.filter((x) => x.off).map((x) => x.num)).toEqual([26, 1, 2, 8]);
    expect([d[0]?.today, d.filter((x) => x.today).length, months.map((m) => [m.label, m.days])]).toEqual([true, 1, [["Dec", 6], ["Jan", 8]]]);
  });
  it("draws one row a person in half days, and marks what goes on outside", () => {
    const list = [away("1", "mia", days("2026-12-29", "2026-12-30", { fromNoon: true })), away("2", "ben", days("2026-12-20", "2026-12-28")), away("3", "mia", days("2027-01-02", "2027-01-20")), away("4", "cal", days("2027-01-04"))];
    const rows = stripRows(list, "2026-12-28", 7);
    expect(rows.map((r) => [r.userId, r.bars.map((b) => [b.start, b.end, b.before, b.after])])).toEqual([["ben", [[1, 3, true, false]]], ["mia", [[4, 7, false, false], [11, 15, false, true]]]]);
  });
  it("groups the same as a list", () => {
    at("GB", "en-GB", 1);
    const list = [away("1", "a", days("2026-12-20", "2026-12-30")), away("2", "b", days("2026-12-27")), away("3", "c", days("2026-12-29")), away("4", "d", days("2027-02-01")), away("5", "e", days("2026-12-01"))];
    expect(groups(list, now()).map((g) => [g.label, g.rows.map((a) => a.id)])).toEqual([["Away now", ["1"]], ["Later this week", ["2"]], ["Next week", ["3"]], ["February 2027", ["4"]]]);
  });
});
