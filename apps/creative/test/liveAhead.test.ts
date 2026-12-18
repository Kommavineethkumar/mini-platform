// Live sessions from the Schedule (Labs, liveAhead.ts): reading what Schedule sends, how warm a ticket is, who is going,
// and which nudge comes when.
import { describe, expect, it } from "vitest";
import {
  answersFor, expected, fuseOf, goingId, goingWords, liveAheadLab, MINUTE, nudgeOf, nudgeWords, planParams, readAhead,
  readTold, validGoing, warmthOf, whenWords, writeTold, type Ahead, type Going, type Nudge,
} from "../src/liveAhead";

const T0 = new Date(2026, 11, 18, 14, 0).getTime();
const me = { id: "me1", name: "Vee" };
const sent = (o: Record<string, unknown> = {}) => ({
  params: { session: "ev1", title: "Build-along", kind: "build", starts: T0, ends: T0 + 60 * MINUTE },
  eventId: "ev1", host: { id: "u1", name: "Tomás" }, invited: ["me1"], repeating: false, ...o,
});
const ahead = (o: Record<string, unknown> = {}): Ahead => readAhead({ sessions: [sent(o)] })[0] as Ahead;
const going = (who: { id: string; name: string }, answer: Going["answer"], at: number, session = "ev1", by: string = who.id) =>
  ({ id: goingId(session, who.id), by, value: { session, who, answer, at } });

describe("the lab switch", () => {
  it("is off unless the setting is exactly true", () => {
    expect(liveAheadLab(undefined)).toBe(false);
    expect(liveAheadLab({ labsLiveAhead: "true" })).toBe(false);
    expect(liveAheadLab({ labsLiveAhead: true })).toBe(true);
  });
});

describe("readAhead", () => {
  it("keeps live sessions with real times, soonest first, once each", () => {
    const later = sent({ params: { session: "ev2", title: "Later", kind: "review", starts: T0 + 3_600_000, ends: T0 + 7_200_000 } });
    const out = readAhead({ sessions: [later, sent(), sent()] });
    expect(out.map((a) => a.opening.session)).toEqual(["ev1", "ev2"]);
    expect(out[0]).toMatchObject({ opening: { title: "Build-along", kind: "build" }, host: { id: "u1", name: "Tomás" }, invited: ["me1"] });
  });

  it("leaves out what it cannot trust, never guessing", () => {
    expect(readAhead(null)).toEqual([]);
    expect(readAhead({ sessions: "x" })).toEqual([]);
    expect(readAhead({ sessions: [sent({ params: { session: "Bad id!", starts: T0, ends: T0 + 1 } })] })).toEqual([]);
    expect(readAhead({ sessions: [sent({ params: { session: "ev1", title: "No times" } })] })).toEqual([]);
    expect(readAhead({ sessions: [sent({ host: { name: "No id" } })] })).toEqual([]);
    expect(readAhead({ sessions: [sent({ invited: [1, "", "ok"] })] })[0]?.invited).toEqual(["ok"]);
  });
});

describe("warmth", () => {
  const end = T0 + 60 * MINUTE;
  it("warms as the start nears and cools when it ends", () => {
    expect(warmthOf(T0, end, T0 - 26 * 60 * MINUTE)).toBe("later");
    expect(warmthOf(T0, end, T0 - 3 * 60 * MINUTE)).toBe("today");
    expect(warmthOf(T0, end, T0 - 40 * MINUTE)).toBe("hour");
    expect(warmthOf(T0, end, T0 - 5 * MINUTE)).toBe("soon");
    expect(warmthOf(T0, end, T0 + 2 * MINUTE)).toBe("now");
    expect(warmthOf(T0, end, T0 + 20 * MINUTE)).toBe("on");
    expect(warmthOf(T0, end, end)).toBe("over");
  });
  it("burns the fuse through the last hour", () => {
    expect(fuseOf(T0, T0 - 2 * 60 * MINUTE)).toBe(0);
    expect(fuseOf(T0, T0 - 30 * MINUTE)).toBeCloseTo(0.5);
    expect(fuseOf(T0, T0 + MINUTE)).toBe(1);
  });
  it("says how near it is in plain words", () => {
    expect(whenWords(T0, end, T0 - 25 * MINUTE).near).toBe("In 25 min");
    expect(whenWords(T0, end, T0 - 60 * MINUTE).near).toBe("In an hour");
    expect(whenWords(T0, end, T0 + MINUTE).near).toBe("Starting now");
    expect(whenWords(T0, end, T0 + 25 * MINUTE).near).toBe("On now · 25 min in");
    expect(whenWords(T0, end, T0 - 25 * MINUTE).when.startsWith("Today · ")).toBe(true);
    expect(whenWords(T0, end, T0 - 24 * 60 * MINUTE).when.startsWith("Tomorrow · ")).toBe(true);
  });
});

describe("who is going", () => {
  const ana = { id: "u2", name: "Ana" }, kenji = { id: "u3", name: "Kenji" };
  it("keeps each person's latest answer and says who is in", () => {
    const a = answersFor([going(ana, "maybe", 1), going(ana, "in", 2), going(me, "in", 3), going(kenji, "maybe", 4)], "ev1", me);
    expect(a.in.map((p) => p.id)).toEqual(["u2", "me1"]);
    expect(a.mine).toBe("in");
    expect(goingWords(a, me)).toBe("You and Ana are in · 1 maybe");
  });
  it("does not count an answer someone wrote for another person, or one for another session", () => {
    const a = answersFor([going(ana, "in", 1, "ev1", "u9"), going(kenji, "in", 1, "ev2")], "ev1", me);
    expect(a.in).toEqual([]);
    expect(goingWords(a, me)).toBe("Nobody has said yet");
  });
  it("checks answers as the room writes them", () => {
    const v = { session: "ev1", who: me, answer: "in", at: 1 };
    expect(validGoing(goingId("ev1", "me1"), v)).toBeNull();
    expect(validGoing(goingId("ev1", "u2"), v)).not.toBeNull();
    expect(validGoing(goingId("ev1", "me1"), { ...v, answer: "yes" })).not.toBeNull();
    expect(validGoing(goingId("ev1", "me1"), { ...v, at: -1 })).not.toBeNull();
  });
  it("expects the host, anyone in or maybe, and anyone invited who has not said no", () => {
    const a = ahead();
    expect(expected(a, { in: [], maybe: [], out: [] }, me)).toBe(true);
    expect(expected(a, { in: [], maybe: [], out: [me], mine: "out" }, me)).toBe(false);
    expect(expected(ahead({ invited: [] }), { in: [], maybe: [], out: [] }, me)).toBe(false);
    expect(expected(ahead({ invited: [], host: { id: "me1", name: "Vee" } }), { in: [], maybe: [], out: [] }, me)).toBe(true);
  });
});

describe("nudges", () => {
  const none = () => ({ in: [], maybe: [], out: [] });
  it("reminds five minutes before and says it is starting at the start, once each", () => {
    const a = [ahead()];
    expect(nudgeOf(a, none, me, T0 - 10 * MINUTE, new Set())).toBeNull();
    const remind = nudgeOf(a, none, me, T0 - 4 * MINUTE, new Set()) as Nudge;
    expect(remind?.kind).toBe("remind");
    expect(nudgeWords(remind, none(), me, T0 - 4 * MINUTE).head).toBe("Build-along starts in 4 min");
    expect(nudgeOf(a, none, me, T0 - 4 * MINUTE, new Set([remind.key]))).toBeNull();
    const start = nudgeOf(a, none, me, T0 + MINUTE, new Set([remind.key])) as Nudge;
    expect(start?.kind).toBe("start");
    expect(nudgeWords(start, { in: [{ id: "u2", name: "Ana" }], maybe: [], out: [] }, me, T0 + MINUTE)).toEqual({ head: "Build-along is starting", sub: "Tomás hosts · 1 other is in" });
    expect(nudgeOf(a, none, me, T0 + MINUTE, new Set([start.key]))).toBeNull();
    expect(nudgeOf(a, none, me, T0 + 15 * MINUTE, new Set())).toBeNull();
  });
  it("leaves alone the session you are in, and one you said no to", () => {
    expect(nudgeOf([ahead()], none, me, T0 + MINUTE, new Set(), "ev1")).toBeNull();
    expect(nudgeOf([ahead()], () => ({ in: [], maybe: [], out: [me], mine: "out" as const }), me, T0 + MINUTE, new Set())).toBeNull();
  });
  it("remembers what it told for a day", () => {
    const told = new Map([["start:ev1:1", T0], ["old", T0 - 2 * 86_400_000]]);
    expect([...readTold(writeTold(told), T0 + MINUTE).keys()]).toEqual(["start:ev1:1"]);
    expect(readTold("{not json", T0).size).toBe(0);
  });
});

describe("planning", () => {
  it("asks Schedule for a draft of a known kind", () => {
    expect(planParams("review")).toEqual({ plan: { kind: "review", title: "" } });
    expect(planParams(undefined, "x".repeat(300)).plan.title).toHaveLength(120);
  });
});
