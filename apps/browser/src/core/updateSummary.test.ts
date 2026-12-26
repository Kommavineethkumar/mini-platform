import { describe, expect, it } from "vitest";
import {
  ALERT_GAP_MS, DEFAULT_PREFS, DND_AGAIN_MS, GATHER_MS, isQuietClock, markOf, news, noticeText, nothingTold, plan, quietUntil, readPrefs, readTold, summaryClock,
  type Dnd, type Notice, type PageChange, type Told, type UpdatePrefs,
} from "./updateSummary";

const MIN = 60_000;
/** A time on the computer's own clock, so these hold in every time zone. */
const at = (day: number, clock: string): number => { const [h = 0, m = 0] = clock.split(":").map(Number); return new Date(2026, 5, day, h, m).getTime(); };
const OFF: Dnd = { on: false, until: null };
const page = (watch: string, o: Partial<PageChange> = {}): PageChange =>
  ({ watch, title: `Page ${watch}`, url: `https://${watch}.example/`, was: "a", now: "b", at: at(2, "12:00"), seenAt: at(1, "12:00"), ...o });

/** Runs the plan the way the worker does: when something changes, and whenever it asked to be woken. */
function person(prefs: UpdatePrefs = DEFAULT_PREFS, start = at(1, "12:00")) {
  let told: Told = nothingTold(start), pages: PageChange[] = [], dnd = OFF, wakeAt: number | null = null;
  const sent: { at: number; kind: Notice["kind"]; pages: string[] }[] = [];
  const run = (now: number) => {
    // What is kept goes through storage each time.
    const p = plan(pages, readTold(JSON.parse(JSON.stringify(told)), now), prefs, now, dnd);
    ({ told, wakeAt } = p);
    if (p.send) sent.push({ at: now, kind: p.send.kind, pages: p.send.pages.map((x) => x.watch) });
  };
  /** Mini is on until then, and wakes when it asked to. */
  const until = (end: number) => { for (let i = 0; wakeAt !== null && wakeAt <= end; i++) { if (i > 500) throw new Error("It keeps waking."); run(wakeAt); } };
  run(start);
  return {
    sent, wake: () => wakeAt, until,
    /** Mini was closed or the computer slept until now: nothing ran in between. */
    run,
    set(now: number, ...next: PageChange[]) { until(now - 1); pages = next; run(now); },
    dnd(d: Dnd) { dnd = d; },
  };
}

describe("one summary a day", () => {
  it("gathers ordinary changes until the chosen time", () => {
    const p = person();
    p.set(at(2, "12:00"), page("one"));
    p.set(at(2, "15:00"), page("one"), page("two", { at: at(2, "15:00") }));
    p.until(at(5, "12:00"));
    expect(p.sent).toEqual([{ at: at(3, "09:00"), kind: "summary", pages: ["two", "one"] }]);
  });
  it("sends nothing on a day with nothing new", () => {
    const p = person();
    p.until(at(9, "12:00"));
    expect(p.sent).toEqual([]);
  });
  it("leaves out what was looked at anywhere before then", () => {
    const p = person();
    p.set(at(2, "12:00"), page("one"), page("two"));
    p.set(at(2, "18:00"), page("two"));
    p.until(at(3, "10:00"));
    expect(p.sent.map((s) => s.pages)).toEqual([["two"]]);
  });
  it("does not send at once for a change just after the time", () => {
    const p = person();
    p.until(at(2, "09:01"));
    p.set(at(2, "09:05"), page("one"));
    expect(p.sent).toEqual([]);
    expect(p.wake()).toBe(at(3, "09:00"));
  });
  it("puts marked pages first, and tells of them only once", () => {
    const p = person();
    p.set(at(2, "23:00"), page("one"), page("two", { rightAway: true }));
    p.until(at(2, "23:59"));
    expect(p.sent).toEqual([]);
    p.dnd({ on: true, until: at(3, "09:00") });
    p.until(at(3, "08:59"));
    p.dnd(OFF);
    p.until(at(6, "12:00"));
    expect(p.sent).toEqual([{ at: at(3, "09:00"), kind: "summary", pages: ["two", "one"] }]);
  });
  it("can be off: ordinary changes only wait in Mini", () => {
    const p = person({ ...DEFAULT_PREFS, summaryAt: null });
    p.set(at(2, "12:00"), page("one"));
    expect(p.wake()).toBeNull();
    p.set(at(2, "13:00"), page("one"), page("two", { rightAway: true }));
    expect(p.sent).toEqual([{ at: at(2, "13:00"), kind: "alert", pages: ["two"] }]);
  });
});

describe("right away", () => {
  it("tells of a marked page at once, and not again in the summary", () => {
    const p = person();
    p.set(at(2, "12:00"), page("one", { rightAway: true }));
    p.until(at(4, "12:00"));
    expect(p.sent).toEqual([{ at: at(2, "12:00"), kind: "alert", pages: ["one"] }]);
  });
  it("makes two notices of ten marked pages that change in one minute", () => {
    const p = person(), all: PageChange[] = [];
    for (let i = 0; i < 10; i++) { all.push(page(`w${i}`, { rightAway: true, at: at(2, "12:00") + i * 6000 })); p.set(at(2, "12:00") + i * 6000, ...all); }
    p.until(at(4, "12:00"));
    expect(p.sent.map((s) => [s.at - at(2, "12:00"), s.kind, s.pages.length])).toEqual([[0, "alert", 1], [ALERT_GAP_MS, "alert", 9]]);
  });
  it("tells once of a page that goes back and forth, also when it leaves the list in between", () => {
    const p = person(), b = page("one", { rightAway: true });
    for (let i = 0; i < 6; i++) {
      p.set(at(2, "12:00") + i * 30 * MIN, b);
      p.set(at(2, "12:15") + i * 30 * MIN, ...(i % 2 ? [] : [{ ...b, now: "a" }]));
    }
    p.set(at(2, "16:00"), b);
    p.until(at(5, "12:00"));
    expect(p.sent).toHaveLength(1);
  });
  it("tells again of the same change once the person has looked in between", () => {
    const p = person(), b = page("one", { rightAway: true });
    p.set(at(2, "12:00"), b);
    p.set(at(2, "14:00"));
    p.set(at(2, "15:00"), { ...b, at: at(2, "15:00"), seenAt: at(2, "14:00") });
    expect(p.sent.map((s) => s.at)).toEqual([at(2, "12:00"), at(2, "15:00")]);
  });
  it("lets a page that never stops changing speak three times a day, then waits for the summary", () => {
    const p = person();
    for (let i = 0; i < 9; i++) p.set(at(2, "12:00") + i * 60 * MIN, page("one", { rightAway: true, now: `n${i}` }));
    p.until(at(3, "09:00"));
    expect(p.sent.map((s) => s.kind)).toEqual(["alert", "alert", "alert", "summary"]);
  });
  it("hears such a page again the next day when there is no summary", () => {
    const p = person({ summaryAt: null, quiet: null });
    for (let i = 0; i < 4; i++) p.set(at(2, "12:00") + i * 60 * MIN, page("one", { rightAway: true, now: `n${i}` }));
    p.until(at(5, "12:00"));
    expect(p.sent.map((s) => s.at)).toEqual([at(2, "12:00"), at(2, "13:00"), at(2, "14:00"), at(3, "12:00")]);
  });
});

describe("quiet hours and Do Not Disturb", () => {
  it("holds marked pages until quiet hours end, then sends one notice", () => {
    const p = person({ ...DEFAULT_PREFS, summaryAt: "18:00" });
    p.set(at(2, "23:30"), page("one", { rightAway: true }));
    p.set(at(3, "03:00"), page("one", { rightAway: true }), page("two", { rightAway: true }), page("three"));
    p.until(at(3, "12:00"));
    expect(p.sent).toEqual([{ at: at(3, "08:00"), kind: "alert", pages: ["one", "two"] }]);
  });
  it("sends nothing at any minute of the night, whatever changes", () => {
    const p = person();
    for (let m = 0; m < 600; m += 7) p.set(at(2, "22:00") + m * MIN, page(`w${m % 5}`, { rightAway: true, now: `n${m}` }));
    p.until(at(3, "07:59"));
    expect(p.sent).toEqual([]);
  });
  it("moves a summary time inside quiet hours to their end", () => {
    const prefs = { summaryAt: "06:30", quiet: { from: "22:00", to: "08:00" } }, p = person(prefs);
    expect(summaryClock(prefs)).toBe("08:00");
    p.set(at(2, "12:00"), page("one"));
    p.until(at(4, "12:00"));
    expect(p.sent.map((s) => s.at)).toEqual([at(3, "08:00")]);
  });
  it("waits for Do Not Disturb to end, and sends as soon as it does", () => {
    const p = person();
    p.set(at(2, "20:00"), page("one"));
    p.dnd({ on: true, until: at(3, "13:00") });
    p.until(at(3, "12:59"));
    p.dnd(OFF);
    p.until(at(3, "20:00"));
    expect(p.sent.map((s) => s.at)).toEqual([at(3, "13:00")]);
  });
  it("asks again now and then about one without an end, only while something waits", () => {
    const p = person();
    p.until(at(2, "10:00"));
    p.dnd({ on: true, until: null });
    p.set(at(2, "12:00"), page("one"));
    expect(p.wake()).toBe(at(3, "09:00"));
    p.set(at(2, "12:01"), page("two", { rightAway: true }));
    expect(p.wake()).toBe(at(2, "12:01") + DND_AGAIN_MS);
  });
  it("reads times past midnight, within a day, and none", () => {
    const night = { from: "22:00", to: "08:00" }, noon = { from: "12:00", to: "13:00" };
    expect(["21:59", "22:00", "00:00", "07:59", "08:00"].map((c) => isQuietClock(c, night))).toEqual([false, true, true, true, false]);
    expect(["11:59", "12:00", "13:00"].map((c) => isQuietClock(c, noon))).toEqual([false, true, false]);
    expect(isQuietClock("12:00", { from: "12:00", to: "12:00" })).toBe(false);
    expect(quietUntil(at(2, "23:00"), night)).toBe(at(3, "08:00"));
    expect(quietUntil(at(3, "03:00"), night)).toBe(at(3, "08:00"));
    expect(quietUntil(at(3, "09:00"), night)).toBeNull();
  });
});

describe("a computer that was asleep, or Mini closed", () => {
  it("gives the pages a while to be looked at again, then sends one summary", () => {
    const p = person();
    p.set(at(2, "12:00"), page("one"));
    p.run(at(3, "11:00"));
    p.set(at(3, "11:08"), page("one"), page("two", { at: at(3, "11:08") }));
    expect(p.sent).toEqual([]);
    p.until(at(3, "20:00"));
    expect(p.sent).toEqual([{ at: at(3, "11:00") + GATHER_MS, kind: "summary", pages: ["two", "one"] }]);
  });
  it("makes one summary of several missed days", () => {
    const p = person();
    p.set(at(2, "12:00"), page("one"));
    p.run(at(8, "14:00"));
    p.until(at(8, "23:00"));
    expect(p.sent).toHaveLength(1);
  });
  it("leaves a late one out when the next is near", () => {
    const p = person();
    p.set(at(2, "12:00"), page("one"));
    p.run(at(4, "08:10"));
    p.until(at(4, "12:00"));
    expect(p.sent.map((s) => s.at)).toEqual([at(4, "09:00")]);
  });
  it("stays silent when it wakes at night", () => {
    const p = person();
    p.set(at(2, "12:00"), page("one"));
    p.run(at(3, "23:00"));
    p.until(at(4, "08:59"));
    expect(p.sent).toEqual([]);
    p.until(at(4, "09:00"));
    expect(p.sent).toHaveLength(1);
  });
  it("sends nothing late when there is nothing new", () => {
    const p = person();
    p.run(at(6, "14:00"));
    p.until(at(6, "23:00"));
    expect(p.sent).toEqual([]);
  });
});

describe("what is kept", () => {
  it("counts a notice as sent before it goes, so a second run says nothing", () => {
    const pages = [page("one", { rightAway: true })], now = at(2, "12:00"), first = plan(pages, nothingTold(now), DEFAULT_PREFS, now, OFF);
    expect(first.send?.pages).toHaveLength(1);
    expect(plan(pages, first.told, DEFAULT_PREFS, now, OFF).send).toBeNull();
  });
  it("starts at once with nothing when it can not be read", () => {
    const now = at(2, "12:00");
    for (const raw of [undefined, null, 3, "x", { v: 2 }, { v: 1 }, { v: 1, slot: "no", pages: [] }]) {
      expect(plan([page("one")], readTold(raw, now), DEFAULT_PREFS, now, OFF).send).toBeNull();
    }
  });
  it("is not silenced by a clock that ran ahead", () => {
    const now = at(2, "12:00"), ahead = readTold({ v: 1, pages: {}, alertAt: at(20, "12:00"), slot: at(20, "09:00") }, now);
    expect([ahead.alertAt, ahead.slot]).toEqual([now, now]);
  });
  it("needs no waking without a watch", () => expect(plan([], nothingTold(at(2, "12:00")), DEFAULT_PREFS, at(2, "12:00"), OFF, false).wakeAt).toBeNull());
  it("reads the settings, with the defaults for what is not a time", () => {
    expect(readPrefs(undefined)).toEqual(DEFAULT_PREFS);
    expect(readPrefs({ updatesSummaryAt: "7:00", updatesQuietFrom: "21:30" })).toEqual({ summaryAt: "09:00", quiet: { from: "21:30", to: "08:00" } });
    expect(readPrefs({ updatesSummary: false, updatesQuiet: false })).toEqual({ summaryAt: null, quiet: null });
  });
  it("orders what is new by when it changed", () => {
    expect(news([page("old", { at: 1 }), page("same", { now: "a" }), page("new", { at: 2 })], nothingTold(0)).map((c) => c.watch)).toEqual(["new", "old"]);
  });
});

describe("the words", () => {
  const say = (...pages: PageChange[]) => noticeText({ kind: "summary", pages });
  it("says what is new for one page", () => {
    expect(say(page("one", { title: "Flight to Goa", says: "Flight to Goa now says “₹4,200”." }))).toBe("Flight to Goa now says “₹4,200”.");
    expect(say(page("one", { title: " " }))).toBe("one.example changed.");
  });
  it("counts and names several, and never says 1 more", () => {
    const titled = (...names: string[]) => names.map((title) => page(title, { title, says: "private words" }));
    expect(say(...titled("A", "B"))).toBe("2 pages you watch changed: A and B.");
    expect(say(...titled("A", "B", "C"))).toBe("3 pages you watch changed: A, B and C.");
    expect(say(...titled("A", "B", "C", "D"))).toBe("4 pages you watch changed: A, B and 2 more.");
    expect(say(...titled("A", "B", "C", "D", "E", "F"))).toBe("6 pages you watch changed: A, B, C and 3 more.");
  });
  it("cuts a long name and keeps it on one line", () => {
    const text = say(page("one", { title: "A very long page title that goes on and on\nand on" }));
    expect(text).not.toContain("\n");
    expect([...text].length).toBeLessThanOrEqual(50);
  });
});

it("keeps a long mark as a short one, and knows words that were told of before marks were short", () => {
  const long = "The hall opens on Saturday, with the north side for families. ".repeat(4);
  expect(markOf("Open")).toBe("Open");
  expect(markOf(long).length).toBeLessThan(40);
  expect(markOf(long)).toBe(markOf(`${long}`));
  expect(new Set([long, `${long} `, long.replace("north", "south"), long.replace("hall", "hell")].map(markOf)).size).toBe(4);
  expect(markOf(markOf(long))).toBe(markOf(long));
  const c = page("a", { now: markOf(long) }), before = readTold({ v: 1, pages: { a: [{ now: long, at: c.seenAt + MIN }] }, alertAt: 0, slot: 1 }, at(3, "12:00"));
  expect(news([c], before)).toEqual([]);
});
