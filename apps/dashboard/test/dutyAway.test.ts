import { describe, expect, it } from "vitest";
import { DUTIES_LAST_KEY, awayDays, coverFor, daysId, dutiesNow, dutiesProblem, dutyId, handOver, leftOver, newDays, newDuty, newTurns, thenWords, turnsId, untilWords, type Cover, type Duty, type DutyFields, type Handed, type Person } from "../src/core/duties";
import { teamForAgent } from "../src/core/teamForAgent";
import { coveredAhead, coveredWords, daysWords, gapIn, gapWords, helperFor } from "../src/core/dutyAway";
import { allSeen, dutyThings, firstLook, missed, onScreen, placeOf, readNow } from "../src/core/sinceLooked";

const p = (name: string): Person => ({ id: name.toLowerCase(), name }), A = p("Asha"), B = p("Ben"), C = p("Cleo"), S = p("Sam"), team = [A, B, C, S];
const at = (day: string, h = 12) => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8)), h).getTime();
const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone, WED = at("2026-01-14"); // Asha has the week of Monday the 12th
let seq = 0;
const row = (id: string, value: unknown, by = "ben", when = at("2026-01-13")) => ({ id, value, seq: ++seq, by, at: when });
const rows = (o: Partial<DutyFields> = {}, days: Record<string, Cover> = {}, turns: Record<string, Handed> = {}, by = "ben") => [
  row(dutyId("a"), newDuty({ title: "Support", people: [A, B, C], every: "week", start: "2026-01-12", zone: HERE, ...o }, "Ben"), "ben", at("2026-01-02")), row(daysId("a"), newDays(days, "Ben"), by), row(turnsId("a"), newTurns(turns, "Ben")),
];
const duty = (now: number, ...x: Parameters<typeof rows>): Duty => { const d = dutiesNow(rows(...x), now)[0]; if (!d) throw new Error("no duty"); return d; };
const days = (to: Person, ...d: string[]) => Object.fromEntries(d.map((x) => [`2026-01-${x}`, coverFor(to, "asha")]));
const away = (...all: [string, string, string, string?][]) => { const list = awayDays({ away: all.map(([person, from, to, cover]) => ({ person, from: `2026-01-${from}`, to: `2026-01-${to}`, ...(cover ? { cover } : {}) })) }); return (who: Person) => list.filter((a) => a.name === who.name); };
const line = (d: Duty, now: number, me?: string) => `${d.has.who.name}${d.has.handed ? ` for ${d.has.by.name}` : ""} ${untilWords(d, now)}, ${thenWords(d, me, now)}`;
const help = (isAway: ReturnType<typeof away>, left = (_: Person) => false) => ({ away: isAway, left, team, known: [] });

describe("days that somebody covers", () => {
  const two = days(B, "15", "16");
  it("the line follows the days, and the turn goes back by itself", () => {
    const on = (d: string, o = two) => { const now = at(`2026-01-${d}`); return line(duty(now, {}, o), now); };
    expect([on("14"), on("15"), on("16"), on("17")]).toEqual(["Asha until Monday, then Ben", "Ben for Asha until Saturday, then Asha", "Ben for Asha until tomorrow, then Asha", "Asha until Monday, then Ben"]);
    // To the end of the week, and the next one is his own.
    expect(on("16", days(B, "15", "16", "17", "18"))).toMatch(/^Ben for Asha until .*26.*, then Cleo$/);
    expect(on("16", { ...days(B, "16"), ...days(C, "17", "18") })).toBe("Ben for Asha until tomorrow, then Cleo");
  });
  it("counts only while that person has the turn: handed over whole, it is whole, and given back the days are covered again", () => {
    expect(line(duty(at("2026-01-15"), {}, two, { "2026-01-12": handOver(C, "week") }), at("2026-01-15"))).toBe("Cleo for Asha until Monday, then Ben");
    expect(duty(at("2026-01-15"), { people: [C, A, B] }, two).covered).toEqual([]);
  });
  it("is told on the line, but not twice, and what is over is not told", () => {
    const said = (d: string, me?: string) => { const now = at(`2026-01-${d}`), x = duty(now, {}, days(B, "14", "16", "17", "18")); return coveredAhead(x, now).map((c) => coveredWords(x, c, me, now)); };
    expect(said("13")).toEqual(["Ben covers tomorrow and from Friday to Sunday."]);
    expect([said("14", "asha"), said("16", "ben"), said("15", "ben")]).toEqual([["Ben covers for you from Friday to Sunday."], [], ["You cover from tomorrow to Sunday."]]);
  });
  it("Chat is told who has it today, for whom, and the days to come", () => {
    const of = (d: string) => teamForAgent({ [DUTIES_LAST_KEY]: { v: 1, scope: "workspace:w", me: "asha", at: at(`2026-01-${d}`), place: "Studio", rows: rows({}, two) } }, at(`2026-01-${d}`)).duties;
    expect(of("14")).toEqual([{ title: "Support", who: "you", yours: true, covered: [{ who: "Ben", days: ["2026-01-15", "2026-01-16"] }], until: "2026-01-19", next: "Ben" }]);
    expect(of("15")).toEqual([{ title: "Support", who: "Ben", yours: false, for: "you", until: "2026-01-17", next: "you" }]);
  });
  it("refuses what is no cover, and clears what is long over or left behind", () => {
    const problem = (v: unknown) => dutiesProblem(daysId("a"), v);
    expect([problem(newDays(two, "Ben")), problem({ days: { "2026-01-15": { to: B } } }), problem({ days: { soon: coverFor(B, "asha") } }), problem({ days: [] })]).toEqual([null, "not days", "not days", "not days"]);
    const old = rows({}, two), ids = (now: string) => leftOver(old, at(now)).map((e) => e.id).filter((id) => id.startsWith("days."));
    expect([ids("2026-02-10"), ids("2026-03-10")]).toEqual([[], ["days.a"]]);
    expect(leftOver(old.slice(1), WED + 5 * 86_400_000).map((e) => e.id)).toContain("days.a");
  });
});

describe("days nobody has", () => {
  it("only the days that are missing, or the turn when nothing else is left of it", () => {
    const d = duty(WED), gap = (...a: Parameters<typeof away>) => { const g = gapIn(d, d.turn, away(...a), WED); return g && [g.whole, g.days.map((x) => x.slice(8)).join(" "), gapWords(g, "ben", WED)]; };
    expect(gap(["Asha", "15", "16"])).toEqual([false, "15 16", "Asha is away tomorrow and Friday."]);
    expect(gap(["Asha", "14", "14"])).toEqual([false, "14", "Asha is away today."]);
    expect(gap(["Asha", "14", "16"])).toEqual([true, "14 15 16", "Asha is away until Monday."]);
    expect(gap(["Asha", "15", "15"], ["Asha", "17", "20"])).toEqual([false, "15", "Asha is away tomorrow."]); // one stretch after the other
    expect([gap(["Asha", "12", "13"]), gap(["Asha", "19", "20"]), gap(["Ben", "14", "16"])]).toEqual([null, null, null]);
  });
  it("the next turn, and a daily duty", () => {
    const d = duty(WED), g = gapIn(d, d.next, away(["Ben", "19", "20"]), WED);
    expect(g && gapWords(g, "ben", WED)).toBe("You are away Monday and Tuesday, in the next turn.");
    const daily = duty(WED, { every: "day", start: "2026-01-14" }), x = gapIn(daily, daily.next, away(["Ben", "15", "15"]), WED);
    expect(x && [x.whole, gapWords(x, undefined, WED)]).toEqual([true, "Ben is away tomorrow, in the next turn."]);
  });
  it("a day that is covered is missing again once the one who covers is away too", () => {
    const d = duty(WED, {}, days(B, "15", "16")), asha = ["Asha", "15", "16"] as [string, string, string];
    expect(gapIn(d, d.turn, away(asha), WED)).toBeNull();
    expect(gapIn(d, d.turn, away(asha, ["Ben", "16", "18"]), WED)).toMatchObject({ who: { id: "ben" }, days: ["2026-01-16"], whole: false });
  });
  it("suggests exactly whom they named, else whoever comes next and is there", () => {
    const d = duty(WED), of = (list: Parameters<typeof away>, left?: (p: Person) => boolean) => { const isAway = away(...list), g = gapIn(d, d.turn, isAway, WED); return g && helperFor(d, g, help(isAway, left))?.name; };
    expect(of([["Asha", "15", "16", "Sam"]])).toBe("Sam");
    expect(of([["Asha", "15", "16"]])).toBe("Ben");
    expect(of([["Asha", "15", "16", "Rico"], ["Ben", "16", "16"]])).toBe("Cleo");
    expect(of([["Asha", "15", "16"], ["Ben", "16", "16"]], (x) => x.id === "cleo")).toBeUndefined();
  });
  it("says days plainly", () => {
    expect(daysWords(["2026-01-15", "2026-01-16", "2026-01-17", "2026-01-19"], WED)).toBe("from tomorrow to Saturday and Monday");
    expect(daysWords([], WED)).toBe("");
  });
});

describe("since you last looked", () => {
  const look = (me: string, before: ReturnType<typeof rows>, after: ReturnType<typeof rows>, then: number, now: number) => {
    const of = (r: ReturnType<typeof rows>, t: number) => dutyThings(dutiesNow(r, t), r, me, t), l = readNow(firstLook(me, then), "duties", of(before, then));
    const back = readNow(onScreen({ ...l, on: then }, now), "duties", of(after, now)), say = (x: typeof back) => missed(x, "duties", of(after, now)).map((n) => `${n.need ? "! " : ""}${n.who ? `${n.who} ` : ""}${n.did} ${n.title}, ${n.tail}`);
    return [say(back), say(allSeen(back, now, { duties: of(after, now) }))];
  };
  const none = rows(), taken = rows({}, days(B, "15", "16"));
  it("tells the person who was away who covers, also just after, and the one who covers; nobody else, and not who arranged it", () => {
    const now = at("2026-01-14", 15);
    expect(look("asha", none, taken, WED, now)).toEqual([["Ben covers for you: Support, tomorrow and Friday"], []]);
    expect(look("asha", none, taken, WED, at("2026-01-20"))[0]).toEqual([expect.stringMatching(/^Ben covered for you: Support, .*15.* and .*16/)]);
    expect([look("ben", none, taken, WED, now), look("cleo", none, taken, WED, now)]).toEqual([[[], []], [[], []]]);
    expect(look("ben", none, rows({}, days(B, "15", "16"), {}, "cleo"), WED, now)[0]).toEqual(["! You cover for Asha: Support, tomorrow and Friday"]);
  });
  it("on the day itself it is their turn, said once, and it is hers again after", () => {
    expect(look("ben", none, rows({}, days(B, "15", "16"), {}, "cleo"), WED, at("2026-01-15"))[0]).toEqual(["! Your turn: Support, until Saturday"]);
    // She arranged it herself; that the turn is hers again is the calendar's doing.
    const own = rows({}, days(B, "15", "16"), {}, "asha");
    expect(look("asha", own, own, at("2026-01-16"), at("2026-01-17"))[0]).toEqual(["! Your turn: Support, until Monday"]);
    expect(placeOf("a+days")).toBe("a");
  });
});
