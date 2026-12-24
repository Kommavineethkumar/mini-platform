// "Get ready for what is next" (getReady.ts): which meeting, and what the card gathers.
import { describe, expect, it } from "vitest";
import { NOTHING, type Left, type NextStep } from "../src/cameOfIt";
import { PART_MAX, gather, hasReady, leftLastTime, readyFor, whoSaid } from "../src/getReady";
import { expandEvents, type Occurrence, type Person, type ScheduleEvent, type Stored } from "../src/model";
import { turnoutOf, type Said } from "../src/replies";
import type { TalkPoint } from "../src/talk";

const me: Person = { id: "u1", name: "Rico" }, asha: Person = { id: "u2", name: "Asha" }, ben: Person = { id: "u3", name: "Ben" }, kim: Person = { id: "u4", name: "Kim" };
const at = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const ev = (id: string, start: number, end: number, more: Partial<ScheduleEvent> = {}, isPrivate = false): Stored => ({ id, value: { title: id, kind: "meeting", start, end, host: me, attendees: [], ...more }, private: isPrivate, readOnly: false });
const occ = (events: Stored[], from = at(5, 0), to = at(6, 0)) => expandEvents(events, { start: from, end: to });
const point = (n: number, done = false) => ({ id: `p${n}`, text: `Point ${n}`, done }) as TalkPoint;
const step = (n: number, who: Person, more: Partial<NextStep> = {}) => ({ id: `s${n}`, text: `Step ${n}`, who, due: null, task: null, ...more }) as NextStep;

describe("which meeting", () => {
  const all = () => true;
  it("is the next one near enough, before one that has begun", () => {
    const list = occ([ev("on", at(5, 9, 55), at(5, 11)), ev("next", at(5, 10, 20), at(5, 11)), ev("later", at(5, 12), at(5, 13))]);
    expect(readyFor(list, at(5, 10), all)?.eventId).toBe("next");
    expect(readyFor(list, at(5, 9, 40), all)?.eventId).toBe("on");
    expect(readyFor(occ([ev("on", at(5, 9, 55), at(5, 11))]), at(5, 10), all)?.eventId).toBe("on");
  });
  it("is none that began a while ago, is far off, is time set aside, or is not the person's", () => {
    expect(readyFor(occ([ev("a", at(5, 9), at(5, 11))]), at(5, 10), all)).toBeNull();
    expect(readyFor(occ([ev("a", at(5, 11), at(5, 12))]), at(5, 10), all)).toBeNull();
    expect(readyFor(occ([ev("a", at(5, 10, 10), at(5, 12), { about: { app: "dev.mini.teamboard", task: "t", title: "T" } }, true)]), at(5, 10), all)).toBeNull();
    expect(readyFor(occ([ev("a", at(5, 10, 10), at(5, 12))]), at(5, 10), () => false)).toBeNull();
  });
});

describe("who is coming", () => {
  const event = ev("a", at(5, 10), at(5, 11), { attendees: [asha, ben, kim] }), o = occ([event])[0] as Occurrence;
  const say = (said: [Person, "yes" | "maybe" | "no"][]) => whoSaid(turnoutOf({ event: event.value, day: o.day, start: o.value.start, me, said: said.map(([p, answer], i): Said => ({ id: `x${i}`, eventId: "a", by: p.id, seq: i + 1, pending: false, answer, name: p.name, start: o.value.start, of: o.value.start }) as Said) }), o, me);
  it("names them before and after they answer", () => {
    expect(say([])).toBe("With Asha, Ben and Kim.");
    expect(say([[asha, "yes"], [ben, "no"]])).toBe("Asha is coming. Ben can’t. Kim has not answered.");
    expect(say([[asha, "yes"], [ben, "yes"], [kim, "maybe"]])).toBe("Asha and Ben are coming. Maybe Kim.");
  });
  it("names the people on an Only me event, and nobody when there is nobody", () => {
    const [mine] = occ([ev("m", at(5, 10), at(5, 11), { attendees: [asha] }, true)]), [alone] = occ([ev("m", at(5, 10), at(5, 11), {}, true)]);
    expect(whoSaid(undefined, mine as Occurrence, me)).toBe("With Asha.");
    expect(whoSaid(undefined, alone as Occurrence, me)).toBe("");
  });
});

describe("what last time left", () => {
  const weekly = ev("w", at(1, 10), at(1, 11), { repeat: "daily" });
  it("is the latest earlier date that left something, and nothing for an event that does not repeat", () => {
    const left: Record<string, Left> = { "2024-02-02": { outcomes: [], steps: [step(1, asha)] }, "2024-02-01": { outcomes: [], steps: [step(2, asha)] } };
    const of = (day: string) => left[day] ?? NOTHING;
    expect(leftLastTime(weekly, at(5, 10), of)).toMatchObject({ day: "2024-02-02", start: at(2, 10) });
    expect(leftLastTime(weekly, at(2, 10), of)).toMatchObject({ day: "2024-02-01" });
    expect(leftLastTime(ev("a", at(5, 10), at(5, 11)), at(5, 10), of)).toBeNull();
    expect(leftLastTime(weekly, at(5, 10), () => NOTHING)).toBeNull();
  });
});

describe("the card", () => {
  const none = { who: "", points: [], open: null, left: null, things: [], me };
  it("has the open points, what last time left with the person's own steps first, and at most a few of each", () => {
    const r = gather({ ...none, points: [point(1, true), point(2), point(3), point(4), point(5)], open: { start: at(2, 10), points: [point(9)] }, left: { start: at(2, 10), day: "2024-02-02", left: { outcomes: [], steps: [step(1, asha, { due: "2024-02-06" }), step(2, me), step(3, ben, { task: { state: "made", id: "t" } })] } } });
    expect(r.talk).toEqual({ lines: [2, 3, 4].map((n) => ({ id: `p${n}`, text: `Point ${n}` })), more: 1 });
    expect(r.last.start).toBe(at(2, 10));
    expect(r.last.lines.map((l) => [l.text, l.sub?.replace(/by .*6.*/, "by the 6th")])).toEqual([["Point 9", "Not talked about yet"], ["Step 2", "You"], ["Step 1", "Asha, by the 6th"]]);
    expect(r.last.lines).toHaveLength(PART_MAX);
    expect(r.last.more).toBe(1);
    expect(hasReady(r)).toBe(true);
  });
  it("is not there for who is coming alone", () => { expect(hasReady(gather({ ...none, who: "With Asha." }))).toBe(false); });
});
