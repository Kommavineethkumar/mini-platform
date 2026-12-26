import { describe, expect, it } from "vitest";
import { dateId, datesNow } from "../src/core/dates";
import { dutiesNow, dutyId, handOver, turnsId } from "../src/core/duties";
import { goalId, goalsNow, stepId } from "../src/core/goals";
import { noticeId, noticesNow } from "../src/core/notices";
import { answerId, askId, questionsNow } from "../src/core/questions";
import {
  AWAY_MS, SOURCES, allSeen, dateThings, dutyThings, firstLook, forgotten, gist, goalThings, inOrder, lineWords, linkThings, missed, noticeThings, offScreen, onScreen, parseLook, questionThings, readNow,
  type Look, type Source, type Thing,
} from "../src/core/sinceLooked";
import { sinceWords } from "../src/core/sinceWords";
import type { RoomEntry, TeamLink } from "../src/core/teamLinks";

const FRI = new Date(2026, 0, 9, 17, 0).getTime(), MON = new Date(2026, 0, 12, 9, 0).getTime(), MIN = 60_000, DAY = 24 * 60 * MIN;
let seq = 0;
const e = (id: string, value: unknown, by = "asha", at = FRI + DAY): RoomEntry => ({ id, value, by, at, seq: ++seq });
const thing = (id: string, mark: string, at = FRI + DAY, need = false): Thing => ({ id, mark, news: (was) => (was === mark ? null : { need, at, did: was === undefined ? "new" : `was ${was}`, title: id, tail: "" }) });
const says = (l: Look, s: Source, t: readonly Thing[]) => missed(l, s, t).map((n) => `${n.title}: ${n.did}`);
/** Seen on Friday, away until Monday. */
const seen = (s: Source, t: readonly Thing[]) => offScreen(readNow(firstLook("me", FRI), s, t), FRI);
const back = (s: Source, before: readonly Thing[], after: readonly Thing[]) => readNow(onScreen(seen(s, before), MON), s, after);

describe("what is remembered", () => {
  it("lists nothing the first time ever, and what comes while the person looks is not missed", () => {
    const first = readNow(firstLook("me", FRI), "dates", [thing("a", "1")]);
    expect(says(first, "dates", [thing("a", "1")])).toEqual([]);
    const live = readNow(onScreen(first, FRI + MIN), "dates", [thing("a", "2"), thing("b", "1")]);
    expect(says(live, "dates", [thing("a", "2"), thing("b", "1")])).toEqual([]);
    expect(live.base.dates).toEqual({ a: "2", b: "1" });
  });
  it("lists what is new or changed after a while away, once however often it was changed, and nothing that is gone or as it was", () => {
    const now = [thing("a", "4"), thing("b", "1"), thing("same", "1")], l = back("dates", [thing("a", "1"), thing("same", "1"), thing("gone", "1")], now);
    expect(says(l, "dates", now)).toEqual(["a: was 1", "b: new"]);
    expect(l.at).toBe(FRI);
    // Taken back, or changed back, while it is listed: it is not listed any more, also when it comes again later.
    const less = [thing("a", "1"), thing("same", "1")], l2 = readNow(l, "dates", less);
    expect(says(l2, "dates", less)).toEqual([]);
    expect(says(readNow(l2, "dates", now), "dates", now)).toEqual([]);
  });
  it("a moment away is the same look; an hour is not, also when the computer slept with the Dashboard on screen", () => {
    const l = seen("dates", []);
    expect(onScreen(l, FRI + AWAY_MS - 1).due).toEqual([]);
    expect(onScreen(l, FRI + AWAY_MS)).toMatchObject({ due: ["dates"], from: FRI + AWAY_MS, past: FRI, at: FRI });
  });
  it("what arrives late over a connection that was gone was missed as well, but only what is older than this look", () => {
    const old = [thing("a", "1")], l = back("dates", old, old), now = [...old, thing("b", "1"), thing("c", "1", MON + MIN)];
    const at = onScreen(l, MON + MIN);
    expect(at.at).toBe(MON + MIN);
    const late = readNow(at, "dates", now, true);
    expect(says(late, "dates", now)).toEqual(["b: new"]);
    expect(late.at).toBe(FRI);
    expect(says(readNow(at, "dates", now), "dates", now)).toEqual([]);
  });
  it("stays listed over another absence, until all is seen; what was not read yet stays to be read", () => {
    const now = [thing("a", "1")], l = back("dates", [], now), later = onScreen(offScreen(l, MON + MIN), MON + DAY);
    expect(later.at).toBe(FRI);
    const more = [...now, thing("b", "1", MON + 2 * MIN)], read = readNow(later, "dates", more);
    expect(says(read, "dates", more)).toEqual(["a: new", "b: new"]);
    const all = allSeen(read, MON + DAY, { dates: more });
    expect([says(all, "dates", more), all.at]).toEqual([[], MON + DAY]);
    const part = allSeen({ ...read, due: ["goals"], base: { ...read.base, goals: {} } }, MON + DAY, { dates: more });
    expect([part.at, part.due]).toEqual([FRI, ["goals"]]);
  });
  it("a part that was hidden starts anew when it shows again", () => {
    const l = forgotten(back("dates", [], [thing("a", "1")]), "dates"), again = readNow(l, "dates", [thing("a", "1"), thing("b", "1")]);
    expect(says(again, "dates", [thing("a", "1"), thing("b", "1")])).toEqual([]);
    expect(forgotten(l, "dates")).toBe(l);
  });
  it("reads back what was kept, and nothing that is somebody else's or broken", () => {
    const l = back("dates", [thing("a", "1")], [thing("a", "2")]);
    expect(parseLook(JSON.parse(JSON.stringify(l)), "me", MON)).toEqual(l);
    expect([parseLook(l, "ben", MON), parseLook(null, "me", MON), parseLook({ v: 1, me: "me" }, "me", MON), parseLook({ ...l, base: [] }, "me", MON)]).toEqual([null, null, null, null]);
    expect(parseLook({ ...l, at: MON + DAY, on: "x", base: { dates: { a: 1, b: "2" }, else: {} }, left: { dates: ["a", 4] }, due: ["dates", "goals", 1] }, "me", MON)).toMatchObject({ at: MON, on: MON, base: { dates: { b: "2" } }, left: { dates: ["a"] }, due: ["dates"] });
  });
  it("that only time went on is not worth writing", () => {
    const l = seen("dates", [thing("a", "1")]);
    expect(gist(onScreen(l, FRI + MIN))).toBe(gist(l));
    expect(gist(readNow(l, "dates", []))).not.toBe(gist(l));
  });
  it("what waits for the person comes first, then by kind, the latest first", () => {
    const l = SOURCES.reduce((x, s) => readNow(x, s, [thing(`${s}1`, "1", FRI + DAY, s === "duties"), thing(`${s}2`, "1", FRI + 2 * DAY)]), onScreen(SOURCES.reduce((x, s) => readNow(x, s, []), firstLook("me", FRI)), MON));
    const all = SOURCES.flatMap((s) => missed(l, s, [thing(`${s}1`, "1", FRI + DAY, s === "duties"), thing(`${s}2`, "1", FRI + 2 * DAY)]));
    expect(inOrder(all).map((n) => n.id).slice(0, 5)).toEqual(["duties1", "questions2", "questions1", "duties2", "notices2"]);
  });
});

describe("what is news", () => {
  const told = (things: readonly Thing[], was?: string) => things.map((t) => { const n = t.news(was); return n && [n.who, n.did, n.title, n.tail].filter(Boolean).join(" "); });
  it("notices: somebody else's, until it is folded away", () => {
    const at = (by: string, rev = 1) => noticesNow([e(noticeId("a", by), { text: "Office closed", name: "Asha", until: MON + DAY, rev }, by)], MON), no = () => false;
    expect(told(noticeThings(at("asha"), "me", no))).toEqual(["Asha put up a notice: Office closed"]);
    expect(told(noticeThings(at("asha", 3), "me", no), "1")).toEqual(["Asha changed a notice: Office closed"]);
    expect([told(noticeThings(at("asha"), "me", no), "1"), told(noticeThings(at("me"), "me", no)), told(noticeThings(at("asha"), "me", () => true))]).toEqual([[null], [null], [null]]);
  });
  it("questions: one that waits for an answer, and how one ended", () => {
    const ask = (o: object = {}, by = "asha") => e(askId("a", by), { ask: "Where for lunch?", answers: ["Thai", "Pizza"], many: false, name: "Asha", until: MON + DAY, rev: 1, ...o }, by);
    const answer = (by: string) => e(answerId("a", by), { to: "asha", rev: 1, picks: [0], name: by }, by), no = () => false;
    const [open] = questionThings(questionsNow([ask()], MON), "me", true, no);
    expect(open?.news(undefined)).toMatchObject({ need: true, who: "Asha", did: "asks:", title: "Where for lunch?" });
    expect(questionThings(questionsNow([ask()], MON), "me", false, no)[0]?.news(undefined)?.need).toBe(false);
    expect(told(questionThings(questionsNow([ask(), answer("me")], MON), "me", true, no))).toEqual([null]);
    const over = questionsNow([ask({ until: FRI + 2 * DAY }), answer("ben")], MON);
    expect(told(questionThings(over, "me", true, no), "1")).toEqual(["Question closed: Where for lunch? Thai, 1 of 1"]);
    expect(told(questionThings(over, "me", true, no), "1-closed")).toEqual([null]);
    // One's own that ran out is news; one that they closed is not.
    expect(told(questionThings(questionsNow([ask({ until: FRI + 2 * DAY }, "me")], MON), "me", true, no), "1")).toEqual(["Question closed: Where for lunch? Nobody answered"]);
    expect(told(questionThings(questionsNow([ask({ closed: true }, "me")], MON), "me", true, no), "1")).toEqual([null]);
  });
  it("goals: added, moved by somebody else, reached", () => {
    const goal = e(goalId("a"), { title: "Customers", name: "Asha", born: FRI, start: 8000, target: 12000, unit: "calls" }), step = (k: string, d: number, by = "ben") => e(stepId("a", k), { d, name: by }, by);
    const [was] = goalThings(goalsNow([goal]), "me"), mark = was?.mark ?? "";
    expect(told([was as Thing])).toEqual(["Asha added a goal: Customers 8 of 12 calls"]);
    expect(told(goalThings(goalsNow([goal, step("s1", 1000), step("s2", 1000)]), "me"), mark)).toEqual(["Goal moved: Customers from 8 to 10 of 12 calls"]);
    expect(told(goalThings(goalsNow([goal, step("s1", 1000, "me")]), "me"), mark)).toEqual([null]);
    expect(told(goalThings(goalsNow([goal, step("s1", 1000), step("s2", -1000)]), "me"), mark)).toEqual([null]);
    expect(told(goalThings(goalsNow([goal, step("s1", 4000)]), "me"), mark)).toEqual(["Goal reached: Customers 12 of 12 calls"]);
    const own = e(goalId("t"), { title: "Release", name: "Ben", born: FRI, start: 0, target: 5000, tasks: { label: "release" } }, "ben");
    const [tasks] = goalThings(goalsNow([own]), "me");
    expect([tasks?.news(undefined)?.did, tasks?.news("0|0|0"), tasks?.mark]).toEqual(["added a goal:", null, "tasks"]);
  });
  it("dates: added or moved to another day, not only renamed", () => {
    const at = (day: string, by = "asha") => dateThings(datesNow([e(dateId("a"), { title: "Release", day, name: "Asha" }, by)], MON), "me", MON);
    expect(told(at("2026-01-23"))[0]).toMatch(/^Asha added a date: Release .*23/);
    expect(told(at("2026-01-23"), "2026-01-20")[0]).toMatch(/^Date moved: Release from .*20.* to .*23/);
    expect([told(at("2026-01-23"), "2026-01-23"), told(at("2026-01-23", "me"), "2026-01-20")]).toEqual([[null], [null]]);
  });
  it("duties: once the turn is this person's, by the calendar or by somebody else, not by themselves", () => {
    const duty = (ids: string[], by = "asha", at = FRI) => e(dutyId("a"), { title: "Support", people: ids.map((id) => ({ id, name: id })), every: "week", start: "2026-01-05", zone: "UTC", name: by }, by, at);
    const hand = (by: string) => e(turnsId("a"), { turns: { "2026-01-12": handOver({ id: "me", name: "me" }, "week") }, name: by }, by, MON - MIN);
    const of = (...rows: RoomEntry[]) => dutyThings(dutiesNow(rows, MON), rows, "me", MON);
    expect(of(duty(["asha", "me"]))[0]?.news("asha")).toMatchObject({ need: true, did: "Your turn:", title: "Support" });
    expect(told(of(duty(["asha", "me"])), "me")).toEqual([null]);
    expect(told(of(duty(["me", "asha"])), "me")).toEqual([null]); // it is asha's now
    expect(told(of(duty(["me", "asha"]), hand("asha")), "")[0]).toMatch(/^Your turn: Support/);
    expect(told(of(duty(["me", "asha"]), hand("me")), "asha")).toEqual([null]);
    // Hers by the calendar since Monday, though she wrote the duty herself on Friday.
    expect(told(of(duty(["asha", "me"], "me")), "asha")[0]).toMatch(/^Your turn: Support/);
    expect(told(of(duty(["asha", "me"], "me", MON)), "asha")).toEqual([null]);
  });
  it("links: added by somebody else", () => {
    const l = (by: string) => ({ key: "a", title: "Handbook", added: { by, name: "Asha", at: FRI + DAY, back: false }, seq: 1 }) as unknown as TeamLink;
    expect([told(linkThings([l("asha")], "me")), told(linkThings([l("me")], "me")), told(linkThings([l("asha")], "me"), "1")]).toEqual([["Asha added a link: Handbook"], [null], [null]]);
  });
});

it("says since when in the reader's days", () => {
  expect(lineWords(5, FRI, MON)).toBe(`5 things changed since ${new Date(FRI).toLocaleDateString(undefined, { weekday: "long" })}`);
  expect(lineWords(1, MON - DAY, MON)).toBe("1 thing changed since yesterday");
  expect(sinceWords(MON - MIN, MON)).toMatch(/^since \D*8\D59/);
  // A week ago is the same weekday as today: then the day is written out.
  expect(sinceWords(MON - 7 * DAY, MON)).toMatch(/5/);
  expect(sinceWords(MON - 30 * DAY, MON)).toMatch(/2025/);
});
