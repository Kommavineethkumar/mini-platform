import { expect, it } from "vitest";
import type { Update } from "../src/core";
import { choices, meetId, meetProblem, nextTurn, readMeetings, stillId, toRaise, whenWords, whereOf, whereWords, withWords, type Meeting, type MeetValue } from "../src/meet";
import { openBlockers, outdated, wayKey, type RoomEntry, type RoomValue } from "../src/openBlockers";

const NOW = new Date(2026, 11, 14, 12).getTime(), HOUR = 3_600_000, DAY = 24 * HOUR;
const KEY = wayKey("asha", "api keys");
const post = (id: string, at: number, blockers = "- API keys"): Update => ({ id, createdAt: at, health: "on_track", body: `## Completed\n- Demo\n\n## Up next\nNone\n\n## Blockers\n${blockers}`, author: { name: "Asha", id: "asha" } as Update["author"] });
const planning: Meeting = { event: "plan", day: "2026-12-17", title: "Planning", start: new Date(2026, 11, 17, 10).getTime(), end: new Date(2026, 11, 17, 11).getTime() };
let seq = 0;
const entry = (id: string, value: RoomValue, by: string, at = NOW - HOUR): RoomEntry => ({ id, value, by, at, seq: ++seq });
const value = (m: Meeting = planning, name = "Ben then"): MeetValue => ({ kind: "meet", who: "asha", words: "api keys", name, ...m });
const meet = (by: string, m?: Meeting, at?: number) => entry(meetId(KEY, by), value(m), by, at);
const still = (by: string, until: number) => entry(stillId(KEY), { kind: "still", who: "asha", words: "api keys", name: by, until }, by);
const blocker = (entries: RoomEntry[], feed = [post("a", NOW - DAY)], me = "me", now = NOW) => { const b = openBlockers(feed, entries, me, () => undefined, now).open[0]; if (!b) throw new Error("no blocker"); return b; };
const where = (entries: RoomEntry[], { me = "me", now = NOW, feed = [post("a", NOW - DAY)] } = {}) => whereOf(blocker(entries, feed, me, now), entries, me, id => id === "ben" ? "Ben" : undefined, now);

it("says where a blocker will be talked about, by who wrote the entry, until the meeting is over", () => {
  expect(where([meet("ben")]).ahead).toEqual([{ ...planning, by: { id: "ben", name: "Ben" }, mine: false }]);
  expect(where([meet("ben")], { me: "ben" }).ahead[0]?.mine).toBe(true);
  // Put under somebody else's name, it is nobody's word.
  expect(where([{ ...meet("ben"), by: "cara" }])).toEqual({ ahead: [] });
  // It was about an earlier time it was in the way.
  expect(where([meet("ben", planning, NOW - 2 * DAY)])).toEqual({ ahead: [] });
  // On now still counts; over does not, and then its writer is asked.
  expect(where([meet("ben")], { now: planning.end - 1 }).ahead).toHaveLength(1);
  expect(where([meet("ben")], { now: planning.end })).toMatchObject({ ahead: [], over: { title: "Planning" } });
});

it("shows one meeting once, keeps one's own, and puts the first one first", () => {
  const standup = { ...planning, event: "standup", title: "Standup", start: planning.start - DAY, end: planning.end - DAY };
  expect(where([meet("ben"), meet("cara"), meet("dev", standup)]).ahead.map(m => [m.title, m.by.id])).toEqual([["Standup", "dev"], ["Planning", "ben"]]);
  expect(where([meet("ben"), meet("cara")], { me: "cara" }).ahead.map(m => m.by.id)).toEqual(["cara"]);
  expect(nextTurn([where([meet("ben"), meet("dev", standup)])], NOW)).toBe(standup.start);
  expect(nextTurn([], NOW)).toBe(Infinity);
});

it("asks once what came of it: not after the writer said it is still in the way, nor after a check-in that lists it again", () => {
  const now = planning.end + HOUR, later = { ...planning, event: "next", title: "Next", start: now + DAY, end: now + DAY + HOUR };
  expect(where([meet("ben"), still("asha", planning.end)], { now })).toEqual({ ahead: [] });
  // Only the writer's word counts, and only for the meetings that had ended.
  expect(where([meet("ben"), still("ben", planning.end)], { now }).over?.title).toBe("Planning");
  expect(where([meet("ben"), still("asha", planning.end - DAY)], { now }).over?.title).toBe("Planning");
  expect(where([meet("ben")], { now, feed: [post("b", planning.end + 1), post("a", NOW - DAY)] })).toEqual({ ahead: [] });
  expect(where([meet("ben")], { now, feed: [post("b", planning.start - HOUR), post("a", NOW - DAY)] }).over?.title).toBe("Planning");
  // Another meeting is still to come.
  expect(where([meet("ben"), meet("cara", later)], { now })).toMatchObject({ ahead: [{ title: "Next" }] });
  expect(where([meet("ben"), meet("cara", later)], { now }).over).toBeUndefined();
});

it("takes no entry that does not say all of it", () => {
  const id = meetId(KEY, "ben"), good = value();
  expect(meetProblem(id, good)).toBeNull();
  expect(meetProblem(stillId(KEY), { kind: "still", who: "asha", words: "api keys", name: "Asha", until: NOW })).toBeNull();
  for (const bad of [null, "x", { ...good, title: " " }, { ...good, title: "x".repeat(121) }, { ...good, day: "Thursday" }, { ...good, start: good.end }, { ...good, end: good.start + DAY }, { ...good, start: Number.NaN }, { ...good, event: 3 }, { ...good, words: "other" }, { ...good, kind: "help" }])
    expect(meetProblem(id, bad), JSON.stringify(bad)).not.toBeNull();
  expect(meetProblem(meetId(KEY, ""), good)).not.toBeNull();
  expect(meetProblem(id, { kind: "still", who: "asha", words: "api keys", name: "", until: NOW })).not.toBeNull();
  // One about a blocker that is gone goes away like every other entry of the room.
  const old = entry(id, good, "ben", NOW - 40 * DAY);
  expect(outdated([old], "ben", { open: [], cleared: new Set() }, NOW, 2000)).toEqual([{ id, seq: old.seq }]);
});

const event = (more: Record<string, unknown> = {}) => ({ id: "plan", title: "Planning", start: "2026-12-17T10:00", end: "2026-12-17T11:00", day: "2026-12-17", people: ["Ben"], yours: true, ...more });
it("offers only meetings that everybody can see, never one that is busy or private", () => {
  const read = (...events: unknown[]) => readMeetings({ own: true, events }, NOW)?.map(m => m.title);
  expect(readMeetings({ own: true, events: [event()] }, NOW)).toEqual([planning]);
  expect(read(event({ private: true, title: "Dentist" }), event({ busy: true, title: "A private event" }), event({ private: "yes" }), event({ busy: null }))).toEqual([]);
  // Nobody else on it, a whole day, over already, or not an event.
  expect(read(event({ people: [] }), event({ people: undefined }), event({ end: "2026-12-18T10:00" }), event({ start: "2026-12-14T10:00", end: "2026-12-14T12:00" }), event({ id: undefined }), event({ start: "soon" }), null, 4)).toEqual([]);
  expect(read(event({ start: "2026-12-14T11:30", end: "2026-12-14T12:30", day: "2026-12-14" }))).toEqual(["Planning"]);
  // An answer about everybody, a problem, or no answer.
  for (const bad of [null, "x", {}, { events: [event()] }, { own: true, events: [], problem: "Mini is locked." }]) expect(readMeetings(bad, NOW)).toBeNull();
});

it("puts the lists together: each meeting once with who is on it, a repeating one with its next time, five at most", () => {
  const on = (n: number, id = `e${n}`): Meeting => ({ ...planning, event: id, day: `2026-12-${17 + n}`, start: planning.start + n * DAY, end: planning.end + n * DAY });
  const list = choices([{ id: "me", meetings: [on(2), on(1, "weekly"), on(8, "weekly")] }, { id: "ben", meetings: [on(1, "weekly"), on(0)] }]);
  expect(list.map(m => [m.event, m.on])).toEqual([["e0", ["ben"]], ["weekly", ["me", "ben"]], ["e2", ["me"]]]);
  expect(choices([{ id: "me", meetings: Array.from({ length: 9 }, (_, i) => on(i)) }])).toHaveLength(5);
  expect(withWords({ ...planning, on: ["ben", "me", "x"] }, "me", id => id === "ben" ? "Ben" : undefined)).toBe("with you, Ben and a teammate");
});

it("says when in plain words, and hands Schedule one line that fits its list", () => {
  const at = (d: number, h = 10) => ({ start: new Date(2026, 11, d, h).getTime() }), clock = new Date(2026, 11, 14, 10).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s+/g, " ");
  expect(whenWords(at(14, 11), NOW)).toBe("on now");
  expect(whenWords(at(15), NOW)).toBe(`tomorrow ${clock}`);
  expect(whereWords(planning, NOW)).toBe(`Planning, Thursday ${clock}`);
  expect(whenWords(at(24), NOW)).toContain("24");
  expect(toRaise({ mine: true, name: "Asha", text: "API\nkeys" })).toBe("API keys");
  expect(toRaise({ mine: false, name: "Asha", text: "API keys" })).toBe("Asha: API keys");
  expect(toRaise({ mine: false, name: "Asha", text: "x".repeat(400) })).toHaveLength(200);
});
