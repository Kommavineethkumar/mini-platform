import { afterEach, describe, expect, it } from "vitest";
import {
  awayDays, awayFor, awayToday, awayWords, beginOf, changeWords, dayIn, dutiesNow, dutiesProblem, dutyId, fromNow, handOver, isZone, leftOver, newDuty, newTurns, onlyOne, sameDuty, startFor, thenWords, turnFrom, turnsId, turnsNow, untilWords, weekdayOf, workdayFrom,
  type DutyFields, type Every, type Handed, type Person,
} from "../src/core/duties";
import { dayNumber } from "../src/core/dates";

const TZ = process.env.TZ;
afterEach(() => { if (TZ === undefined) delete process.env.TZ; else process.env.TZ = TZ; });
const p = (name: string): Person => ({ id: name.toLowerCase(), name }), A = p("Asha"), B = p("Ben"), C = p("Cleo"), D = p("Dan");
const duty = (o: Partial<DutyFields> = {}): DutyFields => ({ title: "Support", people: [A, B, C], every: "week", start: "2026-01-05", zone: "UTC", ...o }); // a Monday
const at = (s: string) => Date.parse(`${s}Z`);
const who = (d: DutyFields, when: string, turns: Record<string, Handed> = {}) => { const t = turnsNow(d, turns, at(when)); return `${t.turn.who.name}${t.on ? "" : "?"} ${t.until}${t.after ? ` ${t.after.who.name} ${t.after.start}` : ""}`; };
const row = (id: string, value: unknown, o: object = {}) => ({ id, value, seq: 1, by: "asha", at: at("2026-01-05T09:00"), ...o });
const words = (d: DutyFields, when: string, me?: string, turns: Record<string, Handed> = {}) => { const [x] = dutiesNow([row(dutyId("a"), newDuty(d, "Asha")), row(turnsId("a"), newTurns(turns, "Asha"))], at(when)); return x ? [untilWords(x, at(when)), thenWords(x, me, at(when))] : []; };

describe("whose turn it is", () => {
  it("goes round by the week, by two weeks, and by workdays", () => {
    expect([who(duty(), "2026-01-05T00:00"), who(duty(), "2026-01-11T23:59"), who(duty(), "2026-01-12T00:00"), who(duty(), "2026-01-26T12:00")]).toEqual(["Asha 2026-01-12 Ben 2026-01-12", "Asha 2026-01-12 Ben 2026-01-12", "Ben 2026-01-19 Cleo 2026-01-19", "Asha 2026-02-02 Ben 2026-02-02"]);
    const two = duty({ every: "2weeks" });
    expect([who(two, "2026-01-18T12:00"), who(two, "2026-01-19T12:00")]).toEqual(["Asha 2026-01-19 Ben 2026-01-19", "Ben 2026-02-02 Cleo 2026-02-02"]);
    const day = duty({ every: "day" });
    expect(["05", "06", "07", "08", "09", "10", "11", "12"].map((d) => who(day, `2026-01-${d}T12:00`))).toEqual([
      "Asha 2026-01-06 Ben 2026-01-06", "Ben 2026-01-07 Cleo 2026-01-07", "Cleo 2026-01-08 Asha 2026-01-08", "Asha 2026-01-09 Ben 2026-01-09",
      "Ben 2026-01-10 Cleo 2026-01-12", "Cleo? 2026-01-13 Asha 2026-01-13", "Cleo? 2026-01-13 Asha 2026-01-13", "Cleo 2026-01-13 Asha 2026-01-13",
    ]);
  });
  it("goes on for years, and from a start that lies ahead or on a weekend", () => {
    // A year of workdays: nobody is skipped and nobody comes twice in a row.
    const day = duty({ every: "day", start: "2026-01-03" }); // a Saturday: the Monday after it
    let last = "";
    for (let n = dayNumber("2026-01-05") ?? 0, i = 0; i < 370; n++) {
      if (workdayFrom(n) !== n) continue;
      const t = turnsNow(day, {}, n * 86_400_000 + 1);
      expect([t.on, t.turn.who.name]).toEqual([true, ["Asha", "Ben", "Cleo"][i % 3]]); expect(t.turn.who.name).not.toBe(last);
      last = t.turn.who.name; i++;
    }
    expect(who(duty({ start: "2026-02-02" }), "2026-01-27T12:00")).toBe("Cleo 2026-02-02 Asha 2026-02-02");
  });
  it("one person alone has it, and nobody comes then", () => {
    expect(words(duty({ people: [A] }), "2026-01-06T12:00")).toEqual(["", ""]);
  });
  it("starts a new duty with the turn that would be running", () => {
    const thu = dayNumber("2026-01-08") ?? 0;
    expect([startFor("week", 1, thu), startFor("week", 4, thu), startFor("2weeks", 5, thu), startFor("day", 1, thu), startFor("day", 1, thu + 2)]).toEqual(["2026-01-05", "2026-01-08", "2026-01-02", "2026-01-08", "2026-01-12"]);
    expect(weekdayOf(thu)).toBe(4);
  });
});

describe("one moment, one person", () => {
  it("changes at midnight in the duty's own zone, and says so in the reader's time", () => {
    const d = duty({ zone: "Europe/Berlin" }), change = beginOf("Europe/Berlin", "2026-01-12");
    expect(new Date(change).toISOString()).toBe("2026-01-11T23:00:00.000Z");
    for (const tz of ["Asia/Kolkata", "America/New_York", "Europe/Berlin"]) {
      process.env.TZ = tz;
      expect([turnsNow(d, {}, change - 1).turn.who.name, turnsNow(d, {}, change).turn.who.name]).toEqual(["Asha", "Ben"]);
    }
    const say = (tz: string, now: string) => { process.env.TZ = tz; return changeWords("Europe/Berlin", "2026-01-12", at(now)).replace(/\u202f/g, " "); };
    expect(say("Europe/Berlin", "2026-01-08T12:00")).toBe("Monday");
    expect(say("Asia/Kolkata", "2026-01-08T12:00")).toBe("Monday 4:30 AM your time");
    expect(say("America/New_York", "2026-01-11T17:00")).toBe("6:00 PM your time");
    expect(say("Asia/Kolkata", "2026-01-11T12:00")).toBe("tomorrow 4:30 AM your time");
  });
  it("a clock change makes a turn no shorter or longer in days, and a day that begins at one o'clock still begins", () => {
    // Berlin goes to summer time on 29 March 2026; the turn still changes at its own midnight.
    const d = duty({ zone: "Europe/Berlin", start: "2026-03-23" });
    expect(new Date(beginOf("Europe/Berlin", "2026-03-30")).toISOString()).toBe("2026-03-29T22:00:00.000Z");
    expect([turnsNow(d, {}, at("2026-03-29T21:59")).turn.who.name, turnsNow(d, {}, at("2026-03-29T22:00")).turn.who.name]).toEqual(["Asha", "Ben"]);
    // In Beirut clocks change at midnight: 29 March 2026 has no 0:00.
    const b = beginOf("Asia/Beirut", "2026-03-29");
    expect([dayIn("Asia/Beirut", b), dayIn("Asia/Beirut", b - 1)]).toEqual([dayNumber("2026-03-29"), (dayNumber("2026-03-29") ?? 0) - 1]);
    process.env.TZ = "Asia/Beirut";
    expect(changeWords("Asia/Beirut", "2026-03-29", at("2026-03-26T12:00"))).toBe("Sunday");
  });
  it("words: until a day, today, tomorrow, a date further on, and from Monday on a weekend", () => {
    process.env.TZ = "UTC";
    expect(words(duty(), "2026-01-08T12:00")).toEqual(["until Monday", "then Ben"]);
    expect(words(duty(), "2026-01-11T12:00", "ben")).toEqual(["until tomorrow", "then you"]);
    expect(words(duty(), "2026-01-05T12:00")[0]).toMatch(/^until \D*12/);
    const day = duty({ every: "day" });
    expect([words(day, "2026-01-05T12:00"), words(day, "2026-01-09T12:00"), words(day, "2026-01-10T12:00")]).toEqual([["today", "then Ben"], ["today", "then Cleo on Monday"], ["from Monday", "then Asha"]]);
  });
});

describe("a turn that was handed over", () => {
  const ben: Record<string, Handed> = { "2026-01-05": handOver(B, "week") };
  it("is that person's for its days only, and says for whom", () => {
    const t = turnsNow(duty(), { "2026-01-05": handOver(D, "week") }, at("2026-01-06T12:00"));
    expect([t.turn.who.name, t.turn.by.name, t.turn.handed, t.after?.who.name]).toEqual(["Dan", "Asha", true, "Ben"]);
    // Ben has Asha's turn and then his own: he is done when Cleo's begins.
    expect(who(duty(), "2026-01-06T12:00", ben)).toBe("Ben 2026-01-19 Cleo 2026-01-19");
    expect(who(duty(), "2026-01-27T12:00", ben)).toBe("Asha 2026-02-02 Ben 2026-02-02");
  });
  it("stays on its day when the order changes, and ends when turns change on other days", () => {
    const turns = { "2026-01-12": handOver(D, "week") };
    expect(turnFrom(duty({ people: [A, C, B] }), turns, "2026-01-12")).toMatchObject({ who: { name: "Dan" }, by: { name: "Cleo" } });
    expect(turnFrom(duty({ start: "2026-01-07" }), turns, "2026-01-12")).toBeNull();
    expect(turnsNow(duty({ every: "day" }), turns, at("2026-01-12T12:00")).turn.handed).toBe(false);
  });
});

describe("changing the order", () => {
  const now = at("2026-01-14T12:00"); // Ben's week
  it("is written from the turn that is running, so nobody's turn jumps", () => {
    const from = fromNow(duty(), now);
    expect([from.start, from.people.map((x) => x.name)]).toEqual(["2026-01-12", ["Ben", "Cleo", "Asha"]]);
    expect(sameDuty(duty(), from)).toBe(true);
    const longer = { ...from, people: [...from.people, D] };
    expect(sameDuty(duty(), longer)).toBe(false);
    expect(who(longer, "2026-01-14T12:00")).toBe("Ben 2026-01-19 Cleo 2026-01-19");
  });
  it("somebody taken out in the middle of their turn passes it to the next", () => {
    const from = fromNow(duty(), now);
    expect(who({ ...from, people: from.people.slice(1) }, "2026-01-14T12:00")).toBe("Cleo 2026-01-19 Asha 2026-01-19");
  });
  it("two weeks keep their pace", () => {
    const d = duty({ every: "2weeks" as Every });
    expect(sameDuty(d, fromNow(d, at("2026-01-30T12:00")))).toBe(true);
    expect(sameDuty(d, { ...d, start: "2026-01-12" })).toBe(false);
  });
});

describe("the room", () => {
  it("refuses what is no duty", () => {
    expect([dutiesProblem("duty.a", newDuty(duty(), "Asha")), dutiesProblem("turns.a", newTurns({ "2026-01-05": handOver(B, "week") }, "Asha"))]).toEqual([null, null]);
    for (const bad of [{ people: [] }, { people: [A, A] }, { every: "month" }, { start: "2026-02-30" }, { zone: "Mars/Base" }, { title: " " }]) expect(dutiesProblem("duty.a", { ...newDuty(duty(), "Asha"), ...bad })).not.toBeNull();
    expect([dutiesProblem("x", {}), dutiesProblem("turns.a", { turns: { nope: handOver(B, "week") } }), dutiesProblem("turns.a", { turns: { "2026-01-05": { to: { id: "" }, every: "week" } } }), isZone("")]).toEqual(["not a duty", "not turns", "not turns", false]);
    expect(dutiesNow([row("duty.a", { title: "x" })], at("2026-01-05T12:00"))).toEqual([]);
  });
  it("clears hand-overs that are over and what a removed duty left, not what still counts", () => {
    const d = row("duty.a", newDuty(duty(), "Asha")), t = row("turns.a", newTurns({ "2026-01-05": handOver(B, "week") }, "Asha"));
    expect(leftOver([d, t], at("2026-01-20T12:00"))).toEqual([]);
    expect(leftOver([d, t], at("2026-01-24T12:00"))).toEqual([t]);
    // One that was just written, empty after an Undo say, is not taken from under the next press.
    expect(leftOver([d, row("turns.a", newTurns({}, "Asha"), { at: at("2026-01-23T12:00") })], at("2026-01-24T12:00"))).toEqual([]);
    expect([leftOver([t], at("2026-01-06T12:00")), leftOver([t], at("2026-01-09T12:00"))]).toEqual([[], [t]]);
  });
});

describe("who is away", () => {
  const now = at("2026-01-09T12:00"); // a Friday
  const a = (person: string, from: string, to: string, o: object = {}) => ({ person, from, to, ...o });
  it("reads who is away today, until the first workday after", () => {
    process.env.TZ = "UTC";
    const all = awayToday({ events: [], away: [a("Rico", "2026-01-07", "2026-01-11", { cover: "Sam" }), a("Dana", "2026-01-09", "2026-01-09"), a("Late", "2026-01-10", "2026-01-12"), a("Me", "2026-01-01", "2026-01-14", { yours: true })] }, now);
    expect(awayWords(all)).toBe("you until Thursday; Rico until Monday, Sam covers; Dana until Monday");
    expect(awayWords(awayToday({ away: [a("Dana", "2026-01-08", "2026-01-08")] }, at("2026-01-08T12:00")))).toBe("Dana today");
    expect(awayWords([...all, ...all])).toMatch(/; and 3 more$/);
  });
  it("takes nothing from an older Schedule, a private answer or bad data", () => {
    const one = [a("Rico", "2026-01-07", "2026-01-11")];
    for (const out of [null, {}, { events: [] }, { away: "x" }, { away: one, private: true }, { away: one, problem: "locked" }, { away: [null, 3, a("", "2026-01-07", "2026-01-11"), a("X", "soon", "2026-01-11"), { person: "Y" }] }]) expect(awayToday(out, now)).toEqual([]);
  });
  it("a name counts for somebody only while it can be nobody else", () => {
    const away = awayDays({ away: [a("asha", "2026-01-07", "2026-01-11"), a("Ben", "2026-01-07", "2026-01-11", { yours: true })] }), team = [A, B, C];
    expect(awayFor(A, away, "ben", team, []).map((x) => x.name)).toEqual(["asha"]);
    expect(awayFor(A, away, "ben", null, [A])).toEqual([]); // the team is not known: there may be another Asha
    expect(awayFor(A, away, "ben", [...team, { id: "asha2", name: "Asha" }], [])).toEqual([]);
    expect(awayFor(A, [...away, ...away.filter((x) => !x.yours)], "ben", team, [])).toEqual([]);
    expect([awayFor(B, away, "ben", null, []).map((x) => x.yours), awayFor(B, away, "cleo", team, [])]).toEqual([[true], []]);
    expect(onlyOne("Cleo", team, [], undefined)?.id).toBe("cleo");
  });
});
