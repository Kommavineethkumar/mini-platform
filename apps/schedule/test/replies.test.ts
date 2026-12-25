// Who is coming: whose answer an entry is, which time of an event it is for, and what goes. Pure: no screen, no Mini.
import { describe, expect, it } from "vitest";
import { MINUTE, addDays, dayKey, type Person, type ScheduleEvent } from "../src/model";
import {
  KEEP_DAYS, NOTE_MAX, answeredEvent, askSaid, askWords, dayOfReply, hasOthers, lateChoices, lateSaid, noteOf, readReplies, replyId, replyProblem, staleReplies, turnoutOf,
  type Reply, type ReplyEntry, type Turnout,
} from "../src/replies";

const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const HOUR = 60 * MINUTE;
const asha: Person = { id: "u1", name: "Asha" };
const ben: Person = { id: "u2", name: "Ben" };
const cleo: Person = { id: "u3", name: "Cleo" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Planning", kind: "meeting", start: at(6, 10), end: at(6, 11), host: asha, attendees: [ben], ...o });
const TUE = dayKey(at(6, 10));
let seq = 0;
const said = (who: Person, answer: Reply["answer"], o: Partial<Reply> & { id?: string; event?: string; by?: string; seq?: number } = {}): ReplyEntry => {
  const { id, event: of = "e", by = who.id, seq: n = ++seq, ...rest } = o;
  const value = { answer, start: at(6, 10), of: at(6, 10), name: who.name, ...rest };
  return { id: id ?? replyId(of, dayKey(value.start), who.id), value, by, seq: n };
};
const turnout = (entries: ReplyEntry[], o: { event?: ScheduleEvent; start?: number; me?: Person | null; names?: Map<string, string> } = {}) => {
  const e = o.event ?? event(), start = o.start ?? e.start;
  return turnoutOf({ event: e, day: dayKey(start), start, said: readReplies(entries).get("e") ?? [], me: o.me === undefined ? ben : o.me, ...(o.names ? { names: o.names } : {}) });
};
const words = (t: ReturnType<typeof turnout>) => t.people.map((p) => `${p.person.name}:${p.answer}`);

describe("whose answer it is", () => {
  it("takes the person the Portal recorded, and drops an entry under someone else's id", () => {
    expect(answeredEvent(`e~${TUE}~u2`, "u2")).toBe("e");
    expect(answeredEvent(`e~${TUE}~u2`, "u3")).toBeNull();
    // An id of an event or a person may hold the mark itself; a person's id is never matched by its tail.
    expect(answeredEvent(`a~b~${TUE}~x~u2`, "x~u2")).toBe("a~b");
    expect(answeredEvent(`a~${TUE}~x~u2`, "u2")).toBeNull();
    for (const id of ["", "e", "e~u2", `~${TUE}~u2`, "e~2024-02-31~u2", "e~soon~u2"]) expect(answeredEvent(id, "u2")).toBeNull();
    expect(answeredEvent(`e~${TUE}~`, "")).toBeNull();
    const forged = said(ben, "no", { by: cleo.id });
    expect(words(turnout([forged]))).toEqual(["Asha:yes", "Ben:null"]);
  });

  it("drops anything malformed and never throws on it", () => {
    const good = { answer: "yes", start: 1, of: 1, name: "Ben" };
    expect(replyProblem(good)).toBeNull();
    for (const bad of [null, 3, "yes", [], {}, { ...good, answer: "perhaps" }, { ...good, start: 1.5 }, { ...good, of: "1" }, { ...good, name: 4 }, { ...good, name: "x".repeat(81) }, { ...good, note: 1 }, { ...good, note: "x".repeat(NOTE_MAX + 1) }]) {
      expect(replyProblem(bad)).toMatch(/\.$/);
      expect(readReplies([{ id: `e~${TUE}~u2`, value: bad, by: "u2", seq: 1 }]).size).toBe(0);
    }
  });

  it("keeps a note to one line and never cuts a character in half", () => {
    expect(noteOf("  10 minutes\n late ")).toBe("10 minutes late");
    const cut = noteOf(`${"x".repeat(NOTE_MAX - 1)}\u{1F600}`);
    expect(cut).toBe("x".repeat(NOTE_MAX - 1));
  });
});

describe("turnoutOf", () => {
  it("counts the host as coming until they say otherwise, and lists who has not answered", () => {
    const none = turnout([]);
    expect(words(none)).toEqual(["Asha:yes", "Ben:null"]);
    expect(none).toMatchObject({ asks: true, coming: null });
    expect(none.people[0]).toMatchObject({ host: true, assumed: true });
    expect(turnout([], { me: asha }).asks).toBe(false);
    expect(turnout([said(ben, "yes")])).toMatchObject({ asks: false, coming: 2 });
    const hostOut = turnout([said(asha, "no"), said(ben, "yes")]);
    expect(words(hostOut)).toEqual(["Asha:no", "Ben:yes"]);
    expect(hostOut.coming).toBe(1);
  });

  it("matches by id first, then a name that was only typed, and adds anyone else who answered", () => {
    const typed = event({ attendees: [{ id: "name:ben", name: "Ben" }, { id: "u3", name: "Old name" }] });
    const t = turnout([said(ben, "maybe"), said(cleo, "yes")], { event: typed });
    expect(words(t)).toEqual(["Asha:yes", "Ben:maybe", "Old name:yes"]);
    expect(t.mine?.answer).toBe("maybe");
    expect(turnout([], { event: typed }).mine?.person.name).toBe("Ben");
    const extra = turnout([said(cleo, "yes", { name: "Cleo as written" })], { names: new Map([["u3", "Cleo here"]]) });
    expect(words(extra)).toEqual(["Asha:yes", "Ben:null", "Cleo here:yes"]);
    // Someone who is not on the event is not asked, and may still answer.
    expect(turnout([], { me: cleo })).toMatchObject({ mine: null, asks: false });
  });

  it("two people of one name stay two people", () => {
    const other: Person = { id: "u9", name: "Ben" };
    const t = turnout([said(ben, "yes"), said(other, "no")]);
    expect(words(t)).toEqual(["Asha:yes", "Ben:yes", "Ben:no"]);
  });

  it("has nothing to say of an event with nobody else on it", () => {
    expect(hasOthers(turnout([], { event: event({ attendees: [] }), me: asha }))).toBe(false);
    expect(hasOthers(turnout([said(asha, "maybe")], { event: event({ attendees: [] }), me: asha }))).toBe(true);
  });
});

describe("an event that moves", () => {
  it("keeps the answer, says the time changed, and asks again", () => {
    const moved = event({ start: at(8, 15), end: at(8, 16) });
    const t = turnout([said(ben, "yes", { note: "Ten late" })], { event: moved });
    expect(t.mine).toMatchObject({ answer: "yes", changed: true, note: "Ten late" });
    expect([t.asks, askWords(t), askSaid(t)]).toEqual([true, "Still coming?", "the time changed after you answered"]);
    expect(askWords(turnout([said(ben, "no")], { event: moved }))).toBe("Time changed");
    // Answered again for the new time: settled, whatever became of the older entry.
    expect(turnout([said(ben, "no"), said(ben, "yes", { start: at(8, 15), of: at(8, 15) })], { event: moved })).toMatchObject({ asks: false, coming: 2 });
    // Moved back to when it was answered: nothing to ask.
    expect(turnout([said(ben, "yes")]).mine?.changed).toBe(false);
  });

  it("a longer or shorter event is still at its time", () => {
    expect(turnout([said(ben, "yes")], { event: event({ end: at(6, 12) }) }).asks).toBe(false);
  });

  it("each time of a series has its own answers, and they follow a moved series", () => {
    const series = event({ repeat: "weekly" });
    const second = said(ben, "no", { start: at(13, 10) });
    expect(turnout([second], { event: series }).mine?.answer).toBeNull();
    expect(turnout([second], { event: series, start: at(13, 10) }).mine).toMatchObject({ answer: "no", changed: false });
    const thursdays = event({ repeat: "weekly", start: at(8, 14), end: at(8, 15) });
    expect(dayOfReply(thursdays, { start: at(13, 10), of: at(6, 10) })).toBe(dayKey(at(15, 14)));
    expect(turnout([second], { event: thursdays, start: at(15, 14) }).mine).toMatchObject({ answer: "no", changed: true });
    // A day taken out of the series has no answers, and gives none to the next one.
    expect(dayOfReply(event({ repeat: "weekly", skipped: [dayKey(at(13, 10))] }), { start: at(13, 10), of: at(6, 10) })).toBeNull();
  });

  it("an hour's difference between two people's clocks is not another time", () => {
    const series = event({ repeat: "weekly" });
    expect(dayOfReply(series, { start: at(13, 10) + HOUR, of: at(6, 10) })).toBe(dayKey(at(13, 10)));
    expect(turnout([said(ben, "yes", { start: at(13, 10) + HOUR })], { event: series, start: at(13, 10) }).mine).toMatchObject({ answer: "yes", changed: false });
  });
});

it("says which agent answered for someone, and nothing that is not a name", () => {
  const t = turnout([said(ben, "yes", { via: "Claude" }), said(cleo, "maybe", { via: " " })]);
  expect(t.people.map((p) => [p.person.name, p.via])).toEqual([["Asha", undefined], ["Ben", "Claude"], ["Cleo", undefined]]);
  expect(replyProblem({ answer: "yes", start: 1, of: 1, name: "Ben", via: 7 })).toMatch(/not valid/);
});

describe("staleReplies", () => {
  it("names only this person's own answers, for days long past or events that are gone", () => {
    const now = at(28, 12), long = addDays(now, -KEEP_DAYS - 1);
    const old = said(ben, "yes", { event: "old", start: long, of: long }), gone = said(ben, "no", { event: "gone" }), kept = said(ben, "yes");
    const theirs = said(asha, "yes", { event: "gone" });
    const waiting: ReplyEntry = { ...said(ben, "yes", { event: "gone2" }), pending: true };
    expect(staleReplies([kept, gone, old, theirs, waiting], ben.id, now, (id) => id === "e" || id === "old")).toEqual([old.id, gone.id]);
  });
  it("takes at most one request's worth", () => {
    const many = Array.from({ length: 80 }, (_, i) => said(ben, "yes", { event: `x${i}` }));
    expect(staleReplies(many, ben.id, at(7, 9), () => false)).toHaveLength(50);
  });
});

describe("running late", () => {
  const start = 1_000 * 3_600_000, end = start + 3_600_000, MIN = 60_000;
  const person = (id: string, o: Partial<Turnout["people"][number]> = {}) => ({ person: { id, name: id }, answer: "yes" as const, host: false, assumed: false, me: false, changed: false, pending: false, ...o });
  const t = (...people: Turnout["people"]): Turnout => ({ people, mine: people.find((p) => p.me) ?? null, asks: false, coming: null });

  it("says who, until they are due", () => {
    const one = t(person("Asha", { me: true }), person("Ben", { late: 10 }));
    expect(lateSaid(one, start, start)).toBe("Ben will be about 10 min late.");
    expect(lateSaid(one, start, start + 10 * MIN)).toBe("");
    expect(lateSaid(t(person("Ben", { late: 10 }), person("Cara", { late: 5 })), start, start)).toBe("Running late: Cara about 5 min, Ben about 10 min.");
    expect(lateSaid(t(...["A", "B", "C", "D"].map((n, i) => person(n, { late: 5 + i }))), start, start)).toBe("4 people are running late, A about 5 min.");
    expect(lateSaid(t(person("Asha", { me: true, late: 5 })), start, start)).toBe("");
  });
  it("offers three times still ahead, before the end, and none to somebody who is not coming or alone", () => {
    const me = person("Asha", { me: true }), ben = person("Ben");
    expect(lateChoices(t(me, ben), { start, end, now: start - 5 * MIN })).toEqual([5, 10, 15]);
    expect(lateChoices(t(me, ben), { start, end, now: start + 12 * MIN })).toEqual([15, 20, 30]);
    expect(lateChoices(t(me, ben), { start, end: start + 15 * MIN, now: start })).toEqual([5, 10]);
    expect(lateChoices(t(me), { start, end, now: start })).toEqual([]);
    expect(lateChoices(t(person("Asha", { me: true, answer: "no" }), ben), { start, end, now: start })).toEqual([]);
    expect(lateChoices(t(ben), { start, end, now: start })).toEqual([]);
  });
  it("takes minutes only with Coming", () => {
    const v = { answer: "yes", start, of: start, name: "Ben" };
    expect(replyProblem({ ...v, late: 10 })).toBeNull();
    for (const bad of [{ ...v, late: 0 }, { ...v, late: 500 }, { ...v, late: "10" }, { ...v, answer: "no", late: 10 }]) expect(replyProblem(bad)).toBeTruthy();
  });
});
