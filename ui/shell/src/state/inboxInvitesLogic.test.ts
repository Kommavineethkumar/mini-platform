import { describe, expect, it } from "vitest";
import type { CoreEntry } from "@mini/types/coreRoom";
import { DAYS_AHEAD, ROWS, answerOps, invitesIn, timesIn, timesOps } from "./inboxInvitesLogic";

const H = 3_600_000, NOW = new Date(2027, 0, 4, 9).getTime(), at = (day: number, hour = 18): number => new Date(2027, 0, day, hour).getTime();
const ME = { id: "u_me", name: "Tom" }, ASHA = { id: "u_asha", name: "Asha" };
let seq = 0;
const event = (id: string, start: number, more: Record<string, unknown> = {}): CoreEntry => ({ id, seq: ++seq, by: ASHA.id, at: NOW, value: { title: `Event ${id}`, kind: "meeting", start, end: start + H, host: ASHA, attendees: [ME], ...more } });
const reply = (id: string, day: string, answer: string, start: number, by = ME.id, of = start): CoreEntry => ({ id: `${id}~${day}~${by}`, seq: ++seq, by, at: NOW, value: { answer, start, of, name: "Tom" } });
const ids = (events: CoreEntry[], replies: CoreEntry[] = []): string[] => invitesIn(events, replies, ME, NOW).map((i) => i.eventId);

describe("the events that wait for an answer", () => {
  it("asks about the whole days of a teammate far away on their dates", () => {
    // The 8th in Kiritimati, 14 hours ahead of UTC.
    const start = Date.UTC(2027, 0, 8) - 14 * H, [i] = invitesIn([event("e", start, { end: start + 24 * H, zone: "Pacific/Kiritimati" })], [], ME, NOW);
    expect([i?.day, i?.start, i?.end]).toEqual(["2027-01-08", at(8, 0), at(9, 0)]);
  });

  it("asks who was put on one and has not answered, the soonest first", () => {
    expect(ids([event("b", at(9)), event("a", at(7), { where: "The hall" })])).toEqual(["a", "b"]);
    expect(invitesIn([event("a", at(5), { where: "The hall" })], [], ME, NOW)[0]).toMatchObject({ day: "2027-01-05", host: ASHA, where: "The hall", repeats: null, changed: false, when: expect.stringMatching(/^Tomorrow, /) });
  });
  it("leaves out one's own, those of others, what began, what is far off and what is no event", () => {
    expect(ids([event("mine", at(7), { host: ME, attendees: [ASHA] }), event("theirs", at(7), { attendees: [] }), event("began", NOW - 60_000), event("far", NOW + (DAYS_AHEAD + 2) * 24 * H), { ...event("bad", at(7)), value: { title: "x" } }])).toEqual([]);
  });
  it("knows a person who was typed by name", () => { expect(ids([event("a", at(7), { attendees: [{ id: "name:tom", name: "tom" }] })])).toEqual(["a"]); });
  it("goes once it is answered, and only by one's own answer", () => {
    const e = event("a", at(7));
    expect(ids([e], [reply("a", "2027-01-07", "no", at(7))])).toEqual([]);
    expect(ids([e], [reply("a", "2027-01-07", "yes", at(7), ASHA.id)])).toEqual(["a"]);
    expect(ids([e], [{ ...reply("a", "2027-01-07", "yes", at(7)), by: ASHA.id }])).toEqual(["a"]);
  });
  it("asks again when the time changed", () => {
    expect(invitesIn([event("a", at(7, 20))], [reply("a", "2027-01-07", "yes", at(7))], ME, NOW)).toMatchObject([{ eventId: "a", changed: true }]);
  });
  it("asks once for a series: its next time, and not again after any of its times was answered", () => {
    const weekly = event("w", new Date(2026, 11, 1, 18).getTime(), { repeat: "weekly" }), first = (weekly.value as { start: number }).start;
    expect(invitesIn([weekly], [], ME, NOW)).toMatchObject([{ day: "2027-01-05", repeats: "Repeats every week" }]);
    expect(ids([weekly], [reply("w", "2026-12-08", "yes", new Date(2026, 11, 8, 18).getTime(), ME.id, first)])).toEqual([]);
  });
  it("does not fill the inbox: the first few, and the others when their turn comes", () => {
    const many = Array.from({ length: ROWS + 5 }, (_, i) => event(`e${i}`, at(5) + i * 24 * H));
    expect(ids(many)).toHaveLength(ROWS);
    expect(ids(many, [reply("e0", "2027-01-05", "yes", at(5))])).toContain(`e${ROWS}`);
  });
});

describe("what an answer writes", () => {
  it("is the person's own entry, and taking it back leaves it as it was", () => {
    const e = event("a", at(7)), [i] = invitesIn([e], [], ME, NOW), id = "a~2027-01-07~u_me";
    expect(answerOps([e], [], i, "maybe", ME)).toEqual({ ops: [{ op: "set", id, ifSeq: 0, value: { answer: "maybe", start: at(7), of: at(7), name: "Tom" } }], back: [{ op: "del", id }] });
  });
  it("takes the place of what was said before the event moved to another day", () => {
    const e = event("a", at(8)), old = reply("a", "2027-01-07", "yes", at(7)), [i] = invitesIn([e], [old], ME, NOW);
    expect(i.changed).toBe(true);
    const w = answerOps([e], [old], i, "yes", ME);
    expect(w?.ops.map((o) => [o.op, o.id])).toEqual([["set", "a~2027-01-08~u_me"], ["del", old.id]]);
    expect(w?.back).toEqual([{ op: "del", id: "a~2027-01-08~u_me" }, { op: "set", id: old.id, value: old.value }]);
  });
  it("is nothing for an event that went or moved meanwhile", () => {
    const e = event("a", at(7)), [i] = invitesIn([e], [], ME, NOW);
    expect(answerOps([], [], i, "yes", ME)).toBeNull();
    expect(answerOps([event("a", at(8))], [], i, "yes", ME)).toBeNull();
  });
});

describe("which time suits", () => {
  const Q = "question-1";
  const asks = (more: Record<string, unknown> = {}, by = ASHA.id): CoreEntry => ({ id: `q~${Q}~${by}`, seq: ++seq, by, at: NOW, value: { title: "Planning evening", kind: "meeting", people: [], length: H, starts: [at(6), at(7), at(8)], name: "Asha", ...more } });
  const says = (choices: Record<number, string>, by = ME.id): CoreEntry => ({ id: `a~${Q}~${by}`, seq: ++seq, by, at: NOW, value: { choices, name: "Tom" } });
  const waits = (which: CoreEntry[], events: CoreEntry[] = []) => timesIn(which, events, ME, NOW).map((q) => q.id);

  it("asks everybody, or those who are named, until every time ahead has an answer", () => {
    expect(timesIn([asks({ where: "The hall" })], [], ME, NOW)).toMatchObject([{ id: Q, title: "Planning evening", asker: ASHA, where: "The hall", times: [{ start: at(6) }, { start: at(7) }, { start: at(8) }] }]);
    expect(waits([asks({ people: [ME] })])).toEqual([Q]);
    expect(waits([asks({ people: [{ id: "u_ben", name: "Ben" }] })])).toEqual([]);
    expect(waits([asks({}, ME.id)])).toEqual([]);
    expect(waits([asks(), says({ [at(6)]: "yes", [at(7)]: "no" })])).toEqual([Q]);
    expect(waits([asks(), says({ [at(6)]: "yes", [at(7)]: "no", [at(8)]: "maybe" })])).toEqual([]);
  });
  it("is over once it became an event, and leaves out a time that passed", () => {
    expect(waits([asks()], [event(Q, at(6))])).toEqual([]);
    expect(timesIn([asks({ starts: [NOW - H, at(7)] })], [], ME, NOW)[0].times.map((x) => x.start)).toEqual([at(7)]);
  });
  it("writes the picked times as working and the others as not, and can take it back", () => {
    const q = asks(), [t] = timesIn([q], [], ME, NOW), id = `a~${Q}~u_me`;
    expect(timesOps([q], [], t, [at(7)], ME, NOW)).toEqual({ ops: [{ op: "set", id, ifSeq: 0, value: { choices: { [at(6)]: "no", [at(7)]: "yes", [at(8)]: "no" }, name: "Tom" } }], back: [{ op: "del", id }] });
    const old = says({ [at(6)]: "maybe" });
    expect(timesOps([q, old], [], t, [at(7)], ME, NOW)).toMatchObject({ ops: [{ ifSeq: old.seq, value: { choices: { [at(6)]: "maybe", [at(7)]: "yes", [at(8)]: "no" } } }], back: [{ op: "set", id, value: old.value }] });
    expect(timesOps([q, old], [], t, [], ME, NOW)).toMatchObject({ ops: [{ value: { choices: { [at(6)]: "no", [at(7)]: "no", [at(8)]: "no" } } }] });
  });
  it("writes nothing once a time was chosen, it was withdrawn, or what was picked has passed", () => {
    const q = asks(), [t] = timesIn([q], [], ME, NOW);
    expect(timesOps([q], [event(Q, at(6))], t, [at(7)], ME, NOW)).toBeNull();
    expect(timesOps([], [], t, [at(7)], ME, NOW)).toBeNull();
    expect(timesOps([q], [], t, [at(6)], ME, at(6) + 1)).toBeNull();
  });
  it("counts as the answer to the event it becomes, but for “If need be”", () => {
    const made = event(Q, at(7)), asked = (suit: string) => invitesIn([made], [], ME, NOW, [says({ [at(7)]: suit })]).length;
    expect([asked("yes"), asked("no"), asked("maybe")]).toEqual([0, 0, 1]);
    expect(invitesIn([event(Q, at(8))], [], ME, NOW, [says({ [at(7)]: "yes" })])).toHaveLength(1);
  });
});
