// Days away: whose they are, which days they cover, and what is said of them.
import { describe, expect, it } from "vitest";
import { awayAt, awayId, awayOn, awayProblem, awayRuns, awaySaid, awaySpans, awayThen, draftProblems, readAway, runSaid, spanAlone, staleAway, awayValue, type AwayEntry, type AwayValue } from "../src/away";
import { clashSaid, goesBy, timesThatSuit } from "../src/findTime";
import { weekDays, type Person, type Stored } from "../src/model";
import { inTheWay } from "../src/whichTime";

// Wednesday 7 February 2024, nine in the morning.
const on = (d: number, h = 0, m = 0) => new Date(2024, 1, d, h, m).getTime();
const day = (d: number) => `2024-02-${String(d).padStart(2, "0")}`;
const now = on(7, 9), week = weekDays(now);
const me: Person = { id: "u1", name: "Rico" }, asha: Person = { id: "u2", name: "Asha" }, ben: Person = { id: "u3", name: "Ben" }, sam: Person = { id: "u4", name: "Sam" };
let made = 0;
const entry = (p: Person, from: number, to: number, o: Partial<AwayValue> = {}, e: Partial<AwayEntry> = {}): AwayEntry =>
  ({ id: awayId(`k${++made}`, p.id), by: p.id, seq: made, value: { from: day(from), to: day(to), name: p.name, ...o }, ...e });
const read = (...entries: AwayEntry[]) => readAway(entries, { me, names: new Map() });
const said = (...entries: AwayEntry[]) => awayRuns(read(...entries), week).map((r) => `${r.at}+${r.span} ${runSaid(r, me)}`);

describe("whose it is", () => {
  it("takes the person the Portal recorded, never the one that is written, and drops what is not valid", () => {
    expect(read(entry(asha, 5, 6), entry(asha, 7, 8, {}, { by: "u3" })).map((a) => a.person.id)).toEqual(["u2"]);
    expect(read(entry(asha, 5, 6, { name: "Ben" }), { id: "x~u2", by: "u2", value: { from: "2024-02-31", to: day(6), name: "Asha" } }).map((a) => a.person.name)).toEqual(["Ben"]);
    // What the others here know them as comes first.
    expect(readAway([entry(asha, 5, 6, { name: "Ben" })], { me, names: new Map([["u2", "Asha"]]) })[0]?.person.name).toBe("Asha");
  });
  it("refuses days that are no dates, run backwards or never end, and words past their length", () => {
    const base = { from: day(5), to: day(6), name: "Asha" };
    expect(awayProblem(base)).toBeNull();
    for (const bad of [null, {}, { ...base, to: day(4) }, { ...base, from: "5 Feb" }, { ...base, to: "2025-02-07" }, { ...base, words: "x".repeat(81) }, { ...base, cover: "Sam" }, { ...base, name: 3 }]) expect(awayProblem(bad)).not.toBeNull();
    expect(awayProblem({ ...base, to: "2025-02-04" })).toBeNull();
  });
  it("shows nobody who has left, and says to the person themselves that who covers has", () => {
    const left = (id: string) => id === "u4";
    const all = readAway([entry(sam, 5, 6, { team: true }), entry(asha, 5, 6, { cover: { ...sam, team: true } }), entry(ben, 5, 6, { cover: sam })], { me, names: new Map(), left });
    expect(all.map((a) => [a.person.name, a.cover?.name ?? null, a.coverLeft]).sort()).toEqual([["Asha", null, "Sam"], ["Ben", "Sam", null]]);
  });
  it("nobody covers for themselves, and hidden characters do not get through", () => {
    const [a] = read(entry(asha, 5, 6, { cover: asha, words: "Back\non  Monday" }));
    expect([a?.cover, a?.words]).toEqual([null, "Back on Monday"]);
  });
});

describe("the line over the days", () => {
  it("spans the days it is about, first and last included, cut to what is shown", () => {
    expect(said(entry(asha, 6, 8, { cover: sam }))).toEqual(["1+3 Asha away, Sam covers"]);
    expect(said(entry(asha, 1, 5), entry(ben, 11, 20))).toEqual(["0+1 Asha away", "6+1 Ben away"]);
    expect(said(entry(asha, 1, 4), entry(ben, 12, 20))).toEqual([]);
  });
  it("names one or two, and counts more", () => {
    expect(said(entry(asha, 5, 9), entry(ben, 7, 7))).toEqual(["0+2 Asha away", "2+1 Asha and Ben away", "3+2 Asha away"]);
    expect(said(entry(asha, 5, 9), entry(ben, 5, 9), entry(me, 5, 9))).toEqual(["0+5 3 away"]);
    expect(said(entry(asha, 5, 5), entry(me, 5, 5))).toEqual(["0+1 You and Asha away"]);
  });
  it("speaks to whoever is away or covers", () => {
    expect(said(entry(me, 5, 6, { cover: sam }))).toEqual(["0+2 You are away, Sam covers"]);
    expect(said(entry(asha, 5, 6, { cover: me }))).toEqual(["0+2 Asha away, you cover"]);
  });
  it("does not say that somebody covers on the days they are away themselves", () => {
    const entries = [entry(asha, 5, 9, { cover: sam }), entry(sam, 7, 7)];
    expect(said(...entries)).toEqual(["0+2 Asha away, Sam covers", "2+1 Asha and Sam away", "3+2 Asha away, Sam covers"]);
    expect(awayThen(read(...entries), [asha], { start: on(7, 10), end: on(7, 11) }).map((w) => awaySaid(w, me, now))).toEqual(["Asha is away from Mon, Feb 5 to Fri, Feb 9. Sam covers, but is away too."]);
  });
  it("counts a person with two for one day once, by what was written last", () => {
    const old = entry(asha, 5, 9, { cover: ben }), late = entry(asha, 7, 8, { cover: sam });
    expect(said(late, old)).toEqual(["0+2 Asha away, Ben covers", "2+2 Asha away, Sam covers", "4+1 Asha away, Ben covers"]);
    // What this device has not sent yet is newer than anything that was.
    expect(awayOn(read(late, { ...old, pending: true }), day(7))[0]?.cover?.name).toBe("Ben");
  });
});

describe("the days of an event", () => {
  const all = read(entry(asha, 6, 8), entry(ben, 8, 8), entry(me, 9, 9));
  it("is any day it touches, not the one that begins as it ends", () => {
    const who = (start: number, end: number) => awayThen(all, [me, asha, ben], { start, end }).map((w) => w.away.person.name);
    expect(who(on(5, 10), on(5, 11))).toEqual([]);
    expect(who(on(5, 23), on(6))).toEqual([]);
    expect(who(on(5, 23), on(6, 1))).toEqual(["Asha"]);
    expect(who(on(8, 9), on(9, 9))).toEqual(["Rico", "Asha", "Ben"]);
    expect(awayAt(all, asha, on(8, 23, 59))?.to).toBe(day(8));
    expect(awayAt(all, asha, on(9))).toBeNull();
  });
  it("knows somebody whose name was typed", () => { expect(awayAt(all, { id: "name:asha", name: "Asha" }, on(7))).not.toBeNull(); });
  it("is in the way of asking which time suits, once for each person, before what else is", () => {
    const stored: Stored[] = [{ id: "a", private: false, readOnly: false, value: { title: "Review", kind: "meeting", start: on(8, 10), end: on(8, 11), host: asha, attendees: [me] } }];
    const clashes = inTheWay({ stored, people: [me, asha], me, span: { start: on(8, 10), end: on(8, 11) }, shared: [], away: all });
    expect(clashes.map((c) => clashSaid(c, me))).toEqual(["Asha is away then", "You are busy then: Review"]);
  });
  it("leaves these days out of the times that are offered, on days with a change of clocks too", () => {
    const times = timesThatSuit({ occurrences: [], away: all, people: [me, asha], me, length: 3_600_000, fromDay: on(7), now });
    expect(times[0]?.start).toBeGreaterThanOrEqual(on(12));
    expect(awaySpans(all, [asha])).toEqual([{ start: on(6), end: on(9) }]);
    expect(goesBy({ onlyMe: true, offline: false, unknown: [], away: true })).toContain("Goes by the events on this schedule, your own Only me events and the days people said they are away.");
    const march = readAway([{ id: "k~u2", by: "u2", value: { from: "2024-03-10", to: "2024-03-10", name: "Asha" } }], { me, names: new Map() });
    expect(awaySpans(march, [asha])).toEqual([{ start: new Date(2024, 2, 10).getTime(), end: new Date(2024, 2, 11).getTime() }]);
  });
});

describe("what a person may say", () => {
  const ask = (from: string, to: string, o: Partial<Parameters<typeof draftProblems>[1]> & { words?: string } = {}) => draftProblems({ from, to, cover: "", words: o.words ?? "" }, { now, others: [], covers: [], me, ...o });
  it("takes today and later, first day before last, no longer than a year", () => {
    expect(ask(day(7), day(7))).toEqual({});
    expect(ask(day(6), day(8)).from).toBe("Choose today or a later day.");
    expect(ask(day(9), day(8)).to).toBe("The last day is before the first day.");
    expect(ask("", "")).toEqual({ from: "Choose the first day.", to: "Choose the last day." });
    expect(ask("2026-01-01", "2026-01-02").from).toBe("Choose a day within a year.");
    expect(ask(day(7), "2025-02-07").to).toBe("Choose a last day within a year of the first.");
  });
  it("lets one that has begun end sooner, also before today, but not begin another day", () => {
    expect(ask(day(5), day(6), { began: day(5) })).toEqual({});
    expect(ask(day(5), day(4), { began: day(5) }).to).toBe("The last day is before the first day.");
  });
  it("sends days that lap over an earlier stretch to that one, and takes days that only touch it", () => {
    const others = read(entry(me, 12, 14));
    expect(ask(day(9), day(12), { others }).from).toBe("You already said you are away from Mon, Feb 12 to Wed, Feb 14. Change that one instead.");
    expect(ask(day(9), day(11), { others })).toEqual({});
  });
  it("one other person covers, in words that fit", () => {
    expect(ask(day(7), day(7), { covers: [asha, ben] }).cover).toBe("Name one person.");
    expect(ask(day(7), day(7), { covers: [me] }).cover).toBe("Name somebody other than yourself.");
    expect(ask(day(7), day(7), { words: "x".repeat(81) }).words).toBe("Keep it under 80 characters.");
  });
  it("writes the days, the name, and only what was filled in", () => {
    const o = { name: "Rico", me: "u1", team: new Set(["u1", "u4"]) };
    expect(awayValue({ from: day(7), to: day(8), cover: "", words: "  " }, { ...o, cover: undefined, team: null })).toEqual({ from: day(7), to: day(8), name: "Rico" });
    expect(awayValue({ from: day(7), to: day(8), cover: "Sam", words: " Back  soon " }, { ...o, cover: sam })).toEqual({ from: day(7), to: day(8), name: "Rico", team: true, words: "Back soon", cover: { ...sam, team: true } });
  });
});

it("prunes only this person's own, a month after they were over", () => {
  const gone = entry(me, 1, 2, { from: "2024-01-01", to: "2024-01-07" }), kept = entry(me, 1, 2, { from: "2024-01-01", to: "2024-01-08" });
  expect(staleAway([gone, kept, entry(asha, 1, 2, { from: "2024-01-01", to: "2024-01-02" }), { ...gone, id: "p~u1", pending: true }], "u1", now)).toEqual([gone.id]);
});

it("says the year when it is another one", () => {
  expect(spanAlone({ from: day(5), to: day(5) }, now)).toBe("Mon, Feb 5");
  expect(spanAlone({ from: "2024-12-30", to: "2025-01-02" }, now)).toBe("Mon, Dec 30 to Thu, Jan 2, 2025");
});
