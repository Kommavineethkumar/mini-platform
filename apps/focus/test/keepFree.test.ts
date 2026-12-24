import { expect, it } from "vitest";
import type { PlanRow } from "../src/focusTogether";
import { canKeep, eventInput, freeEvents, freeState, leftOver, notDone, parseKept, withKept, withoutKept, type KeptEvent } from "../src/keepFree";

const at = (h: number, m = 0) => new Date(2026, 5, 3, h, m).getTime(), MIN = 60_000;
const place = { account: "acc", org: "org", workspace: "acc/ws" };
const row = (o: Partial<PlanRow> = {}): PlanRow => ({ key: "k", tag: "p1", start: at(15), end: at(15, 45), minutes: 45, words: "", me: true, first: true, waiting: false, others: [], names: [], ...o });
const kept = (o: Partial<KeptEvent> = {}): KeptEvent => ({ tag: "p1", eventId: "e1", version: 3, start: at(15), place, ...o });
const event = (tag = "p1", from = at(15), to = at(15, 45), eventId = "e1") => ({ tag, eventId, start: from, end: to });

it("asks for one event of one's own, by the clock here, and says which plan it is for", () => {
  expect(eventInput("p1", { start: at(9, 5), minutes: 25, words: "" })).toEqual({ title: "Focus together", date: "2026-06-03", time: "09:05", minutes: 25, about: { app: "dev.mini.focus", task: "p1", title: "Focus together" } });
  expect(eventInput("p1", { start: at(15), minutes: 45, words: "Writing hour" }).title).toBe("Writing hour");
});

it("offers nothing for a Schedule that could not take a time back", () => {
  const all = ["schedule.event.create.v1", "schedule.event.undo.v1", "schedule.about.list.v1"];
  expect(canKeep(new Set(all))).toBe(true);
  for (const id of all) expect(canKeep(new Set(all.filter((x) => x !== id)))).toBe(false);
  expect(canKeep(null)).toBe(false);
});

it("what is kept on this device: bad entries are left out, old ones go, and it stays short", () => {
  expect(parseKept([kept(), { ...kept(), eventId: "" }, { ...kept(), start: "x" }, { ...kept(), place: {} }, null, { ...kept(), eventId: "e2", version: "3" }])).toEqual([kept(), (({ version: _v, ...k }) => ({ ...k, eventId: "e2" }))(kept())]);
  expect(parseKept("x")).toEqual([]);
  const old = kept({ eventId: "old", start: at(15) - 3 * 24 * 60 * MIN });
  expect(withKept([old, kept()], kept({ version: 4 }), at(12))).toEqual([kept({ version: 4 })]);
  const many = Array.from({ length: 30 }, (_, i) => kept({ eventId: `e${i}` }));
  expect(withKept(many, kept({ eventId: "new" }), at(12))).toHaveLength(20);
  const same = [kept()];
  expect(withoutKept(same, (k) => k.eventId === "other")).toBe(same);
});

it("says what Schedule has for a plan now", () => {
  const events = freeEvents({ events: [{ task: "p1", eventId: "e1", start: "2026-06-03T15:00", end: "2026-06-03T15:45" }, { task: "p2", eventId: "e2", start: "2026-06-03T16:00", end: "later" }, 5] });
  expect(events).toEqual([event()]);
  expect(freeEvents({ problem: "x" })).toBeNull();
  expect(freeState(row(), events ?? [])).toEqual({ is: "kept", event: event() });
  expect(freeState(row({ start: at(16), end: at(16, 45) }), events ?? [])).toEqual({ is: "elsewhere", event: event() });
  expect(freeState(row({ tag: "p9" }), events ?? [])).toEqual({ is: "none" });
  // The old one still there after a move does not hide the new one.
  const later = event("p1", at(16), at(16, 45), "e3");
  expect(freeState(row({ start: at(16), end: at(16, 45) }), [event(), later])).toEqual({ is: "kept", event: later });
});

it("what is left of a plan the person is out of: only what Focus put there, for a plan of this place, still to come", () => {
  const e = [event()];
  expect(leftOver(e, [kept()], [], place, at(12))).toEqual(e);
  expect(leftOver(e, [kept()], [row({ me: false })], place, at(12))).toEqual(e);
  expect(leftOver(e, [kept()], [row()], place, at(12))).toEqual([]);
  expect(leftOver(e, [], [], place, at(12))).toEqual([]);
  expect(leftOver(e, [kept()], [], { ...place, project: "other" }, at(12))).toEqual([]);
  expect(leftOver(e, [kept()], [], place, at(15))).toEqual([]);
});

it("says why in plain words, and never the name of an action", () => {
  expect(notDone("It was not kept", { message: "That time has already passed." })).toBe("It was not kept. That time has already passed.");
  expect(notDone("It was not kept", { code: "request_denied", message: "x" })).toBe("It was not kept. You did not allow it.");
  expect(notDone("It was not kept", { code: "action_failed", message: "schedule.event.create.v1 failed" })).toBe("It was not kept. Schedule did not answer. Look there before you try again.");
  expect(notDone("It was not kept", new Error("schedule.event.create.v1 failed"))).toMatch(/did not answer/);
});
