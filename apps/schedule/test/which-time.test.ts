// Ask which time suits: what counts as a question or an answer, how the times compare, and what an answer still means once the
// event is there. The page is in which-time.ui.test.tsx.
import { describe, expect, it } from "vitest";
import { dayKey, type Person, type ScheduleEvent } from "../src/model";
import {
  AHEAD_DAYS, TIMES_MAX, allAnswered, answersId, bestSaid, carried, eventAt, firstTimes, invitedAt, marksOf, nameOf, openQuestions, progressSaid, questionId, questionProblem,
  readAnswers, rowProblem, staleWhich, tallyOf, validWhich, waitingSaid, type Suit, type TimeQuestion, type WhichEntry,
} from "../src/whichTime";
import { turnoutOf, type Said } from "../src/replies";

const at = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const HOUR = 3_600_000, NOW = at(5, 9), Q = "11111111-2222-3333-4444-555555555555";
const asha: Person = { id: "u2", name: "Asha" }, ben: Person = { id: "u3", name: "Ben" }, chitra: Person = { id: "u4", name: "Chitra" };
const T1 = at(6, 10), T2 = at(6, 15), T3 = at(7, 11);
const question = (o: Partial<TimeQuestion> = {}): TimeQuestion => ({ title: "Review", kind: "review", people: [ben, chitra], length: HOUR, starts: [T1, T2, T3], name: "Asha", ...o });
const asked = (o: Partial<TimeQuestion> = {}, by = asha.id, id = questionId(Q, by)): WhichEntry => ({ id, value: question(o), by, seq: 1 });
const said = (who: Person, choices: Record<number, Suit>, by = who.id): WhichEntry => ({ id: answersId(Q, who.id), value: { choices, name: who.name }, by, seq: 2 });
const tally = (entries: WhichEntry[], me = asha, now = NOW, names?: Map<string, string>) => {
  const [q] = openQuestions(entries, { now, made: () => false, ...(names ? { names } : {}) });
  if (!q) throw new Error("no open question");
  return tallyOf(q, readAnswers(entries).get(q.id) ?? [], me, now, names);
};
const ids = (p: Person[]) => p.map((x) => x.id);

describe("what is stored", () => {
  it("takes two to five times in order, and refuses what cannot become an event", () => {
    expect(questionProblem(question())).toBeNull();
    for (const bad of [
      { starts: [T1] }, { starts: Array.from({ length: TIMES_MAX + 1 }, (_, i) => T1 + i * HOUR) }, { starts: [T2, T1] }, { starts: [T1, T1] }, { starts: [T1, Number.NaN] },
      { starts: [T1, T1 + (AHEAD_DAYS + 1) * 24 * HOUR] }, { length: 0 }, { length: 1.5 }, { title: " " }, { title: "x".repeat(500) }, { link: "javascript:alert(1)" }, { name: "x".repeat(200) },
      { people: "everyone" as never }, { kind: "party" as never },
    ]) expect(questionProblem(question(bad as Partial<TimeQuestion>)), JSON.stringify(bad).slice(0, 80)).not.toBeNull();
    for (const bad of [null, 1, [], "x", {}]) expect(questionProblem(bad)).not.toBeNull();
  });

  it("checks each kind of entry by its id", () => {
    expect(validWhich(questionId(Q, "u2"), question())).toBeNull();
    expect(validWhich(answersId(Q, "u3"), { choices: { [T1]: "yes" }, name: "Ben" })).toBeNull();
    for (const bad of [question(), { choices: { [T1]: "perhaps" }, name: "Ben" }, { choices: { __proto: "yes" }, name: "Ben" }, { choices: {} }, { choices: Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [n, "yes"])), name: "" }])
      expect(validWhich(answersId(Q, "u3"), bad)).not.toBeNull();
  });

  it("counts an entry only when its id ends in who wrote it", () => {
    const o = { now: NOW, made: () => false };
    expect(openQuestions([asked()], o)).toHaveLength(1);
    // Ben cannot ask as Asha, or answer as Chitra.
    expect(openQuestions([asked({}, ben.id, questionId(Q, asha.id))], o)).toEqual([]);
    expect(readAnswers([said(chitra, { [T1]: "yes" }, ben.id)]).size).toBe(0);
    expect(openQuestions([{ ...asked(), value: "junk" }, { ...asked(), id: "q~x" }, { ...asked(), id: "" }], o)).toEqual([]);
  });

  it("cuts a name without leaving half a letter", () => {
    expect(nameOf("  Asha \n Rao ")).toBe("Asha Rao");
    expect(nameOf(`${"a".repeat(79)}😀`)).toBe("a".repeat(79));
  });
});

describe("open questions", () => {
  it("is over once its event is there, or its last time has passed", () => {
    expect(openQuestions([asked()], { now: NOW, made: (id) => id === Q })).toEqual([]);
    expect(openQuestions([asked()], { now: T2 + 1, made: () => false })).toHaveLength(1);
    expect(openQuestions([asked()], { now: T3, made: () => false })).toEqual([]);
  });

  it("puts the one whose next time comes first in front, and names the asker as they are named here", () => {
    const later = asked({ starts: [at(8, 9), at(9, 9)], title: "Later" }, ben.id, questionId("99999999-aaaa", ben.id));
    const names = new Map([[asha.id, "Asha Rao"]]);
    expect(openQuestions([later, asked()], { now: NOW, made: () => false, names }).map((q) => [q.value.title, q.asker.name])).toEqual([["Review", "Asha Rao"], ["Later", "Asha"]]);
  });
});

describe("how the times compare", () => {
  it("says who has not answered, who answered some, and nothing is best before anyone has", () => {
    const none = tally([asked()]);
    expect(bestSaid(none, asha, NOW, true)).toBe("Nobody has answered yet.");
    expect(waitingSaid(none, asha)).toBe("No answer yet: Ben and Chitra.");
    expect(progressSaid(none)).toBe("0 of 2 answered");
    const some = tally([asked(), said(ben, { [T1]: "yes" })]);
    expect(waitingSaid(some, asha)).toBe("No answer yet: Chitra. Answered some of the times: Ben.");
    expect(some.times.map((t) => t.best)).toEqual([true, false, false]);
    expect(bestSaid(some, asha, NOW, true)).toMatch(/^Best so far: .*10.*It works for Ben\.$/);
  });

  it("prefers the time most people can make, then the one it plainly works for", () => {
    const t = tally([asked(), said(ben, { [T1]: "yes", [T2]: "yes", [T3]: "maybe" }), said(chitra, { [T1]: "no", [T2]: "maybe", [T3]: "maybe" })]);
    expect(t.times.map((x) => x.best)).toEqual([false, true, false]);
    expect(allAnswered(t)).toBe(true);
    expect(bestSaid(t, asha, NOW, true)).toMatch(/^Best: .*3.*It works for Ben, and for Chitra if need be\.$/);
    expect(bestSaid(t, chitra, NOW, true)).toContain("for you if need be");
    expect(progressSaid(t)).toBe("everyone has answered");
  });

  it("says ties, a time for everyone, and that none suits", () => {
    const all = { [T1]: "yes", [T2]: "no", [T3]: "yes" } as const;
    expect(bestSaid(tally([asked(), said(ben, all), said(chitra, all)]), asha, NOW, true)).toMatch(/^2 times are equally good: .+10.+ and .+11.+\.$/);
    const one = { [T1]: "yes", [T2]: "no", [T3]: "no" } as const;
    expect(bestSaid(tally([asked(), said(ben, one), said(chitra, one)]), asha, NOW, true)).toContain("It works for everyone.");
    const no = { [T1]: "no", [T2]: "no", [T3]: "no" } as const;
    expect(bestSaid(tally([asked(), said(ben, no), said(chitra, no)]), asha, NOW, true)).toBe("None of these times suits anyone who has answered.");
  });

  it("leaves a time that has passed out of the best, and out of what is waited for", () => {
    const t = tally([asked(), said(ben, { [T1]: "yes" }), said(chitra, { [T2]: "yes", [T3]: "no" })], asha, T1 + 1);
    expect(t.times.map((x) => [x.passed, x.best])).toEqual([[true, false], [false, true], [false, false]]);
    expect(waitingSaid(t, asha)).toBe("No answer yet: Ben.");
  });

  it("asks only who was named, everyone when nobody was, and never the asker", () => {
    expect(tally([asked()], ben).asksMe).toBe(true);
    expect(tally([asked()], { id: "u9", name: "Dev" }).asksMe).toBe(false);
    expect(tally([asked()], asha).asksMe).toBe(false);
    const open = [asked({ people: [] })];
    expect(tally(open, { id: "u9", name: "Dev" }).asksMe).toBe(true);
    expect(progressSaid(tally([...open, said(ben, { [T1]: "no" })]))).toBe("1 person has answered");
    // Everybody there could be is not known, so nobody is said to be missing.
    expect(waitingSaid(tally(open), asha)).toBe("");
    expect(tally([asked(), said(ben, { [T1]: "yes", [T2]: "no", [T3]: "no" })], ben).asksMe).toBe(false);
  });

  it("knows somebody who was only typed by name once they answer, and counts nobody twice", () => {
    const t = tally([asked({ people: [{ id: "name:ben", name: "Ben" }, ben, { id: "name:asha", name: "Asha" }] }), said(ben, { [T1]: "yes" })], asha, NOW, new Map([[ben.id, "Ben"]]));
    expect(t.times[0]?.yes.map((p) => p.id)).toEqual([ben.id]);
    expect(ids(t.asked)).toEqual([ben.id]);
  });

  it("shows the answers of somebody who was not named", () => {
    const dev = { id: "u9", name: "Dev" };
    const entries = [asked(), said(dev, { [T1]: "yes", [T2]: "no" })];
    const t = tally(entries), answers = readAnswers(entries).get(Q) ?? [];
    expect(ids(t.times[0]?.yes ?? [])).toEqual(["u9"]);
    expect(ids(invitedAt(t, answers, T1))).toEqual(["u3", "u4", "u9"]);
    // Unasked, and they said they can’t: they are not put on it.
    expect(ids(invitedAt(t, answers, T2))).toEqual(["u3", "u4"]);
  });
});

describe("once the event is there", () => {
  const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ ...eventAt(question(), T2, asha), ...o });
  const answers = readAnswers([said(ben, { [T1]: "no", [T2]: "yes" }), said(chitra, { [T2]: "maybe" })]);

  it("counts who said it works as coming, from their own entry, and still asks who said if need be", () => {
    const from = carried(answers, () => event());
    expect(from.get(Q)?.map((s) => [s.by, s.answer])).toEqual([[ben.id, "yes"]]);
    const turnout = (more: Said[] = []) => turnoutOf({ event: event(), day: dayKey(T2), start: T2, said: [...(from.get(Q) ?? []), ...more], me: chitra });
    expect(turnout()).toMatchObject({ coming: 2, asks: true });
    // What Ben then says of the event itself is what counts.
    const later: Said = { id: "r", eventId: Q, by: ben.id, seq: 0, pending: true, answer: "no", start: T2, of: T2, name: "Ben" };
    expect(turnout([later]).coming).toBe(1);
  });

  it("carries nothing to a time nobody was asked about, or to an event that came of no question", () => {
    expect(carried(answers, () => event({ start: T2 + HOUR, end: T2 + 2 * HOUR })).size).toBe(0);
    expect(carried(answers, () => undefined).size).toBe(0);
    expect(carried(answers, () => event({ start: T1, end: T1 + HOUR })).get(Q)?.map((s) => s.answer)).toEqual(["no"]);
  });

  it("clears up only this person's own, and never answers that an event may still need", () => {
    const all = [asked(), said(ben, { [T1]: "yes", [T3]: "no" })];
    const none = () => false, there = () => true;
    expect(staleWhich(all, asha.id, NOW, none)).toEqual([]);
    expect(staleWhich(all, asha.id, NOW, there)).toEqual([questionId(Q, asha.id)]);
    expect(staleWhich(all, asha.id, T3 + 1, none)).toEqual([questionId(Q, asha.id)]);
    expect(staleWhich(all, ben.id, NOW, none)).toEqual([]);
    expect(staleWhich(all, ben.id, T3 + 1, none)).toEqual([answersId(Q, ben.id)]);
    expect(staleWhich(all, ben.id, T3 + 1, there)).toEqual([]);
    expect(staleWhich(all, ben.id, T3 + 31 * 24 * HOUR, there)).toEqual([answersId(Q, ben.id)]);
    expect(staleWhich([{ ...asked(), pending: true }], asha.id, NOW, there)).toEqual([]);
  });
});

describe("on the calendar, and in the form", () => {
  it("marks each time that is still ahead, in words", () => {
    const t = tally([asked(), said(ben, { [T2]: "yes" })], ben, T1 + 1);
    const marks = marksOf([t], true);
    expect(marks.map((m) => [m.start, m.said])).toEqual([[T2, "Possible time · you said Works"], [T3, "Possible time · does it suit you?"]]);
    expect(marks[0]?.spoken).toBe("possible time, not an event yet, Asha asks which time suits, you said Works, works for 1");
    expect(marksOf([t], false)[1]?.said).toBe("Possible time");
    expect(marksOf([tally([asked(), said(ben, { [T2]: "yes" })])], true)[1]?.said).toBe("Possible time · works for 1");
  });

  it("starts from the time in the form and what looks open", () => {
    const span = (s: number) => ({ start: s, end: s + HOUR });
    expect(firstTimes(span(T2), [span(T1), span(T2 + HOUR / 2), span(T3), span(T3 + 24 * HOUR)], NOW)).toEqual([T1, T2, T3]);
    expect(firstTimes(span(NOW - HOUR), [span(T1)], NOW)).toEqual([T1]);
  });

  it("says why a time cannot be offered", () => {
    const list = [T1, null, NOW, T1, NOW + (AHEAD_DAYS + 1) * 24 * HOUR];
    expect(list.map((_, i) => rowProblem(list, i, NOW))).toEqual([undefined, "Choose a date and a time.", "This time has passed.", "This time is already in the list.", "Offer a time in the next 8 weeks."]);
  });
});
