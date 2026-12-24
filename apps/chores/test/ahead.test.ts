import { describe, expect, it } from "vitest";
import { aheadText, myTurns, turnParts, turnsAhead, weeksAhead, weekTitle } from "../src/ahead";
import { awayId, doneId, factsId, handId, turnId, type SharedEntry, type SharedValue } from "../src/shared";

const T = "2026-12-24"; // a Thursday
const by = (who: string, id: string, value: SharedValue, at = 1): SharedEntry => ({ id, value, by: who, at });
const chore = (id: string, more: object = {}) => by("asha", factsId(id), { v: 1, name: id, every: 1, unit: "week", log: [], ...more } as SharedValue);
const takes = (id: string, who: string, name: string, more: object = {}) => by(who, turnId(id, who), { name, since: name.length, ...more } as SharedValue);
const did = (id: string, day: string, who: string) => by(who, doneId(id, day, who), { name: who });
const bins = [chore("bins"), takes("bins", "asha", "Asha"), takes("bins", "ben", "Ben"), did("bins", "2026-12-19", "ben")];
const said = (entries: SharedEntry[], id = "bins", until = "2027-01-21") => turnsAhead(entries, id, "asha", T, until).map((t) => `${t.day} ${t.who?.name ?? "-"}`);

describe("who does what in the weeks to come", () => {
  it("goes round among those who take turns, from the day it is next due", () =>
    expect(said(bins)).toEqual(["2026-12-26 Asha", "2027-01-02 Ben", "2027-01-09 Asha", "2027-01-16 Ben"]));
  it("counts what is late, or was never done, as today, once", () => {
    expect(said([chore("bins", { log: ["2026-12-01"] }), takes("bins", "ben", "Ben")])).toEqual(["2026-12-24 Ben", "2026-12-31 Ben", "2027-01-07 Ben", "2027-01-14 Ben"]);
    expect(said([chore("bins", { every: 1, unit: "month" })])).toEqual(["2026-12-24 -"]);
  });
  it("passes over someone for the days they are away, and no longer", () =>
    expect(said([...bins, by("asha", awayId("asha"), { name: "Asha", times: [{ from: "2026-12-25", until: "2027-01-01" }] })])).toEqual(["2026-12-26 Ben", "2027-01-02 Asha", "2027-01-09 Ben", "2027-01-16 Asha"]));
  it("follows a turn that was passed on and a hand that was given, for that one time", () => {
    const passed = bins.map((e) => (e.id === turnId("bins", "asha") ? takes("bins", "asha", "Asha", { to: { id: "ben", name: "Ben", round: "2026-12-19", at: 5 } }) : e));
    expect(said(passed).slice(0, 2)).toEqual(["2026-12-26 Ben", "2027-01-02 Asha"]);
    const helped = [...bins.map((e) => (e.id === turnId("bins", "asha") ? takes("bins", "asha", "Asha", { ask: { round: "2026-12-19" } }) : e)), by("cara", handId("bins", "cara"), { name: "Cara", for: "asha", round: "2026-12-19" })];
    expect(said(helped).slice(0, 3)).toEqual(["2026-12-26 Cara", "2027-01-02 Asha", "2027-01-09 Ben"]);
  });
  it("starts where a chore was put off to, and leaves out months it is not done in", () => {
    expect(said([...bins.slice(1), chore("bins", { putOff: { to: "2026-12-30", from: "2026-12-19" } })])[0]).toBe("2026-12-30 Asha");
    expect(said([chore("bins", { months: [1] }), takes("bins", "ben", "Ben")])[0]).toBe("2027-01-01 Ben");
  });
  it("writes nothing into the list it was given", () => { const was = structuredClone(bins); said(bins); expect(bins).toEqual(was); });
  it("stays quick with a full list of daily chores", () => {
    const many = Array.from({ length: 60 }, (_, i) => `chore${i}`).flatMap((id) => [chore(id, { unit: "day" }), takes(id, "asha", "Asha"), takes(id, "ben", "Ben"), ...Array.from({ length: 16 }, (_, d) => did(id, `2026-12-${String(d + 1).padStart(2, "0")}`, d % 2 ? "asha" : "ben"))]);
    const from = performance.now(), weeks = weeksAhead(many, "asha", T);
    expect(weeks.map((w) => w.chores.length)).toEqual([60, 60, 60, 60]); expect(performance.now() - from).toBeLessThan(2000);
  });
});

describe("the words for it", () => {
  const all = [...bins, chore("dishes", { unit: "day", log: ["2026-12-23"] }), takes("dishes", "ben", "Ben"), chore("plants", { every: 3, unit: "day", log: ["2026-12-21"] })];
  const weeks = weeksAhead(all, "asha", T);
  it("names the weeks and leaves out the ones with nothing in them", () => {
    expect(weeks.map((w) => weekTitle(w, T))).toEqual(["Next 7 days", "31 December to 6 January", "7 to 13 January", "14 to 20 January"]);
    expect(weeksAhead([chore("bins", { every: 2, log: ["2026-12-20"] })], "asha", T).map((w) => w.from)).toEqual(["2026-12-31", "2027-01-14"]);
    expect(weeksAhead([], "asha", T)).toEqual([]);
  });
  it("says one person's whole week in one go, and otherwise each day", () => {
    const words = weeks[0]?.chores.map((c) => `${c.name}: ${turnParts(c, "asha", T).map((p) => (p.mine ? p.text.toUpperCase() : p.text)).join(", ")}`);
    expect(words).toEqual(["dishes: Ben, every day", "plants: nobody yet today, on Sunday and on Wednesday", "bins: YOU ON SATURDAY"]);
    expect(myTurns(weeks, "asha")).toBe(2);
  });
  it("says a person once for days that follow each other", () => {
    const c = { id: "x", name: "x", rhythm: "every 2 days", turns: [{ day: T, who: { id: "ben", name: "Ben" } }, { day: "2026-12-26", who: { id: "asha", name: "Asha" } }, { day: "2026-12-28", who: { id: "asha", name: "Asha" } }] };
    expect(turnParts(c, "asha", T)).toEqual([{ text: "Ben today", mine: false }, { text: "you on Saturday and on Monday", mine: true }]);
  });
  it("is a plain text with everybody's name, one's own too", () => {
    const text = aheadText(weeks, { id: "asha", name: "Asha" }, "Flat 4");
    expect(text.split("\n\n").slice(0, 2)).toEqual(["Who does what in Flat 4", "24 to 30 December\n- dishes: Ben, every day\n- plants: nobody yet on Thursday, on Sunday and on Wednesday\n- bins: Asha on Saturday"]);
  });
});
