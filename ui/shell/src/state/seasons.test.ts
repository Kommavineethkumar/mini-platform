// @vitest-environment happy-dom
// Seasons, the model: the schedule (overlaps, past midnight, the next change), what the clock asks for (offer, change,
// a choice by hand holds, Not now), the words, editing with caps, and parsing what is stored.
import { describe, expect, it } from "vitest";
import { emptyRooms, placeExactly, type Room, type RoomsState } from "./rooms";
import {
  DAY_MIN, MAX_SEASONS, addSeason, bringsText, cleanSlot, clockValue, daysText, editSeason, emptySeasons, freeName, makeSeason, moveSeason, nextChange, offerWords, parseClock,
  parseSeasons, placedOf, planSeason, pruneSeasons, removeSeason, restoreSeason, scheduledAt, seasonWhy, slotText, snoozeOffer, starterSeasons,
  type Season, type SeasonsState,
} from "./seasons";

// Wednesday 9 December 2026; Friday is the 11th, Saturday the 12th.
const at = (d: number, hh: number, mm = 0) => new Date(2026, 11, d, hh, mm).getTime();
const clock = (m: number) => `${Math.floor(m / 60) % 24}:${String(m % 60).padStart(2, "0")}`;
const W = { clock, time: (t: number) => clock(new Date(t).getHours() * 60 + new Date(t).getMinutes()), dayTime: (t: number) => `${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date(t).getDay()]} ${clock(new Date(t).getHours() * 60 + new Date(t).getMinutes())}` };

const work = makeSeason({ id: "s_work", name: "Work", workspace: "ws", slots: [{ days: [1, 2, 3, 4, 5], from: 540, to: 1080 }] });
const weekend = makeSeason({ id: "s_wknd", name: "Weekend", workspace: "ws", slots: [{ days: [5], from: 1080, to: DAY_MIN }, { days: [0, 6], from: 0, to: DAY_MIN }] });
const state = (o: Partial<SeasonsState> = {}): SeasonsState => ({ ...emptySeasons(), seasons: [work, weekend], ...o });

describe("the schedule", () => {
  it("finds the season a time falls in, and none between", () => {
    expect(scheduledAt([work, weekend], at(9, 10))?.season.id).toBe("s_work");
    expect(scheduledAt([work, weekend], at(9, 20))).toBeNull();
    expect(scheduledAt([work, weekend], at(11, 18, 10))?.season.id).toBe("s_wknd");
    expect(scheduledAt([work, weekend], at(12, 3))?.season.id).toBe("s_wknd");
    const s = scheduledAt([work, weekend], at(11, 18, 10))!;
    expect([s.from, s.until]).toEqual([at(11, 18), at(12, 0)]);
  });

  it("the higher season wins where two overlap", () => {
    const exams = makeSeason({ id: "s_exam", name: "Exam month", workspace: "ws", slots: [{ days: [0, 1, 2, 3, 4, 5, 6], from: 480, to: 1320 }] });
    expect(scheduledAt([exams, work], at(9, 10))?.season.id).toBe("s_exam");
    expect(scheduledAt([work, exams], at(9, 10))?.season.id).toBe("s_work");
  });

  it("a slot past midnight runs into the next day", () => {
    const late = makeSeason({ id: "s_late", name: "Late", workspace: "ws", slots: [{ days: [5], from: 22 * 60, to: 2 * 60 }] });
    expect(scheduledAt([late], at(11, 23))?.season.id).toBe("s_late");
    expect(scheduledAt([late], at(12, 1, 30))?.season.id).toBe("s_late");
    expect(scheduledAt([late], at(12, 2))).toBeNull();
    expect(scheduledAt([late], at(10, 23))).toBeNull(); // Thursday
  });

  it("knows the next change, skipping edges where the same season goes on", () => {
    expect(nextChange([work, weekend], at(9, 10))).toEqual({ at: at(9, 18), to: null });
    expect(nextChange([work, weekend], at(11, 12))).toEqual({ at: at(11, 18), to: weekend });
    // Friday 18:00 to Sunday night is one stretch of Weekend, though it is three slots' worth of edges.
    expect(nextChange([work, weekend], at(11, 19))).toEqual({ at: at(14, 0), to: null });
    expect(nextChange([makeSeason({ id: "x", name: "X", workspace: "" })], at(9, 10))).toBeNull();
  });
});

describe("what the clock asks for", () => {
  it("offers the scheduled season when it asks first, and changes when it may", () => {
    const p = planSeason(state(), at(11, 18, 10));
    expect(p).toMatchObject({ kind: "offer", season: { id: "s_wknd" }, key: `s_wknd:${at(11, 18)}`, until: at(12, 0) });
    expect(planSeason(state({ ask: false }), at(11, 18, 10)).kind).toBe("switch");
  });

  it("stays when the season is already on, or nothing is scheduled", () => {
    expect(planSeason(state({ on: { id: "s_wknd", how: "schedule", at: at(11, 18) } }), at(11, 18, 10)).kind).toBe("stay");
    expect(planSeason(state(), at(9, 20)).kind).toBe("stay");
    expect(planSeason(emptySeasons(), at(9, 10)).kind).toBe("stay");
  });

  it("a season chosen by hand holds until the schedule's next change", () => {
    const hand = state({ on: { id: "s_wknd", how: "hand", at: at(9, 11) } });
    expect(planSeason(hand, at(9, 15)).kind).toBe("stay");
    expect(planSeason(hand, at(10, 9, 5))).toMatchObject({ kind: "offer", season: { id: "s_work" } });
    // Chosen before this stretch began: the schedule offers its season.
    expect(planSeason(state({ on: { id: "s_wknd", how: "hand", at: at(9, 8) } }), at(9, 10)).kind).toBe("offer");
    // Going back counts as a choice by hand.
    expect(planSeason(state({ on: { id: "s_wknd", how: "back", at: at(9, 11) } }), at(9, 15)).kind).toBe("stay");
  });

  it("Not now holds for that stretch of time only", () => {
    const p = planSeason(state(), at(11, 18, 10));
    if (p.kind === "stay") throw new Error("expected an offer");
    const s = snoozeOffer(state(), p);
    expect(planSeason(s, at(11, 22)).kind).toBe("stay");
    expect(pruneSeasons(s, at(12, 0)).snoozed).toBeNull();
    expect(pruneSeasons(s, at(11, 22))).toBe(s);
    expect(planSeason(s, at(14, 9, 1))).toMatchObject({ kind: "offer", season: { id: "s_work" } });
  });
});

describe("words", () => {
  it("days and slots read as a person would say them", () => {
    expect(daysText([1, 2, 3, 4, 5])).toBe("weekdays");
    expect(daysText([6, 0])).toBe("weekends");
    expect(daysText([0, 1, 2, 3, 4, 5, 6])).toBe("every day");
    expect(daysText([5])).toBe("Fridays");
    expect(daysText([1, 3, 5])).toBe("Mondays, Wednesdays and Fridays");
    expect(slotText({ days: [1, 2, 3, 4, 5], from: 540, to: 1080 }, clock)).toBe("weekdays 9:00 to 18:00");
    expect(slotText({ days: [0, 6], from: 0, to: DAY_MIN }, clock)).toBe("weekends, all day");
    expect(slotText({ days: [5], from: 1080, to: DAY_MIN }, clock)).toBe("Fridays from 18:00");
    expect(slotText({ days: [1], from: 0, to: 600 }, clock)).toBe("Mondays until 10:00");
  });

  it("says which season is on and why", () => {
    expect(seasonWhy(emptySeasons(), at(9, 10), W).title).toBe("No season is on");
    expect(seasonWhy(state({ on: { id: "s_work", how: "schedule", at: at(9, 9) } }), at(9, 10), W)).toEqual({ title: "Work is on", because: "Because your schedule has Work on weekdays 9:00 to 18:00." });
    expect(seasonWhy(state({ on: { id: "s_wknd", how: "hand", at: at(9, 9, 12) } }), at(9, 10), W).because).toBe("Because you chose it at 9:12. It stays until Wednesday 18:00, when your schedule has no season.");
    expect(seasonWhy(state({ on: { id: "s_work", how: "back", at: at(11, 12) } }), at(11, 12), W).because).toBe("Because you went back to it at 12:00. It stays until Friday 18:00, when your schedule brings Weekend.");
  });

  it("the offer says the time and the rule", () => {
    const p = planSeason(state(), at(11, 18, 10));
    if (p.kind === "stay") throw new Error("expected an offer");
    expect(offerWords(p, at(11, 18, 10), W)).toEqual({ title: "Change to Weekend?", because: "It is Friday 18:10. Your schedule has Weekend on Fridays from 18:00." });
  });

  it("says what a season brings", () => {
    const ctx = { workspace: "ws", roomName: (id: string) => ({ r1: "Atlas", r2: "Inbox" })[id], startLabel: (v: string) => (v === "library" ? "Library" : v) };
    expect(bringsText(makeSeason({ id: "a", name: "A", workspace: "ws", room: "r1", pins: ["r1", "r2"], start: "library", quiet: true }), ctx))
      .toEqual(["Opens the Atlas room", "Puts Atlas and Inbox at the top of Rooms", "Mini opens Library when it starts", "Do Not Disturb: only urgent alerts come through"]);
    expect(bringsText(makeSeason({ id: "b", name: "B", workspace: "other", room: "r1" }), ctx)).toEqual(["Its room is in another workspace, so the panes stay as they are", "Alerts as usual"]);
    expect(bringsText(makeSeason({ id: "c", name: "C", workspace: "ws", room: "gone", pins: [] }), ctx)).toEqual(["Its room was deleted, so the panes stay as they are", "Keeps no rooms at the top of Rooms", "Alerts as usual"]);
  });
});

describe("editing", () => {
  it("adds up to the cap, with free names", () => {
    let s = emptySeasons();
    for (let i = 0; i < MAX_SEASONS + 2; i++) s = addSeason(s, makeSeason({ id: `s${i}`, name: freeName(s, "Season"), workspace: "" }));
    expect(s.seasons).toHaveLength(MAX_SEASONS);
    expect(s.seasons.map((x) => x.name).slice(0, 3)).toEqual(["Season", "Season 2", "Season 3"]);
  });

  it("edits clean their input: an empty name keeps the old one, bad slots go", () => {
    let s = editSeason(state(), "s_work", { name: "  ", quiet: true, slots: [{ days: [9], from: 0, to: 60 }, { days: [1], from: 60, to: 60 }, { days: [2, 2], from: 60, to: 120 }] });
    expect(s.seasons[0]).toMatchObject({ name: "Work", quiet: true, slots: [{ days: [2], from: 60, to: 120 }] });
    s = editSeason(s, "s_work", { name: "Day job" });
    expect(s.seasons[0]!.name).toBe("Day job");
    expect(editSeason(s, "nope", { name: "X" })).toBe(s);
  });

  it("removes with an index to restore, and the season on goes with it", () => {
    const s = state({ on: { id: "s_work", how: "hand", at: 1 } });
    const r = removeSeason(s, "s_work");
    expect(r.removed?.id).toBe("s_work");
    expect(r.state.on).toBeNull();
    expect(restoreSeason(r.state, r.removed!, r.index).seasons.map((x) => x.id)).toEqual(["s_work", "s_wknd"]);
  });

  it("moves up and down, not past the ends", () => {
    expect(moveSeason(state(), "s_wknd", -1).seasons.map((x) => x.id)).toEqual(["s_wknd", "s_work"]);
    const s = state();
    expect(moveSeason(s, "s_work", -1)).toBe(s);
  });

  it("starts from Work and Weekend with schedules and nothing else", () => {
    const [w, k] = starterSeasons("ws", () => 0.5);
    expect(w).toMatchObject({ name: "Work", room: null, pins: null, start: null, quiet: false, slots: [{ days: [1, 2, 3, 4, 5], from: 540, to: 1080 }] });
    expect(k!.name).toBe("Weekend");
    expect(scheduledAt([w!, k!], at(12, 15))?.season.name).toBe("Weekend");
  });

  it("reads clock values", () => {
    expect(parseClock("09:30")).toBe(570);
    expect(parseClock("24:00")).toBe(DAY_MIN);
    expect(parseClock("25:00")).toBeNull();
    expect(parseClock("9:75")).toBeNull();
    expect(clockValue(570)).toBe("09:30");
    expect(cleanSlot({ days: [1], from: 0, to: DAY_MIN })).toEqual({ days: [1], from: 0, to: DAY_MIN });
  });
});

describe("parse", () => {
  it("round-trips and drops what is malformed", () => {
    const s = state({ on: { id: "s_work", how: "schedule", at: 5 }, ask: false, snoozed: { key: "k", until: 9 }, quietOwned: true,
      back: { at: 1, from: "s_wknd", workspace: "ws", room: null, entered: true, pins: ["r1"], start: "restore", dnd: { on: false, until: null }, quietOwned: false } });
    expect(parseSeasons(JSON.stringify(s))).toEqual(s);
    expect(parseSeasons("not json")).toEqual(emptySeasons());
    expect(parseSeasons({ seasons: [{ id: "a" }, { id: "b", name: "B", slots: "x" }, { id: "b", name: "Dup" }], on: { id: "zzz", how: "hand", at: 1 }, ask: "no" }))
      .toEqual({ ...emptySeasons(), seasons: [makeSeason({ id: "b", name: "B", workspace: "" })] });
  });
});

describe("rooms at the top of the list", () => {
  const room = (id: string, visitedAt: number, pinned = false, order?: number): Room => ({
    id, name: id, tabs: {}, members: [], focus: "c0", zoom: null, origin: "save", pinned, ...(order !== undefined ? { order } : {}), visitedAt, visits: [], createdAt: 0, updatedAt: 0,
    layout: { id, name: id, kind: "bundle", pinned: false, mode: 1, weights: [1], panes: [], createdAt: 0, updatedAt: 0 },
  });
  it("places exactly the season's rooms, in its order, and unknown ids are skipped", () => {
    const rs: RoomsState = { ...emptyRooms(), rooms: [room("a", 3, true, 0), room("b", 2), room("c", 1), room("d", 4)] };
    expect(placedOf(rs)).toEqual(["a"]);
    const next = placeExactly(rs, ["c", "gone", "b"], 10);
    expect(placedOf(next)).toEqual(["c", "b"]);
    expect(placedOf(placeExactly(next, [], 11))).toEqual([]);
    expect(placedOf(placeExactly(next, ["a"], 12))).toEqual(["a"]);
  });
});
